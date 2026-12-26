import { ensureStreamView } from "./stream-session.js";
import { isLiveAgentSession } from "../../../shared/stream-session.js";
import { launchGuard as guard } from "../../modules/launch-guard/index.js";
import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../../shared/account-chain.js";
import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { backgroundTurn } from "../../modules/updates/index.js";
import {
  activeSessionParked,
  isParked,
  PARK_REFUSALS,
  RESUMING_TEXT,
  type ParkRefusal,
} from "../../../shared/session-park.js";
import {
  settleCard,
  forgetEndedProcess,
} from "../../modules/card-status/index.js";
import fsp from "node:fs/promises";
import path from "node:path";
import type { Card, Session } from "../../../shared/types.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  capturePane,
  paneAtPrompt,
  paneCommands,
  sessionEnvHas,
  hasSession,
  killSession,
  widenNarrowWindow,
} from "../../shared/tmux/index.js";
import {
  canonicalAccountId,
  resolveLaunchAccount,
  waitForRenewal,
  holdClaudeLogin,
} from "./claude-accounts.js";
import { applyPendingAtLaunch, terminalLaunchModel } from "./session-model.js";
import {
  launchClaude,
  stopPendingCodexSessions,
  CODEX_STOP_FAILURE,
  awaitReplReady,
  buildLaunch,
  syncWorkspace,
  existingHooks,
  RESUME_MISSING,
  SHELL_SESSION_ENV,
  StartStepError,
  recordLaunchModel,
  typeLaunchLine,
} from "./steps.js";
import {
  recordNewestConversation,
  recordResumeTarget,
} from "./resume-target.js";
import { continueSession } from "./pause-card.js";
import { registerHookToken } from "./hook-tokens.js";
import { REATTACH_STATUS_CLEAR_MS } from "./start-session.js";
import { isBoardDeleting } from "./boards.js";
import { ensureTerminal } from "./terminal.js";
import { waitForMemory } from "./memory-wait.js";

import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../shared/types.js";
import {
  NO_SESSION_PROVIDER_ID,
  assertSingleCodexSession,
  getProvider,
  readParkActivity,
} from "../../modules/providers/index.js";
import { ConflictError } from "../../shared/errors/index.js";
import { withCardLock, withResume } from "./card-lock.js";
import { actionableCard } from "./card-target.js";
import { memoryCheck } from "./memory-governor.js";
import { pointShellAt } from "./session-account-move.js";
import { forgetTurnState, markRelaunched } from "./session-turn.js";
import {
  record,
  markNeedsInput,
  rootOf,
  sessionOf,
} from "./supervisor-record.js";

/** The card lock can end before the shell starts a visible agent process. */
const pendingLaunches = new Set<string>();
const ACCOUNT_STEP = "resolving Claude account";
const MEMORY_STEP = "checking memory";

export function isFolder(dir: string): Promise<boolean> {
  return fsp.stat(dir).then(
    (s) => s.isDirectory(),
    () => false,
  );
}

/**
 * Refuse the relaunch of a session whose workspace folder is gone, with one `resume_failed` event.
 *
 * @remarks tmux starts a pane in the home folder when its cwd is missing, and a continued claude
 * there resumes the newest conversation of another session. The session goes to `needs_input`
 * with `resume_failed`, so the card shows the refusal.
 */
async function refuseMissingWorkspace(
  cardId: string,
  sessionId: string,
  workspacePath: string,
): Promise<void> {
  await store.setSessionStateIfSession(
    cardId,
    sessionId,
    "needs_input",
    "resume_failed",
  );
  await store.recordResumeFailure(
    cardId,
    sessionId,
    `workspace-missing: ${workspacePath}`,
  );
  console.error(`[resume] refused for card ${cardId} (workspace missing)`);
}

function activeRuntime(card: Card): Session["runtime"] {
  return card.sessions?.find((s) => s.id === card.activeSessionId)?.runtime;
}

/**
 * Forget the turn of a lost session.
 *
 * @remarks The replacement has no turn until it receives input, even if the lost process
 * was working.
 */
async function forgetLostTurn(cardId: string, session: Session): Promise<void> {
  await forgetEndedProcess(cardId, session.id);
  if (session.state === "working")
    await store.setSessionStateIfSession(cardId, session.id, "idle");
}

function checkCodexResume(card: Card) {
  const active = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (active?.provider === "codex") assertSingleCodexSession(card, active.id);
}

export function beginResume(card: Card): void {
  checkCodexResume(card);
  void resumeSession(card.id);
}

