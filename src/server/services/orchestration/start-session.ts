import { codexStart } from "../../modules/providers/index.js";
import { launchGuard as guard } from "../../modules/launch-guard/index.js";
import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../../shared/account-chain.js";
import { backgroundTurn } from "../../modules/updates/index.js";
import {
  recordStart,
  settleCard,
  forgetEndedProcess,
  recordAttachment,
} from "../../modules/card-status/index.js";
import path from "node:path";
import type {
  Card,
  Config,
  CrossSessionInbound,
  Session,
  StartError,
} from "../../../shared/types.js";
import {
  boardRepository as store,
  type ReservedSession,
  type StartedSessionFields,
} from "../../store/board-repository.js";
import {
  hasSession,
  paneAtPrompt,
  paneCommands,
  panePidsBySession,
  sessionEnvHas,
  SHELL_SESSION_ENV,
} from "../../shared/tmux/index.js";
import { sessionAgentLabel } from "../../../shared/server-version.js";
import {
  chatSessionRuns,
  DEFAULT_AGENT_LABEL,
} from "../../../shared/stream-session.js";
import { cardLocked } from "./card-lock.js";
import {
  isParked,
  parkedWithoutConversation,
} from "../../../shared/session-park.js";
import { registerHookToken } from "./hook-tokens.js";
import {
  loadPlaybooks,
  playbookExists,
} from "../../modules/playbooks/index.js";
import {
  getOrchestrationConfig,
  updateLastUsedPlaybook,
} from "../../shared/config/index.js";
import { ConflictError, ValidationError } from "../../shared/errors/index.js";
import { actionableCard } from "./card-target.js";
import { assertBoardNotDeleting, getBoard, isBoardDeleting } from "./boards.js";
import { restatRepos } from "./workspaces.js";
import { chosenAccountRefusal } from "../../modules/accounts/index.js";
import {
  columnChangesSince,
  pushColumnChanges,
  snapshotColumns,
} from "./linear-outbound.js";
import {
  steps,
  stopPendingCodexSessions,
  CODEX_STOP_FAILURE,
  StartStepError,
  cardSessionsRoot,
  recordLaunchModel,
  type SagaContext,
  type SagaStep,
} from "./steps.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { waitForMemory } from "./memory-wait.js";
import { floorExiting } from "./floor-release.js";

const MEMORY_STEP = "checking memory";

export class ParkedStartError extends ConflictError {
  constructor(session: Session) {
    super(
      parkedWithoutConversation({
        state: session.state,
        activeSessionId: session.id,
        sessionRuntime: session.runtime,
        claudeSessionId: session.claudeSessionId,
      })
        ? "This session is parked. Start another session."
        : "This session is parked. Resume it or start another session.",
    );
  }
}

/** Check the failed session before a Retry changes the active session. */
function retryTarget(
  card: Card,
  provider: CardStartInput["provider"],
  newSession?: boolean,
): Card {
  const id = card.startError?.sessionId;
  if (provider !== "codex" || newSession || !id || id === card.activeSessionId)
    return card;
  const target = card.sessions?.find((s) => s.id === id);
  if (!target) return card;
  return {
    ...card,
    activeSessionId: id,
    workspace: target.workspace,
    workspacePath: target.workspacePath,
  };
}

function startTarget(card: Card) {
  const activeRecord = card.sessions?.find(
    (s) => s.id === card.activeSessionId,
  );
  const storedPath = activeRecord?.workspacePath ?? card.workspacePath;
  const name =
    activeRecord?.branch ??
    (storedPath ? path.basename(storedPath) : card.identifier);
  return { activeRecord, name };
}

function shellAtPrompt(target: string): Promise<boolean> {
  return paneAtPrompt(`${target}:`).catch(() => false);
}

export const REATTACH_STATUS_CLEAR_MS = 5000;

