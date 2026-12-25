import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../../shared/account-chain.js";
import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { backgroundTurn } from "../../modules/updates/index.js";
import { isParked } from "../../../shared/session-park.js";
import type { Card, Session } from "../../../shared/types.js";
import { accountChangeRetried } from "../../modules/card-status/index.js";
import { questionOpen, permissionHeld } from "../../modules/questions/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { preSeedTrust } from "../../shared/claude/index.js";
import { ConflictError } from "../../shared/errors/index.js";
import { sleep } from "../../shared/exec/index.js";
import {
  capturePane,
  hasSession,
  paneAtPrompt,
  sendKeys,
  sendLiteral,
  sessionEnvHas,
  sessionEnvMatches,
  setSessionEnv,
} from "../../shared/tmux/index.js";
import { accountEnvLine } from "../domain/claude-launch.js";
import {
  backgroundExitMenu,
  permissionDialog,
} from "../../modules/providers/index.js";
import {
  getProvider,
  launchModelOf,
  footer,
  hasPermissionChoice,
  readComposerText,
} from "../../modules/providers/index.js";
import {
  CONTINUE_PROMPT,
  CREDITS_OPTION,
  limitChoice,
  parseLimitSurface,
  planLimitKeys,
  type LimitSurface,
} from "../domain/limit-surface.js";
import {
  accountLabel,
  waitForRenewal,
  holdClaudeLogin,
  canonicalAccountId,
  type LaunchAccount,
} from "./claude-accounts.js";
import { withCardLock } from "./card-lock.js";
import {
  INCOMPLETE_MOVE_PREFIX,
  isAccountChangeFailure,
  markNeedsInput,
  MOVE_FAILURE_PREFIX,
  RESTART_FAILURE_PREFIX,
  sessionOf,
  terminalMoveActive,
  TERMINAL_MOVE_PREFIX,
} from "./supervisor-record.js";
import {
  assertClaudeAccount,
  movableAccount,
  setMovedAccount,
  modelUnavailable,
  type MoveCause,
} from "./session-model.js";
import {
  forgetTurnState,
  markRelaunched,
  paneTurnState,
  turnStateOf,
} from "./session-turn.js";
import {
  awaitReplReady,
  awaitShellPrompt,
  buildLaunch,
  syncWorkspace,
  existingHooks,
  READY,
  SHELL_SESSION_ENV,
  typeAccountEnvLine,
  recordLaunchModel,
  typeLaunchLine,
} from "./steps.js";

export { sessionOf, terminalMoveActive };

export type SessionMoveOutcome =
  | "pinned"
  | "waiting"
  | "moved"
  | "busy"
  | "same"
  | "no-session"
  | "legacy"
  | "account"
  | "limit-unknown"
  | "draft"
  | "not-started";

export interface MoveSeen {
  waitingForLimitResult?: boolean;
  leftLimit?: boolean;
  ready?: boolean;
  backgroundMenu?: boolean;
  permission?: boolean;
  terminalEnded?: boolean;
}

const EXIT_COMMAND = "/exit";
const EXIT_SETTLE_MS = 1_500;
const EXIT_TIMEOUT_MS = 15_000;
const EXIT_ACCEPTED_MS = 60_000;
const EXIT_POLL_MS = 200;
const LIMIT_CLEAR_MS = 10_000;
const LIMIT_POLL_MS = 200;
const COPY_CONVERSATION = false;
const RECOVERY_SHELL_MS = 2_000;
const RECOVERY_READY_MS = 4_000;
const MAX_ESCAPES = 3;
const LIMIT_TAIL_LINES = 15;

/**
 * Poll a pane until `done` holds for a capture. `null` when the wait runs out or a capture fails.
 *
 * @remarks The 10 s bound is overridden by `DISPATCH_LIMIT_CLEAR_MS` so tests need not wait it out.
 */
async function awaitPane(
  paneTarget: string,
  done: (pane: string) => boolean,
): Promise<string | null> {
  const deadline =
    Date.now() +
    (Number(process.env.DISPATCH_LIMIT_CLEAR_MS) || LIMIT_CLEAR_MS);
  for (;;) {
    const pane = await capturePane(paneTarget).catch(() => null);
    if (pane === null) return null;
    if (done(pane)) return pane;
    if (Date.now() >= deadline) return null;
    await sleep(LIMIT_POLL_MS);
  }
}