/** A memory wait or account change can outlive the parked session that requested the launch. */
function assertParkedLaunch(
  cardId: string,
  sessionId: string,
  saved: string | undefined,
): void {
  const card = store.getCard(cardId);
  const session = card?.sessions?.find((s) => s.id === sessionId);
  if (
    !saved ||
    card?.activeSessionId !== sessionId ||
    session?.state !== "released" ||
    session.runtime === "stream" ||
    agentSessionId(session) !== saved ||
    store.isCleaningUp(cardId)
  )
    throw new Error("No parked conversation");
}

/**
 * Reconnect a card's terminal, relaunching the session when its tmux pane is gone.
 *
 * @remarks `ensureTerminal` can only respawn ttyd. When the pane itself has vanished, the session
 * is marked lost and the resume saga relaunches Claude in the same worktree, so one Reconnect
 * click recovers instead of dead-ending.
 */
export async function reconnectTerminal(cardId: string): Promise<void> {
  const card = store.getCard(cardId);
  if (!card?.activeSessionId) return;
  const active = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (active?.provider === "codex") {
    if (!agentSessionId(active))
      throw new ConflictError("This card has no Codex thread yet.");
    if (
      active.runtime !== "stream" ||
      !isLiveAgentSession(card, active) ||
      store.isCleaningUp(cardId)
    )
      throw new ConflictError("This card has no live Codex session.");
    await ensureStreamView(cardId, active.id);
    return;
  }
  if (activeSessionParked(card)) {
    await resumeParkedSession(card.id);
    const live = store.getCard(card.id);
    if (
      live?.tmuxSession &&
      live.activeSessionId === card.activeSessionId &&
      !live.ttydPort
    )
      await ensureTerminal(card.id, card.activeSessionId, live.tmuxSession);
    return;
  }
  if (!card.tmuxSession) return;
  if (await hasSession(`=${card.tmuxSession}`)) {
    await widenNarrowWindow(card.tmuxSession);
    await ensureTerminal(cardId, card.activeSessionId, card.tmuxSession);
    return;
  }
  if (activeRuntime(card) === "stream") {
    await store.detachSessionTerminal(cardId, card.activeSessionId);
    return;
  }
  if (store.isCleaningUp(cardId)) return;
  await store.markSessionLost(cardId, card.activeSessionId);
  await resumeSession(cardId);
}

/**
 * Resume the active session without sending a kickoff or changing In Review.
 *
 * @remarks A manual resume leaves an idle card waiting for input. The supervisor
 * sends a continue prompt after a successful resume. Reuse the start primitives (trust
 * pre-seed, binary resolve, session spawn, readiness poll) minus the kickoff. The one-saga-per-card
 * guard (CR-01) is shared with Start so Resume can never race it. On an already-live session it
 * idempotently re-adopts. Fire-and-forget from the route (202 already sent); all state reaches the
 * UI via the store's SSE broadcast. On failure the partial tmux is torn down and
 * `recordResumeFailure` restores `sessionLost` plus the failure notice in one SSE-visible
 * mutation, so the panel re-enables Resume and renders the spec'd error copy. Hook injection
 * mirrors the start saga: a relaunch on a hooks-capable CLI mints a FRESH token (persisted before
 * the session exists) and carries `--settings` plus the three `DISPATCH_*` env vars, while the
 * `hookRoutedAt` routing latch stays unstamped until a hook POST actually authenticates
 * (`WR-05`) — a resumed session sends no kickoff, so it may sit idle for a long time, and
 * predicting the latch would strand it with no status channel at all; a reattach re-registers the
 * card's persisted token so an in-memory
 * registry lost to a backend restart re-learns the live session's secret; below the capability
 * floor or under `statusChannel: "pane"` the relaunch argv is byte-identical to the pre-hooks
 * shape, and that branch first resets the card's hook-channel state so a stale persisted
 * latch/token from an earlier hook-capable session can never survive into a hook-silent one.
 * SECURITY: errors
 * are logged content-free — no stderr or pane text leaks (the pane payload rides
 * StartStepError.message, so only the step name may be logged).
 * @remarks (Phase 91) Both reattach paths — the already-live-tmux-session branch above and
 * `start-session.ts`'s own reattach — register the card's persisted token against
 * `card.activeSessionId` because a reattach always targets the card's ACTIVE session by
 * construction; neither path can ever reattach onto a sibling. The fresh-mint branch closes the
 * token-before-session sequencing hazard structurally, mirroring `steps.ts#startClaude`:
 * `store.mintHookChannel` persists the token AND reports which session it landed on, and only
 * then is the token registered against that real id — a `mintHookChannel` reporting no session
 * (unknown card id, or one whose active pointer names no record) skips registration and falls
 * through to the hook-silent launch.
 * @remarks (`WR-01`) The stale token is SNAPSHOTTED before the mint, matching `steps.ts`'s own
 * ordering. `store.getCard` returns the live Map entry, so `mintHookChannel` overwrites
 * `card.hookToken` in place: reading it after the mint would hand `registerHookToken` the token it
 * is about to register, degenerating re-mint hygiene into `delete(token)` then `set(token)` and
 * leaving the genuinely stale credential resolving forever.
 * @remarks Parked sessions keep their exact id even if the folder has newer transcripts.
 * The caller owns their idle transition and reports launch failures directly to waiting sends.
 * @remarks For other sessions the resume id comes from the folder choice in `resume-target.ts`, which compares the
 * conversation files in the project folder with the stored nodes. A refused id is stamped missing
 * with `store.markClaudeSessionMissing`, and its file is left out of the next choice.
 * @remarks Resume targets the ACTIVE session record, whatever its ordinal: the tmux
 * name derives from that record's own `branch` (fallback: the workspacePath basename, identical
 * for every generation of card), NEVER from `card.identifier`, which is only session 1's name and
 * would cross-wire a sub-session's resume onto the primary's tmux. The failure-path kill targets
 * the SAME derived name, and every store write carries the session id captured at saga entry, so
 * a mid-resume active-pointer switch can neither kill a live sibling nor stamp the resumed tmux
 * onto the wrong record.
 * @see docs/ARCHITECTURE.md#in-review-lifecycle
 */