/**
 * Map any thrown saga error to the structured StartError the card renders. Never leaks config.
 *
 * @remarks `newSession` rides every error this saga produces, so Retry reproduces "start another
 * session" intent regardless of which step failed.
 */
function toStartError(
  err: unknown,
  stepName: string,
  newSession: boolean,
  intent: Card["provisioningIntent"],
): StartError {
  const base = {
    ...(newSession && { newSession: true }),
    ...(intent && { provider: intent.provider }),
    ...(!newSession && intent?.sessionId && { sessionId: intent.sessionId }),
  };
  if (err instanceof StartStepError) {
    return {
      step: err.step,
      stderr: err.stderr,
      variant: err.variant,
      ...base,
    };
  }
  const e = err as Error & { stderr?: string; code?: string };
  return {
    step: stepName,
    stderr:
      e.code === RENEWAL_STUCK_CODE
        ? RENEWAL_STUCK_MESSAGE
        : (e.stderr ?? e.message ?? String(err)),
    variant: "generic",
    ...base,
  };
}

/**
 * Finish a start saga and queue the Linear state push when it moved the card out of To Do.
 *
 * @remarks The push runs off the saga's path, and a start from any other column never pushes.
 */
export async function completeStartAndPush(
  cardId: string,
  sessionId: string | undefined,
  fields: StartedSessionFields,
): Promise<void> {
  const before = snapshotColumns(cardId);
  await recordStart(cardId, sessionId, fields);
  void pushColumnChanges(
    columnChangesSince(before).filter((c) => c.fromCol === "todo"),
  );
}

/**
 * Run the start saga for `cardId`. Fire-and-forget from the route (202 already sent); all
 * further state reaches the UI via the store's automatic SSE broadcast.
 * @remarks Drives the four steps forward through the single-writer store and compensates in
 * reverse over saga bookkeeping on any failure, leaving the card in To Do (ORCH-01/03). The
 * one-saga-per-card in-flight guard is a synchronous check-then-set on the store (not a
 * module-local Set) so the poller's reconcile can see it and refuse to remove a card whose start
 * is in flight (CR-01). Every start lands the card on In Progress. A primary start saves the
 * request's `playbook` and `crossSessionInbound` into `card.startIntent` only once the saga
 * proceeds to launch, merging per field so a request carrying one keeps the stored other. A
 * new-session request leaves the stored intent alone and applies its own fields to that session's
 * first launch only, and a request without `playbook` falls back to the stored one, so Retry after
 * a failed start and a bare Restart reproduce the chosen playbook instead of silently degrading to
 * a playbook-less session. Route validation only covers names arriving in the request body, so a
 * stored playbook name that no longer resolves (renamed or deleted since the original start) is
 * surfaced as a start warning via the same channel as the fetch-fallback notice. The warning must
 * ride `ctx.warnings` because `completeStart` clears `startWarning`. The
 * already-running reattach branch re-registers the card's persisted hook token (mirroring
 * resume's reattach) so a live session adopted after a backend restart — e.g. an interrupted
 * saga plus Retry, which never reaches boot reconcile because only completeStart sets
 * `tmuxSession` — keeps its hook POSTs authenticating instead of silently 401ing forever. An
 * explicitly chosen `playbook` (not the intent fallback) is persisted as the picker's remembered
 * default only after `completeStart` succeeds, matching the "saved on successful kickoff" contract
 * — a failed start must never overwrite a working remembered default.
 * @remarks (Phase 91) The reattach branch registers the card's persisted token against
 * `card.activeSessionId` because this reattach always targets the card's ACTIVE session by
 * construction — it can never reattach onto a sibling.
 * @remarks (Phase 94) `opts.newSession` gates this early-return: without the gate, a
 * second-session request would be silently swallowed and reattach onto session 1 instead of
 * starting a new one. When set, the naming source is derived ONCE via `store.reserveNewSession`
 * (`sessionName`/`session`/`workspacePath` below) before the reattach check even runs, and the
 * check's `hasSession` target carries the `=` exact-match prefix — copying `resume-session.ts:64`
 * — because tmux 3.6a prefix-matches a longer sibling when the exact short name is absent; without
 * it, a genuine FIRST start on a card whose only live session is a suffixed sibling would
 * reattach onto the wrong session. The card-level `isStarting`/`beginStart` gate above (not a
 * per-session key) is what actually serializes the reserve step: two concurrent new-session POSTs
 * mint two DIFFERENT session ids, so a per-session key could never collide and would let both
 * through, whereas the card gate makes the second request return early and COALESCE onto the
 * session the first reserve already minted — one session, not an error.
 * @remarks (Phase 95) Inheritance is an OPTION on this saga, never a second path (criterion 5):
 * `opts.inheritFrom` rides the same `newSession` reservation call rather than a parallel entry
 * point. The authoritative parent resolution lives entirely in `store.reserveNewSession` — this
 * function never re-resolves it or re-checks the card's own session list to find the parent
 * itself, so there is exactly one chokepoint for "does this id name a session the card owns".
 * The saga context's inherited-base-ref field carries the parent's BRANCH, not its session id,
 * because the consuming saga step needs a git ref to build a worktree from.
 * @remarks A non-newSession start derives `sessionName` from the ACTIVE session
 * record's own `branch`, then the basename of the stored `workspacePath` (a legacy record after a
 * move), then `card.identifier` for a first start and for a cleaned-up card. A bare Restart or reattach of a card whose active session is a suffixed
 * sub-session therefore rebuilds THAT session's branch/workspace/tmux instead of silently
 * retargeting the primary's, which used to overwrite the sub-session's record with session 1's
 * fields.
 * @remarks A start on a card whose active session runs the stream runtime, not lost
 * and not stopped, returns at once: that session has no tmux name to reattach to, and its process
 * restarts on the next message, so a second process must not be spawned.
 * @remarks A card of a board whose delete runs returns at once, in the same tick as the
 * in-flight mark, so no session starts in a folder that the delete removes.
 * @see docs/ARCHITECTURE.md#orchestration-saga
 */