export { footer };

async function warnLimitUnknown(
  cardId: string,
  paneTarget: string,
): Promise<"limit-unknown"> {
  const pane = await capturePane(paneTarget).catch(() => "");
  console.warn(
    `[account-move] limit-unknown for card ${cardId}, pane tail:\n${footer(pane, LIMIT_TAIL_LINES)}`,
  );
  return "limit-unknown";
}

/**
 * Point a live shell at an account. Set the session variable, type it into the shell, and seed the workspace trust.
 *
 * @remarks The shell holds the `CLAUDE_CONFIG_DIR` of its creation, so a relaunch in it stays on
 * the old account without this. The caller decides that the pane is at its prompt.
 */
export async function pointShellAt(
  tmuxSession: string,
  account: LaunchAccount,
  workspacePath: string | undefined,
  beforeInput?: () => void,
): Promise<void> {
  await setSessionEnv(
    `=${tmuxSession}`,
    "CLAUDE_CONFIG_DIR",
    account.configDir,
  );
  beforeInput?.();
  await typeAccountEnvLine(
    tmuxSession,
    accountEnvLine(account.configDir),
    beforeInput,
  );
  if (workspacePath && account.external !== true) {
    await preSeedTrust(workspacePath, account.configDir);
  }
}

/**
 * Send the keys that answer one limit surface, or return false when none is safe.
 *
 * @remarks Enter goes only after a fresh capture shows the pointer on the stop or wait row, so a
 * dropped arrow key can never select the row under the old cursor.
 */
async function answerLimit(
  paneTarget: string,
  surface: LimitSurface,
  pinned: () => boolean,
): Promise<boolean> {
  const keys = planLimitKeys(surface);
  if (keys === null || pinned()) return false;
  if (surface.kind === "a") {
    await sendKeys(paneTarget, keys);
    return true;
  }
  const chosen = surface.options[limitChoice(surface.options) ?? -1];
  if (chosen === undefined || CREDITS_OPTION.test(chosen)) return false;
  const arrows = keys.slice(0, -1);
  if (arrows.length > 0) await sendKeys(paneTarget, arrows);
  const onChoice = await awaitPane(paneTarget, (pane) => {
    const now = parseLimitSurface(pane);
    return now?.kind === "b" && now.options[now.cursor] === chosen;
  });
  if (onChoice === null || pinned()) return false;
  await sendKeys(paneTarget, ["Enter"]);
  return true;
}

/**
 * Leave the limit surface a pane shows, returning the pane once Claude waits for input or `null`.
 *
 * @remarks Only surface (a) after the menu, as the wait option leaves it, gets a second round.
 */
async function clearLimitSurface(
  paneTarget: string,
  pane: string,
  pinned = () => false,
): Promise<string | null> {
  let shown = pane;
  let surface = parseLimitSurface(shown);
  for (let round = 0; surface !== null; round++) {
    if (permissionDialog(shown)) return null;
    if (round > 0 && surface.kind !== "a") return null;
    if (!(await answerLimit(paneTarget, surface, pinned))) return null;
    const from = surface.kind;
    const next = await awaitPane(paneTarget, (p) => {
      const now = parseLimitSurface(p);
      return now === null ? READY.test(p) : now.kind !== from;
    });
    if (next === null) return null;
    shown = next;
    surface = parseLimitSurface(next);
  }
  return shown;
}

function permissionOpen(sessionId: string, pane: string): boolean {
  return (
    permissionHeld(sessionId) ||
    hasPermissionChoice(pane) ||
    permissionDialog(pane) === true
  );
}

/**
 * Type `Continue.` into a session's Claude input and submit it.
 *
 * @remarks A fresh capture must show the ready footer and no limit surface, so the prompt never
 * lands in a shell, a dialog or a menu.
 */