export async function resumeSession(
  cardId: string,
  origin: "manual" | "supervisor" | "parked" = "manual",
): Promise<void> {
  const hold = backgroundTurn();
  if (hold) await hold;
  const parked = origin === "parked";
  const current = store.getCard(cardId);
  if (current) checkCodexResume(current);
  if (current && !parked && activeSessionParked(current)) {
    if (origin === "supervisor") return;
    return resumeParkedSession(current.id);
  }
  if (
    store.isStarting(cardId) ||
    isBoardDeleting(store.getCard(cardId)?.boardKey)
  ) {
    if (parked) throw new Error("Session unavailable");
    return;
  }
  store.beginStart(cardId);
  let recovering = false;
  let launched = false;
  let releaseLogin: (() => void) | undefined;
  let killTarget: string | null = null;
  let sessionId: string | undefined;
  let attempted: string | undefined;
  let settleReason: string | undefined;
  try {
    const card = store.getCard(cardId);
    if (!card?.workspacePath || !card.activeSessionId) {
      if (parked) throw new Error("Session unavailable");
      return;
    }
    sessionId = card.activeSessionId;
    if (!parked) await store.clearResumeError(cardId);
    const active = card.sessions?.find((s) => s.id === sessionId);
    const saved = active && agentSessionId(active);
    const previous = canonicalAccountId(active?.claudeAccountId);
    const targetId = sessionId;
    const beforeInput = parked
      ? () => assertParkedLaunch(cardId, targetId, saved)
      : undefined;
    beforeInput?.();
    const session =
      "dsp-" + (active?.branch ?? path.basename(card.workspacePath));
    if (!parked) killTarget = session;

    if (active?.runtime === "stream") {
      killTarget = null;
      if (
        active.tmuxSession != null ||
        (card.sessionLost !== true && active.state !== "stopped")
      ) {
        return;
      }
      if (
        active.provider === "codex" &&
        !(await stopPendingCodexSessions(card, sessionId))
      ) {
        await store.recordResumeFailure(cardId, sessionId, CODEX_STOP_FAILURE);
        return;
      }
      await forgetLostTurn(cardId, active);
      settleReason = "Resumed, no prompt sent";
      if (!(await isFolder(card.workspacePath))) {
        await refuseMissingWorkspace(cardId, sessionId, card.workspacePath);
        return;
      }
      await store.reviveStreamSession(cardId, sessionId);
      return;
    }

    if (await hasSession(`=${session}`)) {
      if (parked) throw new Error("Terminal already exists");
      if (card.hookToken && card.activeSessionId) {
        registerHookToken(card.hookToken, cardId, card.activeSessionId);
      }
      await store.resumeSession(cardId, { session }, sessionId);
      settleReason = "Attached, no turn runs";
      await ensureTerminal(cardId, sessionId, session);
      return;
    }

    killTarget = null;
    recovering = true;
    if (active) await forgetLostTurn(cardId, active);
    settleReason = "Resumed, no prompt sent";
    if (!(await isFolder(card.workspacePath))) {
      if (parked) throw new Error("Workspace missing");
      await refuseMissingWorkspace(cardId, sessionId, card.workspacePath);
      return;
    }
    let waited = false;
    const memory = await waitForMemory(
      card.boardKey ?? DEFAULT_BOARD_KEY,
      () => {
        if (parked) return Promise.resolve();
        waited = true;
        return store.setStatusReason(cardId, "Waiting for memory…");
      },
    );
    if (waited) await store.setStatusReason(cardId, null);
    if (!memory.ok)
      throw new StartStepError(MEMORY_STEP, memory.reason, "config");
    beforeInput?.();
    const account = await resolveLaunchAccount(
      await applyPendingAtLaunch(cardId, sessionId),
    ).catch((err: unknown) => {
      throw new StartStepError(
        ACCOUNT_STEP,
        err instanceof ConflictError && err.code === RENEWAL_STUCK_CODE
          ? RENEWAL_STUCK_MESSAGE
          : err instanceof Error
            ? err.message
            : String(err),
        "config",
      );
    });
    if (parked) {
      attempted = saved;
    } else if (active) {
      const target = await recordResumeTarget(card, active);
      if (target.mode === "resume") attempted = target.sessionId;
    }
    killTarget = null;
    let hookSilent = false;
    releaseLogin = holdClaudeLogin(account.id);
    await launchClaude({
      cardId,
      sessionId,
      tmuxSession: session,
      cwd: card.workspacePath,
      leadingArgs: getProvider(
        active ? sessionProvider(active) : NO_SESSION_PROVIDER_ID,
      ).resume(attempted, {
        continueLast: true,
      }),
      account,
      copyConversation: parked && previous !== canonicalAccountId(account.id),
      beforeInput,
      onLaunched: () => {
        launched = true;
      },
      onCreated: () => {
        killTarget = session;
      },
      onHookSilent: () => {
        hookSilent = true;
      },
    });
    if (hookSilent && !parked)
      await recordNewestConversation(cardId, sessionId);
    await store.resumeSession(
      cardId,
      { session, preserveStatus: parked },
      sessionId,
    );
    await ensureTerminal(cardId, sessionId, session);
  } catch (err) {
    if (parked && !recovering) throw err;
    if (
      parked &&
      launched &&
      killTarget &&
      sessionId &&
      err instanceof StartStepError &&
      err.variant === "repl-timeout" &&
      !RESUME_MISSING.test(err.stderr)
    ) {
      await store.resumeSession(
        cardId,
        { session: killTarget, preserveStatus: true },
        sessionId,
      );
      await ensureTerminal(cardId, sessionId, killTarget);
      throw err;
    }
    if (killTarget != null) {
      await continueSession(killTarget);
      await killSession(`=${killTarget}`);
    }
    if (
      attempted !== undefined &&
      err instanceof StartStepError &&
      RESUME_MISSING.test(err.stderr)
    ) {
      await store.markClaudeSessionMissing(
        cardId,
        sessionId,
        attempted,
        parked ? "parked" : undefined,
      );
    }
    if (parked) {
      if (sessionId) await store.markSessionLost(cardId, sessionId);
      throw err;
    }
    const step = err instanceof StartStepError ? err.step : "unknown step";
    await store.recordResumeFailure(
      cardId,
      sessionId,
      err instanceof ConflictError && err.code === RENEWAL_STUCK_CODE
        ? RENEWAL_STUCK_MESSAGE
        : err instanceof StartStepError &&
            (err.step === ACCOUNT_STEP || err.step === MEMORY_STEP)
          ? err.stderr
          : undefined,
    );
    if (sessionId) await forgetEndedProcess(cardId, sessionId);
    console.error(`[resume] failed for card ${cardId} (${step})`);
  } finally {
    releaseLogin?.();
    store.endStart(cardId);
    const after = store.getCard(cardId);
    if (!parked && after?.resumeError)
      await settleCard(cardId, after.resumeError);
    else if (origin === "manual" && settleReason)
      await settleCard(cardId, settleReason, "user");
    if (!parked && after?.statusReason === "Resumed, reattached") {
      setTimeout(
        () => void store.setStatusReason(cardId, null, "Resumed, reattached"),
        REATTACH_STATUS_CLEAR_MS,
      ).unref();
    }
  }
}

