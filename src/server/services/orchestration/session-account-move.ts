import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type Session,
} from "../../../shared/types.js";
import { questionOpen } from "../../modules/questions/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { preSeedTrust } from "../../shared/claude/index.js";
import { sleep } from "../../shared/exec/index.js";
import {
  capturePane,
  hasSession,
  paneAtPrompt,
  sendKeys,
  sendLiteral,
  sessionEnvHas,
  setSessionEnv,
} from "../../shared/tmux/index.js";
import { accountEnvLine } from "../domain/claude-launch.js";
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
  canonicalAccountId,
  resolveLaunchAccount,
} from "./claude-accounts.js";
import { withCardLock } from "./card-lock.js";
import { dropUnofferedModel } from "./session-model.js";
import { forgetTurnState, paneTurnState, turnStateOf } from "./session-turn.js";
import {
  awaitReplReady,
  awaitShellPrompt,
  buildLaunch,
  existingHooks,
  READY,
  RESUME_MISSING,
  SHELL_SESSION_ENV,
  StartStepError,
  typeAccountEnvLine,
  recordLaunchModel,
  typeLaunchLine,
} from "./steps.js";

export type MoveCause =
  | "switch"
  | "turn end"
  | "session action"
  | "automatic move"
  | "usage limit";

export type SessionMoveOutcome =
  | "moved"
  | "busy"
  | "same"
  | "no-session"
  | "legacy"
  | "account"
  | "limit-unknown";

export interface MoveSeen {
  leftLimit?: boolean;
  ready?: boolean;
}

const EXIT_TIMEOUT_MS = 15_000;
const BACKGROUND_EXIT_MENU = /Background work is running/;
const LIMIT_CLEAR_MS = 10_000;
const LIMIT_POLL_MS = 200;
const FOOTER_LINES = 5;
const LIMIT_TAIL_LINES = 15;

/**
 * Poll a pane until `done` holds for a capture; `null` when the wait runs out or a capture fails.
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

/**
 * Return the last non-blank lines of a pane, where Claude draws its input footer.
 *
 * @remarks Text higher up can be stale scrollback, so readiness is read from the footer only.
 */
export function footer(pane: string, lines = FOOTER_LINES): string {
  return pane
    .split("\n")
    .filter((line) => line.trim() !== "")
    .slice(-lines)
    .join("\n");
}

/** Log the last lines of a fresh pane capture and return `limit-unknown`. */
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
 * Put a session on `toId`: drop a model the account lacks, store the account, and record one
 * `account_moved` event.
 *
 * @remarks The store updates the session in place, so the old account is read first. A restart of
 * a stale session on its own account is no change, so it records no event. `free` is checked
 * again after each await and right before the write; a false answer writes nothing and returns
 * false.
 */