export async function startSession(
  cardId: string,
  extraDirection: string,
  config: Config,
  opts?: {
    playbook?: string;
    crossSessionInbound?: CrossSessionInbound;
    newSession?: boolean;
    inheritFrom?: string;
    account?: string;
    provider?: "codex";
    expectedCodex?: boolean;
  },
): Promise<void> {
  const hold = backgroundTurn();
  if (hold) await hold;
  if (
    store.isStarting(cardId) ||
    isBoardDeleting(store.getCard(cardId)?.boardKey)
  )
    return;
  store.beginStart(cardId);
  const wantsNewSession = opts?.newSession === true;
  let reserved: ReservedSession | null = null;
  let settleReason: string | undefined;
  let finishStart: (() => void) | undefined;
  try {
    const card = store.getCard(cardId);
    if (!card) return;

    const playbookName = opts?.playbook ?? card.startIntent?.playbook;

    const target = retryTarget(card, opts?.provider, wantsNewSession);
    const { activeRecord, name } = startTarget(target);
    let codex: boolean;
    try {
      codex = codexStart(
        target,
        opts?.provider,
        wantsNewSession,
        opts?.inheritFrom,
        opts?.account,
      );
      if (opts?.expectedCodex !== undefined && codex !== opts.expectedCodex)
        throw new ConflictError(
          "The active session uses a different provider. Try again.",
        );
    } catch (err) {
      if (opts?.expectedCodex === undefined || !(err instanceof ConflictError))
        throw err;
      console.warn("[start-session] start refused:", err);
      return;
    }
    if (target !== card && activeRecord) {
      await store.switchActiveSession(cardId, activeRecord.id);
      if (card.activeSessionId !== activeRecord.id) return;
    }
    let sessionName = name;
    if (
      codex &&
      !(await stopPendingCodexSessions(
        card,
        wantsNewSession ? undefined : activeRecord?.id,
      ))
    ) {
      const stderr = CODEX_STOP_FAILURE;
      settleReason = "Start failed: " + stderr;
      await store.setStartError(cardId, {
        provider: "codex",
        ...(!wantsNewSession && activeRecord && { sessionId: activeRecord.id }),
        step: "stopping previous Codex session",
        stderr,
        variant: "generic",
        newSession: wantsNewSession,
      });
      return;
    }
    if (wantsNewSession) {
      reserved = await store.reserveNewSession(
        cardId,
        card.identifier,
        opts?.inheritFrom,
      );
      if (reserved == null) {
        const stderr =
          opts?.inheritFrom != null
            ? "unknown session to inherit from"
            : "no existing session to start another from";
        settleReason = "Start failed: " + stderr;
        await store.setStartError(cardId, {
          ...(codex && { provider: "codex" }),
          step: "reserving session",
          stderr,
          variant: "generic",
          newSession: true,
        });
        return;
      }
      sessionName = reserved.sessionName;
    }
    const session = "dsp-" + sessionName;
    const workspacePath = path.join(
      cardSessionsRoot(card, config) ?? "",
      sessionName,
    );

    if (
      reserved == null &&
      chatSessionRuns({
        runtime: activeRecord?.runtime,
        state: activeRecord?.state,
        sessionLost: card.sessionLost,
      })
    ) {
      return;
    }

    if (!codex && reserved == null && (await hasSession(`=${session}`))) {
      if (card.hookToken && card.activeSessionId) {
        registerHookToken(card.hookToken, cardId, card.activeSessionId);
      }
      await recordAttachment(cardId, card.activeSessionId, {
        workspacePath: activeRecord?.workspacePath ?? workspacePath,
        branch: sessionName,
        tmuxSession: session,
      });
      settleReason = "Attached, no turn runs";
      setTimeout(
        () =>
          void store.setStatusReason(
            cardId,
            null,
            "Already running, reattached",
          ),
        REATTACH_STATUS_CLEAR_MS,
      ).unref();
      return;
    }

    if (
      !wantsNewSession &&
      (opts?.playbook !== undefined || opts?.crossSessionInbound !== undefined)
    ) {
      await store.setStartIntent(cardId, {
        ...card.startIntent,
        ...(opts.playbook !== undefined && { playbook: opts.playbook }),
        ...(opts.crossSessionInbound !== undefined && {
          crossSessionInbound: opts.crossSessionInbound,
        }),
      });
    }

    const playbookBody = playbookName
      ? (await loadPlaybooks()).find((p) => p.name === playbookName)?.body
      : undefined;
    const warnings: string[] = [];
    if (playbookName !== undefined && playbookBody === undefined) {
      warnings.push("saved playbook not found, started without it");
    }

    await store.setExtraDirection(cardId, extraDirection);

    const launchIntent =
      wantsNewSession &&
      (opts?.playbook !== undefined || opts?.crossSessionInbound !== undefined)
        ? {
            ...card.startIntent,
            ...(opts.playbook !== undefined && { playbook: opts.playbook }),
            ...(opts.crossSessionInbound !== undefined && {
              crossSessionInbound: opts.crossSessionInbound,
            }),
          }
        : undefined;

    const ctx: SagaContext = {
      card,
      identifier: card.identifier,
      sessionName,
      sessionId: reserved?.sessionId,
      workspacePath: "",
      extraDirection,
      config,
      createdWorkspaceDir: false,
      createdWorktrees: [],
      createdBranches: [],
      tmuxSessionCreated: false,
      restarted: card.sessionLost === true,
      playbookBody,
      warnings,
      inheritBaseRef: reserved?.parentBranch,
      launchIntent,
      codex,
      startFinished: codex
        ? new Promise<void>((resolve) => {
            finishStart = resolve;
          })
        : undefined,
      requestedAccountId: opts?.account,
    };

    const intent = codex
      ? {
          provider: "codex" as const,
          ...(wantsNewSession && { newSession: true }),
          sessionId: reserved?.sessionId ?? card.activeSessionId,
        }
      : undefined;
    const done: SagaStep[] = [];
    let currentStep: SagaStep | undefined;
    try {
      const memory = await waitForMemory(
        card.boardKey ?? DEFAULT_BOARD_KEY,
        () => store.setProvisioning(cardId, "Waiting for memory…", intent),
      );
      if (!memory.ok)
        throw new StartStepError(MEMORY_STEP, memory.reason, "config");
      for (const step of steps) {
        currentStep = step;
        await store.setProvisioning(
          cardId,
          codex && step.name === "starting claude"
            ? "Starting Codex…"
            : step.statusText,
          intent,
        );
        await step.run(ctx);
        done.push(step);
      }
      currentStep = undefined;
      await completeStartAndPush(cardId, reserved?.sessionId, {
        workspacePath: ctx.workspacePath,
        branch: sessionName,
        tmuxSession: ctx.stream ? undefined : session,
        claudeAccountId: ctx.claudeAccountId,
        ...(opts?.account !== undefined || ctx.accountPinned === true
          ? { accountPinned: true }
          : {}),
        replacedPendingAccountId: ctx.replacedPendingAccountId,
      });
      if (ctx.launchArgv) {
        await recordLaunchModel(
          cardId,
          reserved?.sessionId ?? store.getCard(cardId)?.activeSessionId,
          ctx.launchArgv,
        );
      }
      if (card.workspace?.folder) {
        await store.setLastUsedFolder(
          card.boardKey ?? DEFAULT_BOARD_KEY,
          card.workspace.folder,
        );
      }
      if (ctx.warnings.length > 0) {
        await store.setStartWarning(cardId, ctx.warnings.join("; "));
      }
      if (opts?.playbook !== undefined) {
        try {
          updateLastUsedPlaybook(opts.playbook);
        } catch (err) {
          console.error("[start-session] updateLastUsedPlaybook failed:", err);
        }
      }
    } catch (err) {
      if (currentStep) {
        await currentStep.undo(ctx).catch(() => {});
      }
      for (const step of [...done].reverse()) {
        await step.undo(ctx).catch(() => {});
      }
      if (reserved != null) {
        const reservedId = reserved.sessionId;
        const owner = store
          .getCard(cardId)
          ?.sessions?.find((s) => s.id === reservedId);
        if (!codex || (!owner?.claudeSessionId && !owner?.codexStopPending))
          await store.rollbackReservedSession(cardId, reservedId);
      }
      const startError = toStartError(
        err,
        currentStep?.name ?? "starting",
        wantsNewSession,
        intent,
      );
      if (reserved || card.sessionLost) {
        const ended = reserved?.sessionId ?? card.activeSessionId;
        if (ended) await forgetEndedProcess(cardId, ended);
      }
      await store.setStartError(cardId, startError);
      settleReason = "Start failed: " + startError.stderr;
    } finally {
      ctx.releaseLogin?.();
    }
  } finally {
    store.endStart(cardId);
    finishStart?.();
    if (settleReason) await settleCard(cardId, settleReason);
  }
}