export async function sendContinuePrompt(
  cardId: string,
  sessionId: string,
): Promise<boolean> {
  const tmuxSession = sessionOf(cardId, sessionId)?.tmuxSession;
  if (tmuxSession === undefined) return false;
  const paneTarget = `=${tmuxSession}:`;
  const pane = await capturePane(paneTarget).catch(() => null);
  if (
    terminalMoveActive(sessionOf(cardId, sessionId)) ||
    pane === null ||
    !READY.test(footer(pane)) ||
    paneTurnState(pane) === "busy" ||
    questionOpen(sessionId) ||
    permissionOpen(sessionId, pane) ||
    parseLimitSurface(pane) !== null
  ) {
    return false;
  }
  await sendLiteral(paneTarget, CONTINUE_PROMPT);
  await sendKeys(paneTarget, ["Enter"]);
  return true;
}

/**
 * Leave the limit surface of a session on its own account, then send `Continue.`.
 *
 * @remarks No key goes out unless the pane shows a surface and is not busy, so `none` means the CLI
 * already continued. A credits option is never selected.
 */
export async function continueAtLimit(
  cardId: string,
  sessionId: string,
): Promise<"continued" | "none" | "limit-unknown" | "no-session" | "busy"> {
  const tmuxSession = sessionOf(cardId, sessionId)?.tmuxSession;
  if (tmuxSession === undefined) return "no-session";
  return withCardLock(cardId, async () => {
    const paneTarget = `=${tmuxSession}:`;
    if (terminalMoveActive(sessionOf(cardId, sessionId))) return "busy";
    if (await paneAtPrompt(paneTarget)) return "none";
    const pane = await capturePane(paneTarget).catch(() => null);
    if (pane === null || paneTurnState(pane) !== "limit") return "none";
    if ((await clearLimitSurface(paneTarget, pane)) === null) {
      return warnLimitUnknown(cardId, paneTarget);
    }
    return (await sendContinuePrompt(cardId, sessionId))
      ? "continued"
      : warnLimitUnknown(cardId, paneTarget);
  });
}

const composerOf = (pane: string): string => readComposerText(pane) ?? "";

/**
 * Type `/exit` into an idle Claude and wait until its shell owns the pane.
 *
 * @remarks Claude reads fast input as a paste and can drop an Enter that follows it at once, so
 * Enter waits for the text to settle and goes once more while the box still holds the command. Text
 * already in the box is the user's draft, so the typed command is erased and nothing is sent. Once
 * Claude took the command, its exit can need more than 15 s on a loaded machine.
 */
async function exitClaude(
  tmuxSession: string,
  seen: MoveSeen,
  pinned = () => false,
): Promise<"pinned" | "exited" | "draft" | "busy"> {
  const paneTarget = `=${tmuxSession}:`;
  const initial = await capturePane(paneTarget);
  if (pinned()) return "pinned";
  if (composerOf(initial) === EXIT_COMMAND) {
    await sendKeys(paneTarget, ["C-u"]);
  }
  if (pinned()) return "pinned";
  await sendLiteral(paneTarget, EXIT_COMMAND);
  const typed = await awaitPane(paneTarget, (pane) =>
    composerOf(pane).endsWith(EXIT_COMMAND),
  );
  if (typed === null) {
    const left = await capturePane(paneTarget).catch(() => "");
    if (composerOf(left).endsWith(EXIT_COMMAND)) {
      await sendKeys(
        paneTarget,
        Array.from(EXIT_COMMAND, () => "BSpace"),
      );
    }
    return "busy";
  }
  if (composerOf(typed) !== EXIT_COMMAND) {
    await sendKeys(
      paneTarget,
      Array.from(EXIT_COMMAND, () => "BSpace"),
    );
    return "draft";
  }
  await sleep(EXIT_SETTLE_MS);
  if (pinned()) {
    if (composerOf(await capturePane(paneTarget)) === EXIT_COMMAND)
      await sendKeys(paneTarget, ["C-u"]);
    return "pinned";
  }
  await sendKeys(paneTarget, ["Enter"]);
  const sentAt = Date.now();
  let deadline = sentAt + EXIT_TIMEOUT_MS;
  let resent = false;
  while (Date.now() < deadline) {
    if (await paneAtPrompt(paneTarget)) {
      const back = await awaitShellPrompt(tmuxSession, EXIT_TIMEOUT_MS).then(
        () => true,
        () => false,
      );
      return back ? "exited" : "busy";
    }
    const pane = await capturePane(paneTarget).catch(() => null);
    if (pane === null) return "busy";
    if (backgroundExitMenu(pane)) {
      await sendKeys(paneTarget, ["Escape"]);
      seen.backgroundMenu = true;
      return "busy";
    }
    if (composerOf(pane) !== EXIT_COMMAND) {
      deadline = sentAt + EXIT_ACCEPTED_MS;
    } else if (!resent && Date.now() - sentAt >= EXIT_SETTLE_MS) {
      if (pinned()) {
        await sendKeys(paneTarget, ["C-u"]);
        return "pinned";
      }
      await sendKeys(paneTarget, ["Enter"]);
      resent = true;
    }
    await sleep(EXIT_POLL_MS);
  }
  const left = await capturePane(paneTarget).catch(() => "");
  if (composerOf(left) === EXIT_COMMAND) await sendKeys(paneTarget, ["C-u"]);
  return "busy";
}