export type RunClaudeOutcome =
  | guard.LaunchRefusal
  | "launched"
  | "resume-failed"
  | "resume-not-ready"
  | "busy"
  | "no-session"
  | "legacy"
  | "account"
  | "workspace-missing";

/** Return to the parked path outside the card lock if the session changed while waiting. */
export async function runInShell(
  card: Card,
  wait: boolean,
): Promise<RunClaudeOutcome | "parked"> {
  const name = card.tmuxSession;
  if (!name) return "no-session";
  return withCardLock(card.id, () =>
    relaunch(card, name, wait).catch((error: unknown) => {
      pendingLaunches.delete(name);
      throw error;
    }),
  );
}

async function relaunch(
  card: Card,
  tmuxSession: string,
  wait: boolean,
): Promise<RunClaudeOutcome | "parked"> {
  const sessionId = card.activeSessionId;
  if (!sessionId) return "no-session";
  if (!(await hasSession(`=${tmuxSession}`))) return "no-session";
  if (!(await sessionEnvHas(`=${tmuxSession}`, SHELL_SESSION_ENV)))
    return "legacy";
  const target = `=${tmuxSession}:`;
  const pending = pendingLaunches.has(tmuxSession);
  const refusal = guard.launchDecision(
    pending,
    pending ? null : await paneCommands(target),
    pending || (await paneAtPrompt(target)),
  );
  if (refusal) return refusal;

  if (card.activeSessionId !== sessionId) return "busy";
  const recorded = store
    .getCard(card.id)
    ?.sessions?.find((s) => s.id === sessionId);
  if (!wait && recorded?.state === "released") return "parked";
  const previous = canonicalAccountId(recorded?.claudeAccountId);
  const attempted = wait
    ? recorded && agentSessionId(recorded)
    : agentSessionId(card);
  if (wait && (!attempted || recorded?.state !== "released"))
    return "resume-failed";
  const root = recorded ? rootOf(card, recorded) : "";
  if (recorded && root !== "" && !(await isFolder(root))) {
    if (wait) return "workspace-missing";
    await markNeedsInput(
      card,
      recorded,
      "resume_failed",
      `resume: Resume failed: workspace-missing: ${root}`,
    );
    return "workspace-missing";
  }
  const account = await resolveLaunchAccount(
    recorded
      ? await applyPendingAtLaunch(card.id, recorded.id)
      : DEFAULT_CLAUDE_ACCOUNT_ID,
  ).catch(() => null);
  if (account == null) return "account";
  await pointShellAt(tmuxSession, account, recorded?.workspacePath);

  await syncWorkspace(
    card,
    sessionId,
    recorded?.workspacePath ?? card.workspacePath,
  );
  const providerId = recorded
    ? sessionProvider(recorded)
    : NO_SESSION_PROVIDER_ID;
  const { argv } = await buildLaunch(
    account,
    getProvider(providerId).resume(attempted || undefined),
    existingHooks(card),
    card,
    undefined,
    terminalLaunchModel(sessionOf(card.id, sessionId)),
    providerId,
  );
  const release = holdClaudeLogin(account.id);
  try {
    await waitForRenewal(account.id);
    if (guard.agentPresent(await paneCommands(target))) return "agent-present";
    await typeLaunchLine(tmuxSession, argv, () => {
      if (wait) return assertParkedLaunch(card.id, sessionId, attempted);
      const current = store.getCard(card.id);
      if (
        current?.activeSessionId !== sessionId ||
        activeSessionParked(current)
      )
        throw new Error("Session changed before launch");
    });
    pendingLaunches.add(tmuxSession);
    await recordLaunchModel(card.id, sessionId, argv);
  } finally {
    release();
  }
  forgetTurnState(card.id, sessionId);
  await store.clearTurnStarted(card.id, sessionId);
  const ready = awaitReplReady(
    tmuxSession,
    wait && previous !== canonicalAccountId(account.id),
  )
    .then(() => {
      markRelaunched(card.id, sessionId);
      return "launched" as const;
    })
    .catch(async (err: unknown) => {
      if (
        attempted &&
        err instanceof StartStepError &&
        RESUME_MISSING.test(err.stderr)
      ) {
        await store.markClaudeSessionMissing(
          card.id,
          sessionId,
          attempted,
          wait ? "parked" : undefined,
        );
        if (!wait)
          console.warn(
            `[run-claude] recorded conversation missing for card ${card.id}`,
          );
        return "resume-failed" as const;
      }
      console.warn(
        `[run-claude] claude did not reach READY for card ${card.id}`,
      );
      return "resume-not-ready" as const;
    })
    .finally(() => pendingLaunches.delete(tmuxSession));
  if (wait) return ready;
  void ready;
  return "launched";
}