export interface CardStartInput {
  provider?: "claude" | "codex" | undefined;
  extraDirection: string;
  playbook?: string | undefined;
  crossSessionInbound?: CrossSessionInbound | undefined;
  newSession?: boolean | undefined;
  inheritFrom?: string | undefined;
  workspace?: NonNullable<Card["workspace"]> | undefined;
  accountId?: string | undefined;
}

export const sessionStarter: { start: typeof startSession } = {
  start: startSession,
};

/**
 * The reason a start cannot inherit from a session, or null when it can.
 *
 * @remarks `inheritFrom` is client-supplied and ends as a git ref for the new worktree, so it must
 * name a session of this card and come with `newSession`.
 */
function inheritFromError(
  card: Card,
  newSession: boolean | undefined,
  inheritFrom: string | undefined,
): string | null {
  if (inheritFrom === undefined) return null;
  if (!newSession) return "inheritance requires a new session";
  if (!card.sessions?.some((s) => s.id === inheritFrom))
    return "unknown session to inherit from";
  return null;
}

/**
 * True when a start on the card would reattach to its running session instead of launching.
 *
 * @remarks Mirrors the two early returns of {@link startSession}, so a chosen account is refused
 * where the saga would drop it. The running session changes account through the move route.
 */
async function activeSessionRuns(card: Card): Promise<boolean> {
  const record = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (record?.runtime === "stream") {
    return chatSessionRuns({
      runtime: record.runtime,
      state: record.state,
      sessionLost: card.sessionLost,
    });
  }
  return (
    record?.tmuxSession != null && (await hasSession(`=${record.tmuxSession}`))
  );
}