/** Each Escape can reveal another dialog. Only a verified shell can receive the old launch line. */
async function recoverShell(tmuxSession: string): Promise<void> {
  const target = `=${tmuxSession}:`;
  const deadline = Date.now() + RECOVERY_SHELL_MS;
  let previous: string | undefined;
  let escapes = 0;
  while (escapes < MAX_ESCAPES && Date.now() < deadline) {
    if (await paneAtPrompt(target)) break;
    const pane = await capturePane(target);
    if (READY.test(footer(pane))) break;
    if (pane !== previous) {
      if (await paneAtPrompt(target)) break;
      await sendKeys(target, ["Escape"]);
      previous = pane;
      escapes++;
    }
    await sleep(EXIT_POLL_MS);
  }
  await awaitShellPrompt(tmuxSession, RECOVERY_SHELL_MS);
}

/** Keep the old choice intact until the new account has actually started. */
async function launchOnAccount(
  card: Card,
  session: Session,
  tmuxSession: string,
  account: LaunchAccount,
  options: {
    copy?: boolean;
    inTerminal?: boolean;
    timeoutMs?: number;
    onShellChanged?: () => void | Promise<void>;
    beforeInput?: (step?: "environment") => void;
  } = {},
): Promise<{ argv: string[]; copied: boolean }> {
  const choice = session.modelChoice;
  const unavailable =
    canonicalAccountId(session.claudeAccountId) !==
      canonicalAccountId(account.id) &&
    modelUnavailable(account.id, choice?.model);
  await syncWorkspace(
    card,
    session.id,
    session.workspacePath ?? card.workspacePath,
  );
  const providerId = sessionProvider(session);
  const { argv } = await buildLaunch(
    account,
    getProvider(providerId).resume(agentSessionId(session) || undefined),
    existingHooks({ ...card, hookToken: session.hookToken }),
    card,
    undefined,
    unavailable ? { effort: choice?.effort } : choice,
    providerId,
  );
  if (options.inTerminal) {
    await store.setTerminalMove(card.id, session.id, {
      accountId: account.id,
      phase: "waiting",
      launchModel: launchModelOf(argv),
    });
  }
  options.beforeInput?.("environment");
  await pointShellAt(
    tmuxSession,
    account,
    session.workspacePath,
    options.beforeInput,
  );
  await options.onShellChanged?.();
  options.beforeInput?.();
  const release = holdClaudeLogin(account.id);
  try {
    await waitForRenewal(account.id);
    await typeLaunchLine(tmuxSession, argv, options.beforeInput);
    forgetTurnState(card.id, session.id);
    await store.clearTurnStarted(card.id, session.id);
    if (options.inTerminal) return { argv, copied: false };
    const { copied } = await awaitReplReady(
      tmuxSession,
      options.copy,
      options.timeoutMs,
    );
    markRelaunched(card.id, session.id);
    return { argv, copied };
  } finally {
    release();
  }
}