export async function setMovedAccount(
  cardId: string,
  session: Session,
  toId: string,
  cause: MoveCause,
  free: () => boolean = () => true,
): Promise<boolean> {
  const fromId = session.claudeAccountId;
  const changed = canonicalAccountId(fromId) !== canonicalAccountId(toId);
  const to = await accountLabel(toId);
  const from = await accountLabel(fromId ?? DEFAULT_CLAUDE_ACCOUNT_ID);
  if (!free()) return false;
  if (changed) await dropUnofferedModel(cardId, session.id, toId, to);
  if (!free()) return false;
  await store.setSessionAccount(cardId, session.id, toId);
  if (!changed) return true;
  await store.recordAccountEvent(
    "account_moved",
    `${from} to ${to}, ${cause}`,
    cardId,
  );
  return true;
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
): Promise<boolean> {
  const keys = planLimitKeys(surface);
  if (keys === null) return false;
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
  if (onChoice === null) return false;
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
): Promise<string | null> {
  let shown = pane;
  let surface = parseLimitSurface(shown);
  for (let round = 0; surface !== null; round++) {
    if (round > 0 && surface.kind !== "a") return null;
    if (!(await answerLimit(paneTarget, surface))) return null;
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

/**
 * Read a session from the board, or `undefined` when its card or the session is gone.
 */
export function sessionOf(
  cardId: string,
  sessionId: string,
): Session | undefined {
  return store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId);
}

/**
 * Type `Continue.` into a session's Claude input and submit it; false when nothing was typed.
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
    pane === null ||
    !READY.test(footer(pane)) ||
    paneTurnState(pane) === "busy" ||
    questionOpen(sessionId) ||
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
 * already continued; a credits option is never selected.
 */
export async function continueAtLimit(
  cardId: string,
  sessionId: string,
): Promise<"continued" | "none" | "limit-unknown" | "no-session" | "busy"> {
  const tmuxSession = sessionOf(cardId, sessionId)?.tmuxSession;
  if (tmuxSession === undefined) return "no-session";
  return withCardLock(cardId, async () => {
    const paneTarget = `=${tmuxSession}:`;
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

/**
 * Move one live session of a card to another Claude account and resume the same conversation.
 *
 * @remarks Claude stops only when idle with its input footer showing, and a limit surface is first
 * left with keys that never select a paid option. Every refusal returns before the first change,
 * except the limit keys and a `/exit` that does not reach the shell within 15 s; the exit menu for
 * running background work then gets Escape (stay), so no work is stopped. `seen` reports
 * `leftLimit` and `ready: false` to the caller.
 * @see docs/ARCHITECTURE.md#claude-accounts
 */
export async function moveSessionAccount(
  cardId: string,
  accountId: string,
  sessionId?: string,
  cause: MoveCause = "session action",
  seen: MoveSeen = {},
): Promise<SessionMoveOutcome> {
  const card = store.getCard(cardId);
  const targetId = sessionId ?? card?.activeSessionId;
  const session = card?.sessions?.find((s) => s.id === targetId);
  const tmuxSession = session?.tmuxSession;
  if (!card || !session || !tmuxSession) return "no-session";
  return withCardLock(cardId, async () => {
    const sessionTarget = `=${tmuxSession}`;
    const paneTarget = `=${tmuxSession}:`;
    if (!(await hasSession(sessionTarget))) return "no-session";
    if (!(await sessionEnvHas(sessionTarget, SHELL_SESSION_ENV)))
      return "legacy";
    if (
      canonicalAccountId(session.claudeAccountId) ===
        canonicalAccountId(accountId) &&
      session.claudeAccountStale !== true
    ) {
      return "same";
    }
    const account = await resolveLaunchAccount(accountId).catch(() => null);
    if (account == null) return "account";
    const envLine = accountEnvLine(account.configDir);

    if (!(await paneAtPrompt(paneTarget))) {
      let pane = await capturePane(paneTarget);
      let turn = turnStateOf(card.id, session.id, pane);
      if (turn === "limit") {
        const cleared = await clearLimitSurface(paneTarget, pane);
        if (cleared === null) return warnLimitUnknown(card.id, paneTarget);
        seen.leftLimit = true;
        pane = cleared;
        turn = paneTurnState(cleared);
      }
      if (turn !== "idle" || !READY.test(footer(pane))) return "busy";
      await sendLiteral(paneTarget, "/exit");
      await sendKeys(paneTarget, ["Enter"]);
      try {
        await awaitShellPrompt(tmuxSession, EXIT_TIMEOUT_MS);
      } catch {
        const left = await capturePane(paneTarget).catch(() => "");
        if (BACKGROUND_EXIT_MENU.test(left)) {
          await sendKeys(paneTarget, ["Escape"]);
        }
        return "busy";
      }
    }

    await setSessionEnv(sessionTarget, "CLAUDE_CONFIG_DIR", account.configDir);
    await typeAccountEnvLine(tmuxSession, envLine);
    if (session.workspacePath && account.external !== true) {
      await preSeedTrust(session.workspacePath, account.configDir);
    }
    await setMovedAccount(card.id, session, account.id, cause);

    const attempted = session.claudeSessionId;
    const { argv } = await buildLaunch(
      account,
      attempted ? ["--resume", attempted] : [],
      existingHooks({ ...card, hookToken: session.hookToken }),
      card,
      undefined,
      sessionOf(card.id, session.id)?.modelChoice,
    );
    await typeLaunchLine(tmuxSession, argv);
    await recordLaunchModel(card.id, session.id, argv);
    const live = sessionOf(card.id, session.id);
    if (live?.state === "released") {
      await store.setSessionStateIfSession(card.id, live.id, "working");
    }
    forgetTurnState(card.id, session.id);
    try {
      await awaitReplReady(tmuxSession);
    } catch (err) {
      seen.ready = false;
      if (
        attempted !== undefined &&
        err instanceof StartStepError &&
        RESUME_MISSING.test(err.stderr)
      ) {
        await store.markClaudeSessionMissing(card.id, session.id, attempted);
      } else {
        console.warn(
          `[account-move] claude did not reach READY for card ${card.id}`,
        );
      }
    }
    return "moved";
  });
}