/**
 * Run every check of a card start and answer what the commit needs.
 *
 * @remarks The start dialog route and the blocked start both call it, so the two paths cannot
 * drift. A paused card is refused (`card-paused`) because a new session would orphan its stopped
 * processes. A chosen account that cannot run is refused here, so the start never falls through to
 * another account.
 */
export async function prepareCardStart(
  id: string,
  input: CardStartInput,
): Promise<Config> {
  const { playbook, newSession, inheritFrom, workspace } = input;
  const card = retryTarget(actionableCard(id), input.provider, newSession);

  codexStart(card, input.provider, newSession, inheritFrom, input.accountId);
  if (card.paused) throw new ConflictError("card-paused");

  if (card.column === "done") {
    throw new ConflictError("cannot start a session for a Done card");
  }

  const { activeRecord, name } = startTarget(card);
  const target = `=dsp-${name}`;
  if (
    !newSession &&
    activeRecord &&
    isParked(activeRecord) &&
    activeRecord.runtime !== "stream"
  ) {
    if (
      (await hasSession(target)) &&
      (floorExiting(activeRecord.id) || (await shellAtPrompt(target)))
    ) {
      throw new ParkedStartError(activeRecord);
    }
  }

  if (card.column === "inbox") {
    throw new ConflictError(
      "cannot start a session from the Inbox: promote to To Do first",
    );
  }

  if (!/^[A-Za-z0-9]+-\d+$/.test(card.identifier)) {
    throw new ValidationError(`invalid ticket identifier: ${card.identifier}`);
  }

  if (
    newSession &&
    !card.sessions?.some((s) => s.id === card.activeSessionId)
  ) {
    throw new ConflictError("no existing session to start another from");
  }

  const inheritError = inheritFromError(card, newSession, inheritFrom);
  if (inheritError != null) throw new ConflictError(inheritError);

  const config = getOrchestrationConfig();
  if (!config) {
    throw new ValidationError("orchestration config is not loaded", {
      variant: "config",
    });
  }

  if (playbook !== undefined && !(await playbookExists(playbook))) {
    throw new ValidationError("unknown playbook", { variant: "playbook" });
  }

  if (
    !newSession &&
    activeRecord &&
    activeRecord.runtime !== "stream" &&
    !isParked(activeRecord) &&
    activeRecord.tmuxSession === `dsp-${name}` &&
    !cardLocked(card.id) &&
    (await sessionEnvHas(target, SHELL_SESSION_ENV)) &&
    (await shellAtPrompt(target)) &&
    (await panePidsBySession())?.get(`dsp-${name}`)?.length === 1 &&
    !cardLocked(card.id)
  ) {
    const label = sessionAgentLabel(
      activeRecord.agentLabel,
      DEFAULT_AGENT_LABEL,
    );
    if (guard.agentPresent(await paneCommands(`${target}:`)))
      throw new ConflictError(guard.launchRefusalText("agent-present", label));
    throw new ConflictError(
      `No agent runs in this terminal. Use Run ${label}, or start another session.`,
    );
  }

  if (input.accountId !== undefined) {
    if (!newSession && (await activeSessionRuns(card))) {
      throw new ConflictError("session-running");
    }
    const refusal = await chosenAccountRefusal(input.accountId);
    if (refusal !== null) throw new ConflictError(refusal);
  }

  if (
    !newSession &&
    chatSessionRuns({
      runtime: activeRecord?.runtime,
      state: activeRecord?.state,
      sessionLost: card.sessionLost,
    })
  ) {
    throw new ConflictError(
      "This card already has a chat session. Send a message in the Chat tab to continue it.",
    );
  }

  if (workspace) {
    if (workspace.repos.some((r) => r.base.startsWith("-"))) {
      throw new ValidationError("invalid base branch", { variant: "config" });
    }
    if (!(await restatRepos(workspace.repos))) {
      throw new ValidationError("Can't start: a selected repo is missing", {
        variant: "config",
      });
    }
  } else if (!card.workspace) {
    throw new ValidationError("No workspace selected for this ticket", {
      variant: "config",
    });
  }

  return config;
}