export const resumeTools = {
  runClaude: (id: string, options: { wait: true }) => {
    const card = store.getCard(id);
    return card?.activeSessionId
      ? runInShell(card, options.wait)
      : Promise.resolve("no-session" as const);
  },
  resumeSession,
  memoryCheck,
  capturePane,
  paneAtPrompt,
};
function refuse(reason: ParkRefusal, label?: string): never {
  throw new ConflictError("resume-refused", {
    reason,
    text: guard.isRefusal(reason)
      ? guard.launchRefusalText(reason, label)
      : PARK_REFUSALS[reason],
  });
}

/** A timeout does not tell us whether the agent exited or is still running. */
async function reconcilePane(cardId: string, sessionId: string) {
  const current = () =>
    store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId);
  const name = current()?.tmuxSession;
  if (!name) return;
  const target = `=${name}:`;
  const prompt = await resumeTools.paneAtPrompt(target).catch(() => null);
  if (prompt === null) return;
  const pane = prompt
    ? ""
    : await resumeTools.capturePane(target).catch(() => null);
  if (pane === null || current()?.tmuxSession !== name) return;
  const activity = readParkActivity(pane);
  await store.setSessionStateIfSession(
    cardId,
    sessionId,
    prompt
      ? "released"
      : activity.busy || activity.tool || activity.background
        ? "working"
        : "idle",
  );
}