/** A refused resume must never turn into a fresh conversation or a second recovery attempt. */
async function startFailed(
  card: Card,
  session: Session,
  tmuxSession: string,
  to: LaunchAccount,
  cause: MoveCause,
  targetSet: boolean,
  pinned = false,
  reason?: string,
): Promise<"not-started" | "pinned"> {
  const toName = await accountLabel(to.id);
  const fromId = canonicalAccountId(session.claudeAccountId);
  const restart = fromId === canonicalAccountId(to.id);
  const message = `${restart ? RESTART_FAILURE_PREFIX : MOVE_FAILURE_PREFIX}${toName}.`;
  let text = `${message} ${reason ?? "Open the terminal to check the session."}`;
  let shell = false;
  let restored = false;
  try {
    await recoverShell(tmuxSession);
    shell = true;
    const from = restart ? null : await movableAccount(fromId, true);
    if (from && agentSessionId(session)) {
      const { argv } = await launchOnAccount(card, session, tmuxSession, from, {
        timeoutMs: RECOVERY_READY_MS,
      });
      restored = true;
      await recordLaunchModel(card.id, session.id, argv);
      if (pinned) return "pinned";
      text = `${message} ${reason ?? "The move needs your answer in the terminal."} Still on ${await accountLabel(from.id)}.`;
    } else if (from) {
      await pointShellAt(tmuxSession, from, session.workspacePath);
      restored = true;
      if (pinned) return "pinned";
      text = `${message} Still on ${await accountLabel(from.id)}. ${reason ?? "There is no conversation ID to resume. Start a new conversation in the terminal."}`;
    }
  } catch {
    console.warn(
      `[account-move] could not resume on the previous account for card ${card.id}`,
    );
  }
  const onTarget =
    !restart &&
    !restored &&
    targetSet &&
    (await sessionEnvMatches(
      `=${tmuxSession}`,
      "CLAUDE_CONFIG_DIR",
      to.configDir,
    ));
  if (onTarget) {
    await setMovedAccount(card.id, session, to.id, cause);
    text = `${INCOMPLETE_MOVE_PREFIX}${toName} did not finish. The terminal is on ${toName}. ${reason ?? "Open the terminal."}`;
  }
  if (!restart && agentSessionId(session)) {
    await store.setTerminalMove(card.id, session.id, {
      accountId: to.id,
      ...(!shell && onTarget && { previousAccountId: fromId }),
      phase: shell ? "available" : "recovering",
    });
  }
  await markNeedsInput(
    card,
    sessionOf(card.id, session.id) ?? session,
    "resume_failed",
    text,
  );
  return "not-started";
}

/**
 * Move one live session of a card to another Claude account and resume the same conversation.
 *
 * @remarks Claude stops only when idle with its input footer showing, and a limit surface is first
 * left with keys that never select a paid option. Every refusal returns before the first change,
 * except the limit keys and a `/exit` that does not reach the shell within 15 s; the exit menu for
 * running background work then gets Escape (stay), so no work is stopped. `seen` reports
 * `leftLimit` and `ready: false` to the caller. A user can pin a session while tmux responds,
 * even under the card lock, so automatic moves check the live pin before sending input.
 * @see docs/ARCHITECTURE.md#claude-accounts
 */