/**
 * Store the workspace of a prepared start, run `beforeStart`, then begin the session start.
 *
 * @remarks A start already in progress for the card is refused before any write, so no caller
 * answers success for a start that did not begin. The `board-deleting` check runs again right
 * before the start, because a board delete can begin during the awaits.
 */
export async function commitCardStart(
  id: string,
  config: Config,
  input: CardStartInput,
  beforeStart?: () => Promise<void>,
): Promise<void> {
  if (store.isStarting(id)) {
    throw new ConflictError("a session start is already in progress");
  }
  const current = store.getCard(id);
  assertBoardNotDeleting(current?.boardKey);
  const target =
    current && retryTarget(current, input.provider, input.newSession);
  const codex =
    target &&
    codexStart(
      target,
      input.provider,
      input.newSession,
      input.inheritFrom,
      input.accountId,
    );
  if (target !== current && target?.activeSessionId)
    await store.switchActiveSession(id, target.activeSessionId);
  if (input.workspace) await store.setCardWorkspace(id, input.workspace);
  await beforeStart?.();
  assertBoardNotDeleting(store.getCard(id)?.boardKey);
  const start = sessionStarter.start(id, input.extraDirection, config, {
    playbook: input.playbook,
    crossSessionInbound: input.crossSessionInbound,
    newSession: input.newSession,
    inheritFrom: input.inheritFrom,
    expectedCodex: codex,
    ...(codex && input.provider === "codex" && { provider: "codex" }),
    account: input.accountId,
  });
  if (codex)
    void start.catch((err: unknown) =>
      console.warn("[start-session] start refused:", err),
    );
  else void start;
}

/**
 * The workspace a start body names, or undefined when the card keeps its saved one.
 *
 * @remarks A workspace with no repository counts only on a board with no repository. On a board
 * with repositories it is a stale client body, so the saved workspace decides.
 */
function bodyWorkspace(
  card: Card,
  workspace: CardStartInput["workspace"],
): CardStartInput["workspace"] {
  if (workspace === undefined || workspace.repos.length > 0) return workspace;
  const board = getBoard(card.boardKey ?? DEFAULT_BOARD_KEY);
  return board.repositories.length === 0 ? workspace : undefined;
}

export async function startCardFromDialog(
  id: string,
  input: CardStartInput,
): Promise<void> {
  const card = actionableCard(id);
  const start = {
    ...input,
    workspace: bodyWorkspace(card, input.workspace),
  };
  const config = await prepareCardStart(id, start);
  await commitCardStart(id, config, start);
}