async function resume(cardId: string, message: boolean): Promise<void> {
  const card = actionableCard(cardId);
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  if (!session || !isParked(session)) refuse("not-parked");
  if (store.isCleaningUp(cardId)) refuse("resume-failed");
  if (!agentSessionId(session)) refuse("no-conversation");
  if (session.runtime === "stream") refuse("not-terminal");
  if (card.paused) refuse("paused");
  if (store.isStarting(cardId)) refuse("starting");
  if (
    message &&
    !resumeTools.memoryCheck(card.boardKey ?? DEFAULT_BOARD_KEY).ok
  )
    refuse("memory-pressure");
  const previous = card.statusReason ?? null;
  await store.setStatusReason(cardId, RESUMING_TEXT, previous);
  try {
    if (store.getCard(cardId)?.activeSessionId !== session.id) refuse("busy");
    if (store.isCleaningUp(cardId)) refuse("resume-failed");
    const outcome = await resumeTools.runClaude(cardId, { wait: true });
    if (outcome === "no-session") {
      if (store.getCard(cardId)?.activeSessionId !== session.id) refuse("busy");
      if (store.isCleaningUp(cardId)) refuse("resume-failed");
      await resumeTools.resumeSession(cardId, "parked");
    } else if (outcome !== "launched") {
      if (outcome === "resume-not-ready")
        await reconcilePane(cardId, session.id);
      refuse(
        outcome === "parked" ||
          outcome === "account" ||
          outcome === "workspace-missing"
          ? "resume-failed"
          : outcome,
        session.agentLabel,
      );
    }
    const live = store.getCard(cardId);
    if (
      live?.activeSessionId !== session.id ||
      live.sessionLost ||
      !(await store.setSessionStateIfSession(cardId, session.id, "idle"))
    )
      refuse("resume-failed");
    record(card, session, { action: "resume_parked", result: "idle" });
  } catch (error) {
    if (error instanceof ConflictError) throw error;
    if (
      error instanceof StartStepError &&
      error.variant === "repl-timeout" &&
      !RESUME_MISSING.test(error.stderr)
    ) {
      await reconcilePane(cardId, session.id);
      refuse("resume-not-ready");
    }
    refuse("resume-failed");
  } finally {
    await store.setStatusReason(
      cardId,
      previous === RESUMING_TEXT ? null : previous,
      RESUMING_TEXT,
    );
  }
}

/** A send and an explicit resume must observe the same readiness result. */
export function resumeParkedSession(
  id: string,
  origin: "manual" | "message" = "manual",
): Promise<void> {
  const cardId = store.getCard(id)?.id ?? id;
  return withResume(cardId, () => resume(cardId, origin === "message"));
}