export async function moveSessionAccount(
  cardId: string,
  accountId: string,
  sessionId?: string,
  cause: MoveCause = "session action",
  seen: MoveSeen = {},
  copyConversation = COPY_CONVERSATION,
  inTerminal = false,
): Promise<SessionMoveOutcome> {
  const updateRestart = cause === "update restart";
  const hold = backgroundTurn();
  if (hold) await hold;
  const card = store.getCard(cardId);
  const targetId = sessionId ?? card?.activeSessionId;
  const session = card?.sessions?.find((s) => s.id === targetId);
  assertClaudeAccount(session);
  const tmuxSession = session?.tmuxSession;
  if (!card || !session || !tmuxSession) return "no-session";
  if (updateRestart && isParked(session)) return "no-session";
  return withCardLock(cardId, async () => {
    const pinned = () =>
      (updateRestart ||
        cause === "automatic move" ||
        cause === "usage limit") &&
      sessionOf(cardId, session.id)?.accountPinned === true;
    const sessionTarget = `=${tmuxSession}`;
    const paneTarget = `=${tmuxSession}:`;
    if (!(await hasSession(sessionTarget))) return "no-session";
    if (!(await sessionEnvHas(sessionTarget, SHELL_SESSION_ENV)))
      return "legacy";
    if (pinned()) return "pinned";
    if (terminalMoveActive(session)) return "waiting";
    if (
      inTerminal &&
      (!agentSessionId(session) ||
        session.terminalMove?.accountId !== accountId)
    )
      return "not-started";
    if (!inTerminal && session.terminalMove)
      await store.setTerminalMove(cardId, session.id, undefined);
    const restart =
      canonicalAccountId(session.claudeAccountId) ===
      canonicalAccountId(accountId);
    if (updateRestart && (!restart || !agentSessionId(session)))
      return "no-session";
    if (
      !updateRestart &&
      !inTerminal &&
      restart &&
      session.claudeAccountStale !== true
    )
      return "same";
    const account = await movableAccount(accountId, restart);
    if (account === null) return "account";

    const shell = await paneAtPrompt(paneTarget);
    if (pinned()) return "pinned";
    let pane = !shell || updateRestart ? await capturePane(paneTarget) : null;
    if (pinned()) return "pinned";
    if (pane !== null && permissionOpen(session.id, pane)) {
      seen.permission = true;
      return "busy";
    }
    if (!shell && pane !== null) {
      let turn = turnStateOf(card.id, session.id, pane);
      if (updateRestart && turn !== "idle") return "busy";
      if (turn === "limit" && inTerminal) return "busy";
      if (turn === "limit") {
        const cleared = await clearLimitSurface(paneTarget, pane, pinned);
        if (pinned()) return "pinned";
        if (cleared === null) {
          await markNeedsInput(
            card,
            session,
            "resume_failed",
            `${MOVE_FAILURE_PREFIX}${await accountLabel(account.id)}. The usage limit screen needs your answer in the terminal. Still on ${await accountLabel(canonicalAccountId(session.claudeAccountId))}.`,
          );
          return warnLimitUnknown(card.id, paneTarget);
        }
        seen.leftLimit = true;
        pane = cleared;
        turn = paneTurnState(cleared);
      }
      if (turn !== "idle" || !READY.test(footer(pane))) return "busy";
      const exited = await exitClaude(tmuxSession, seen, pinned).catch(
        async (err: unknown) => {
          if (await hasSession(sessionTarget)) throw err;
          return "no-session" as const;
        },
      );
      if (
        exited === "no-session" ||
        (exited === "busy" && !(await hasSession(sessionTarget)))
      ) {
        seen.terminalEnded = true;
        const label = await accountLabel(account.id);
        if (store.getCard(card.id)?.activeSessionId === session.id) {
          await store.setStatusReason(
            card.id,
            `The terminal ended before the move to ${label}. Resume the session to continue.`,
          );
        }
        return "no-session";
      }
      if (exited !== "exited") return exited;
    }

    const releaseTarget = holdClaudeLogin(account.id);
    try {
      const original = { ...session };
      let launch;
      let environmentChanged = false;
      let paneTouched = false;
      let targetSet = false;
      const pinError = new Error("The session is pinned.");
      try {
        launch = await launchOnAccount(card, original, tmuxSession, account, {
          onShellChanged: () => {
            targetSet = true;
          },
          beforeInput: (step) => {
            if (pinned()) throw pinError;
            if (step === "environment") environmentChanged = true;
            else paneTouched = true;
          },
          copy: copyConversation,
          inTerminal,
        });
      } catch (err) {
        if (err === pinError && shell && !paneTouched) {
          if (environmentChanged) {
            const from = await movableAccount(
              canonicalAccountId(original.claudeAccountId),
              true,
            );
            if (from)
              await setSessionEnv(
                sessionTarget,
                "CLAUDE_CONFIG_DIR",
                from.configDir,
              );
          }
          return "pinned";
        }
        if (inTerminal) {
          await store.setTerminalMove(
            card.id,
            session.id,
            original.terminalMove,
          );
          if (await paneAtPrompt(paneTarget)) {
            const from = await movableAccount(
              canonicalAccountId(original.claudeAccountId),
              true,
            );
            if (from)
              await pointShellAt(tmuxSession, from, original.workspacePath);
          }
          throw err;
        }
        seen.ready = false;
        return await startFailed(
          card,
          original,
          tmuxSession,
          account,
          cause,
          targetSet,
          err === pinError,
          err instanceof ConflictError && err.code === RENEWAL_STUCK_CODE
            ? RENEWAL_STUCK_MESSAGE
            : undefined,
        );
      }
      if (inTerminal) {
        await markNeedsInput(
          card,
          session,
          "resume_failed",
          `${TERMINAL_MOVE_PREFIX}${await accountLabel(account.id)}.`,
        );
        return "waiting";
      }
      const written = await setMovedAccount(
        card.id,
        original,
        account.id,
        cause,
        () => !pinned(),
        launch.copied,
      );
      if (!written) {
        await exitClaude(tmuxSession, {}).catch(() => "busy");
        return await startFailed(
          card,
          original,
          tmuxSession,
          account,
          cause,
          true,
          true,
        );
      }
      await recordLaunchModel(card.id, session.id, launch.argv);
      await clearMoveFailure(card, session);
      return "moved";
    } finally {
      releaseTarget();
    }
  });
}

async function clearMoveFailure(card: Card, session: Session): Promise<void> {
  const current = store.getCard(card.id);
  const live = current?.sessions?.find((s) => s.id === session.id);
  const failureReason = current?.statusReason;
  const retry =
    live?.stateReason === "resume_failed" &&
    isAccountChangeFailure(failureReason);
  if (live && (live.state === "released" || retry)) {
    await store.setSessionStateIfSession(card.id, live.id, "idle");
  }
  if (retry && failureReason !== undefined) {
    await accountChangeRetried(
      { cardId: card.id, sessionId: session.id },
      failureReason,
    );
  }
}

/** Recheck under the lock because both pane samples and the pending sweep can see the same answer. */
export async function reconcileTerminalMove(
  cardId: string,
  sessionId: string,
): Promise<void> {
  await withCardLock(cardId, async () => {
    const card = store.getCard(cardId);
    const session = sessionOf(cardId, sessionId);
    const move = session?.terminalMove;
    const name = session?.tmuxSession;
    if (!card || !session || !name || !move || move.phase === "available")
      return;
    const target = `=${name}:`;
    if (!(await hasSession(`=${name}`))) return;
    const shell = await paneAtPrompt(target);
    if (!shell) {
      const pane = await capturePane(target);
      if (
        !READY.test(footer(pane)) ||
        permissionOpen(sessionId, pane) ||
        (await paneAtPrompt(target))
      )
        return;
      if (move.phase === "waiting") {
        await setMovedAccount(
          cardId,
          session,
          move.accountId,
          "session action",
        );
        await recordLaunchModel(cardId, sessionId, move.launchModel ?? {});
        markRelaunched(cardId, sessionId);
        await clearMoveFailure(card, session);
        return;
      }
      if (move.resumeAttempted) {
        markRelaunched(cardId, sessionId);
      } else {
        if (paneTurnState(pane) !== "idle" || composerOf(pane) !== "") return;
        if ((await exitClaude(name, {})) !== "exited") return;
      }
    } else {
      if (move.resumeAttempted) return;
      await awaitShellPrompt(name, RECOVERY_SHELL_MS);
    }
    const from = await movableAccount(
      move.previousAccountId ?? canonicalAccountId(session.claudeAccountId),
      true,
    );
    if (!from) return;
    const text = `${MOVE_FAILURE_PREFIX}${await accountLabel(move.accountId)}.`;
    if (move.phase === "recovering" && !move.resumeAttempted) {
      await store.setTerminalMove(cardId, sessionId, {
        ...move,
        resumeAttempted: true,
      });
      const launch = await launchOnAccount(card, session, name, from, {
        onShellChanged: async () => {
          if (!move.previousAccountId) return;
          await setMovedAccount(cardId, session, from.id, "session action");
          await store.setTerminalMove(cardId, sessionId, {
            ...move,
            resumeAttempted: true,
          });
        },
      }).catch(() => null);
      if (!launch) {
        await markNeedsInput(
          card,
          session,
          "resume_failed",
          `${text} Could not resume on ${await accountLabel(from.id)}. Open the terminal to check the session.`,
        );
        return;
      }
      await recordLaunchModel(cardId, sessionId, launch.argv);
    } else if (move.phase === "waiting") {
      await pointShellAt(name, from, session.workspacePath);
    }
    await store.setTerminalMove(cardId, sessionId, {
      accountId: move.accountId,
      phase: "available",
    });
    await markNeedsInput(
      card,
      session,
      "resume_failed",
      `${text} Still on ${await accountLabel(from.id)}.`,
    );
  });
}
