import { sessionProvider } from "../../../shared/active-session.js";
import type {
  AccountApplyResult,
  ApplyChoice,
  Card,
  Session,
  SessionRef,
} from "../../../shared/types.js";
import { chosenAccountRefusal } from "../../modules/accounts/index.js";
import { settleCard } from "../../modules/card-status/index.js";
import { ConflictError } from "../../shared/errors/index.js";
import { hasSession, sessionEnvHas } from "../../shared/tmux/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { canonicalAccountId } from "./claude-accounts.js";
import {
  chatTurnState,
  planApply,
  switchesWithCard,
  type PlanSession,
} from "./session-account-plan.js";
import {
  moveSessionAccount,
  reconcileTerminalMove,
  terminalMoveActive,
  sendContinuePrompt,
  sessionOf,
  type MoveSeen,
  type SessionMoveOutcome,
} from "./session-account-move.js";
import {
  assertClaudeAccount,
  movableAccount,
  setMovedAccount,
  type MoveCause,
} from "./session-model.js";
import {
  setCardTurnEnd,
  streamAccountId,
  streamWorkedAfterRejection,
} from "./stream-session.js";
import { liveTurnState } from "./session-turn.js";
import { SHELL_SESSION_ENV } from "./steps.js";
import { ALL_BOARDS } from "../../../shared/board-key.js";
import { CONTINUE_PROMPT } from "../domain/limit-surface.js";
import { cardLocked, cardLockFree, withCardLock } from "./card-lock.js";
import { streamTools } from "./cleanup.js";
import { sweepQueuedChatMoves } from "./move-to-chat.js";

const BACKGROUND_WAIT =
  "A background task is still running. The account change will wait.";
const PERMISSION_WAIT =
  "Answer the permission dialog in the Terminal tab to continue the account change.";

async function explainWait(
  cardId: string,
  sessionId: string,
  seen: MoveSeen,
): Promise<void> {
  const card = store.getCard(cardId);
  if (card?.activeSessionId !== sessionId) return;
  const reason = seen.backgroundMenu
    ? BACKGROUND_WAIT
    : seen.permission
      ? PERMISSION_WAIT
      : null;
  if (reason === card.statusReason) return;
  if (
    reason ||
    card.statusReason === BACKGROUND_WAIT ||
    card.statusReason === PERMISSION_WAIT
  ) {
    await store.setStatusReason(cardId, reason);
  }
}

const PENDING_SWEEP_MS = 30_000;

const settles = (outcome: SessionMoveOutcome): boolean =>
  outcome !== "busy" && outcome !== "limit-unknown" && outcome !== "draft";

const automaticQueued = new Map<string, SessionRef & { fromId: string }>();

const waitsForTurnEnd = new Set<string>();

const refKey = (cardId: string, sessionId: string): string =>
  `${cardId}:${sessionId}`;

async function planSessions(): Promise<PlanSession[]> {
  const chats = chatStreamSessions()
    .filter(({ card, session }) =>
      switchesWithCard(card, streamAccountId(session.id) !== undefined),
    )
    .map(({ card, session }) => ({
      cardId: card.id,
      sessionId: session.id,
      accountId: canonicalAccountId(session.claudeAccountId),
      lost: false,
      legacy: false,
      turn: streamTools.limitTurn(session.id)
        ? ("limit" as const)
        : chatTurnState(session.state, streamTools.busy(session.id)),
    }));
  const terminals = await Promise.all(
    store
      .sessionsWithTmux(ALL_BOARDS)
      .filter(({ session }) => session.state !== "released")
      .map(async ({ card, session }) => {
        const target = `=${session.tmuxSession}`;
        const alive = await hasSession(target);
        if (!switchesWithCard(card, alive)) return null;
        return {
          cardId: card.id,
          sessionId: session.id,
          accountId: canonicalAccountId(session.claudeAccountId),
          lost: !alive,
          legacy: alive && !(await sessionEnvHas(target, SHELL_SESSION_ENV)),
          turn: alive
            ? await liveTurnState(card.id, session.id, session.tmuxSession)
            : "unknown",
        } satisfies PlanSession;
      }),
  );
  return [...terminals.filter((t) => t !== null), ...chats];
}

function onAccount(session: Session | undefined, accountId: string): boolean {
  return (
    canonicalAccountId(session?.claudeAccountId) ===
    canonicalAccountId(accountId)
  );
}

function isChatStream(session: Session | undefined): boolean {
  return session?.runtime === "stream" && session.tmuxSession == null;
}

/** Move a stream session to another account. See docs/adr/chat-account-switch.md. */
async function moveStreamSession(
  cardId: string,
  sessionId: string,
  accountId: string,
  cause: MoveCause,
  seen: MoveSeen,
): Promise<SessionMoveOutcome> {
  let shouldContinue = false;
  const outcome = await withCardLock(cardId, async () => {
    const session = sessionOf(cardId, sessionId);
    assertClaudeAccount(session);
    if (!session || !isChatStream(session)) return "no-session";
    const restart = onAccount(session, accountId);
    const same = restart && session.claudeAccountStale !== true;
    const key = refKey(cardId, sessionId);
    if (
      same &&
      (cause !== "automatic move" ||
        automaticQueued.get(key)?.fromId !== accountId)
    )
      return "same";
    const busy = () => {
      const limit = streamTools.limitTurn(sessionId);
      seen.waitingForLimitResult = limit === "waiting";
      return (
        limit === "waiting" ||
        (limit === undefined && streamTools.busy(sessionId))
      );
    };
    if (busy()) return "busy";
    const watch = streamTools.watchStop(sessionId);
    try {
      let limited = false;
      if (same) {
        automaticQueued.delete(key);
        limited = streamTools.limitTurn(sessionId) === "expired";
        if (!limited) {
          shouldContinue = session.state === "usage_limit_wait";
          return "same";
        }
      } else {
        const account = await movableAccount(accountId, restart);
        if (busy()) return "busy";
        if (account === null) return "account";
        let pinned = false;
        const free = () => {
          pinned =
            cause === "automatic move" &&
            sessionOf(cardId, sessionId)?.accountPinned === true;
          if (pinned || busy()) return false;
          limited =
            streamTools.limitTurn(sessionId) === "expired" ||
            sessionOf(cardId, sessionId)?.state === "usage_limit_wait";
          return true;
        };
        if (!(await setMovedAccount(cardId, session, account.id, cause, free)))
          return pinned ? "pinned" : "busy";
      }
      await streamTools.stop(sessionId);
      const interrupted = limited && watch.stopped();
      if (interrupted) {
        await store.setSessionStateIfSession(cardId, sessionId, "idle");
        await settleCard(cardId, "Turn interrupted", "user");
      }
      shouldContinue = limited && !interrupted;
      return same ? "same" : "moved";
    } finally {
      watch.end();
    }
  });
  if (outcome === "busy" && seen.waitingForLimitResult === undefined)
    seen.waitingForLimitResult = streamTools.limitTurn(sessionId) === "waiting";
  if (shouldContinue) {
    await streamTools.send(cardId, sessionId, CONTINUE_PROMPT, true);
  }
  return outcome;
}

async function detachDeadTerminal(
  cardId: string,
  sessionId: string,
): Promise<void> {
  const session = sessionOf(cardId, sessionId);
  if (session?.runtime !== "stream" || session.tmuxSession == null) return;
  if (await hasSession(`=${session.tmuxSession}`)) return;
  await store.detachSessionTerminal(cardId, sessionId);
}

/** Move one session on whichever runtime it runs. See docs/adr/chat-account-switch.md. */
async function moveAnySession(
  cardId: string,
  accountId: string,
  sessionId: string | undefined,
  cause: MoveCause,
  seen: MoveSeen = {},
): Promise<SessionMoveOutcome> {
  const id = sessionId ?? store.getCard(cardId)?.activeSessionId;
  if (id !== undefined) {
    assertClaudeAccount(sessionOf(cardId, id));
    await detachDeadTerminal(cardId, id);
  }
  return id !== undefined && isChatStream(sessionOf(cardId, id))
    ? moveStreamSession(cardId, id, accountId, cause, seen)
    : moveSessionAccount(cardId, accountId, id, cause, seen);
}

export function chatStreamSessions(): { card: Card; session: Session }[] {
  return store
    .listCards(ALL_BOARDS)
    .flatMap((card) =>
      (card.sessions ?? [])
        .filter(
          (s) =>
            sessionProvider(s) === "claude" &&
            isChatStream(s) &&
            s.state !== "released",
        )
        .map((session) => ({ card, session })),
    );
}

/**
 * Send the continue prompt to every chat session waiting on a limit on `accountId`.
 *
 * @remarks A stream session has no pane, so its state is the signal.
 */
export async function continueStreamsAtLimit(accountId: string): Promise<void> {
  for (const { card, session } of chatStreamSessions()) {
    if (
      session.state === "usage_limit_wait" &&
      onAccount(session, accountId) &&
      !streamTools.interrupted(session.id)
    ) {
      await streamTools
        .send(card.id, session.id, CONTINUE_PROMPT, true)
        .catch((err: unknown) =>
          console.warn(
            `[accounts] stream continue failed: ${(err as Error).message}`,
          ),
        );
    }
  }
}

function movableSessions(): { card: Card; session: Session }[] {
  return [...store.sessionsWithTmux(ALL_BOARDS), ...chatStreamSessions()];
}

async function tryMove(
  ref: SessionRef,
  targetId: string,
  cause: MoveCause,
  seen: MoveSeen = {},
): Promise<SessionMoveOutcome | "error"> {
  try {
    const pending = pendingOf(ref.cardId, ref.sessionId);
    const outcome = await moveAnySession(
      ref.cardId,
      targetId,
      ref.sessionId,
      cause,
      seen,
    );
    if (
      outcome === "not-started" &&
      pending === targetId &&
      pendingOf(ref.cardId, ref.sessionId) === pending
    ) {
      automaticQueued.delete(refKey(ref.cardId, ref.sessionId));
      await store.setPendingAccount(ref.cardId, ref.sessionId, undefined);
    }
    return outcome;
  } catch (err) {
    console.warn(
      `[account-move] move failed for card ${ref.cardId}: ${(err as Error).message}`,
    );
    return "error";
  }
}

/** Apply an account switch to the running sessions. See docs/adr/chat-account-switch.md. */
export async function applyAccountChoice(
  choice: ApplyChoice,
  targetId: string,
): Promise<AccountApplyResult> {
  const result: AccountApplyResult = { moved: [], queued: [], skipped: [] };
  await store.clearPendingAccountsExcept(targetId, {
    keepPinned: choice === "none",
    keepSession: (session) =>
      choice === "idle" &&
      isChatStream(session) &&
      !onAccount(session, targetId) &&
      streamWorkedAfterRejection(session.id),
  });
  if (choice === "none") return result;
  const lockedBefore = new Set(
    chatStreamSessions()
      .map(({ card }) => card.id)
      .filter(cardLocked),
  );
  const plan = planApply(await planSessions(), choice, targetId);
  result.skipped.push(...plan.skip);
  const retryAfterQueue: SessionRef[] =
    choice === "all"
      ? plan.queue.filter(
          (ref) => lockedBefore.has(ref.cardId) || cardLocked(ref.cardId),
        )
      : [];
  for (const ref of plan.move) {
    const seen: MoveSeen = {};
    const outcome = await tryMove(ref, targetId, "switch", seen);
    if (outcome === "moved") result.moved.push(ref);
    else if (
      outcome === "busy" &&
      (choice === "all" || seen.waitingForLimitResult)
    ) {
      await explainWait(ref.cardId, ref.sessionId, seen);
      if (cardLocked(ref.cardId) || seen.waitingForLimitResult)
        retryAfterQueue.push(ref);
      plan.queue.push(ref);
    } else result.skipped.push({ ...ref, reason: outcome });
  }
  for (const ref of plan.queue) {
    if (terminalMoveActive(sessionOf(ref.cardId, ref.sessionId))) {
      result.skipped.push({ ...ref, reason: "waiting" });
      continue;
    }
    await store.setPendingAccount(ref.cardId, ref.sessionId, targetId);
    automaticQueued.delete(refKey(ref.cardId, ref.sessionId));
    result.queued.push(ref);
  }
  for (const ref of retryAfterQueue) {
    if (streamTools.limitTurn(ref.sessionId) !== "waiting")
      void tryPendingMove(ref.cardId, ref.sessionId);
  }
  return result;
}

async function continueAfterMove(
  ref: SessionRef,
  seen: MoveSeen,
): Promise<void> {
  if (seen.leftLimit !== true || seen.ready === false) return;
  await sendContinuePrompt(ref.cardId, ref.sessionId);
}

/** Point each unpinned queued move that targets `fromId` at `targetId`. See docs/adr/chat-account-switch.md. */
async function retargetPendingMoves(
  fromId: string,
  targetId: string,
  include: (ref: SessionRef) => boolean,
): Promise<SessionRef[]> {
  const retargeted: SessionRef[] = [];
  for (const { card, session } of movableSessions()) {
    if (
      session.pendingClaudeAccountId !== fromId ||
      session.accountPinned === true ||
      !include({ cardId: card.id, sessionId: session.id })
    ) {
      continue;
    }
    await store.setPendingAccount(card.id, session.id, targetId);
    retargeted.push({ cardId: card.id, sessionId: session.id });
  }
  return retargeted;
}

/**
 * Move the sessions of one account to another for the chain, queueing the busy ones.
 *
 * @remarks A queued move to `fromId` is re-targeted and any other queued move is left alone, so a
 * second failover inside one busy turn never strands a session. A session whose step throws lands
 * in `skipped` as `error`, so it never strands the rest. `include` limits the move to the sessions
 * it accepts.
 * @see docs/ARCHITECTURE.md#account-chain
 */
export async function applyAutomaticMove(
  fromId: string,
  targetId: string,
  include: (ref: SessionRef) => boolean = () => true,
): Promise<AccountApplyResult> {
  const result: AccountApplyResult = { moved: [], queued: [], skipped: [] };
  result.queued.push(
    ...(await retargetPendingMoves(fromId, targetId, include)),
  );
  const sessions: PlanSession[] = [];
  for (const s of await planSessions()) {
    if (s.accountId !== fromId || !include(s)) continue;
    const pending = pendingOf(s.cardId, s.sessionId);
    if (pending !== undefined && pending !== targetId) continue;
    if (sessionOf(s.cardId, s.sessionId)?.accountPinned === true) {
      result.skipped.push({
        cardId: s.cardId,
        sessionId: s.sessionId,
        reason: "pinned",
      });
    } else sessions.push(s);
  }
  const plan = planApply(sessions, "all", targetId);
  result.skipped.push(...plan.skip);
  const waitingForResult = new Set<string>();
  const pinned = (ref: SessionRef): boolean =>
    sessionOf(ref.cardId, ref.sessionId)?.accountPinned === true;
  const changed = (ref: SessionRef): boolean =>
    canonicalAccountId(
      sessionOf(ref.cardId, ref.sessionId)?.claudeAccountId,
    ) !== fromId;
  for (const ref of plan.move) {
    if (pinned(ref)) {
      result.skipped.push({ ...ref, reason: "pinned" });
      continue;
    }
    if (changed(ref)) {
      result.skipped.push({ ...ref, reason: "changed" });
      continue;
    }
    try {
      const seen: MoveSeen = {};
      const outcome = await tryMove(ref, targetId, "automatic move", seen);
      if (outcome === "busy") {
        if (seen.waitingForLimitResult) waitingForResult.add(ref.sessionId);
        await explainWait(ref.cardId, ref.sessionId, seen);
        plan.queue.push(ref);
      } else if (outcome !== "moved") {
        result.skipped.push({ ...ref, reason: outcome });
      } else {
        await continueAfterMove(ref, seen);
        result.moved.push(ref);
      }
    } catch (err) {
      skipFailed(result, ref, err);
    }
  }
  for (const ref of plan.queue) {
    if (pinned(ref)) {
      result.skipped.push({ ...ref, reason: "pinned" });
      continue;
    }
    try {
      if (terminalMoveActive(sessionOf(ref.cardId, ref.sessionId))) {
        result.skipped.push({ ...ref, reason: "waiting" });
        continue;
      }
      await store.setPendingAccount(ref.cardId, ref.sessionId, targetId);
      automaticQueued.set(refKey(ref.cardId, ref.sessionId), {
        ...ref,
        fromId,
      });
      result.queued.push(ref);
      if (
        waitingForResult.has(ref.sessionId) &&
        streamTools.limitTurn(ref.sessionId) !== "waiting"
      )
        void tryPendingMove(ref.cardId, ref.sessionId);
    } catch (err) {
      skipFailed(result, ref, err);
    }
  }
  return result;
}

function skipFailed(
  result: AccountApplyResult,
  ref: SessionRef,
  err: unknown,
): void {
  console.warn(
    `[account-move] automatic move failed for card ${ref.cardId}: ${(err as Error).message}`,
  );
  result.skipped.push({ ...ref, reason: "error" });
}

export async function clearAutomaticPendingMoves(): Promise<void> {
  for (const [key, ref] of [...automaticQueued]) {
    automaticQueued.delete(key);
    await store.setPendingAccount(ref.cardId, ref.sessionId, undefined);
  }
}

/** Record a new account on a terminal session whose tmux session is gone. See docs/adr/chat-account-switch.md. */
async function recordStoppedAccount(
  cardId: string,
  sessionId: string,
  accountId: string,
): Promise<SessionMoveOutcome | "recorded"> {
  return withCardLock(cardId, async () => {
    const session = sessionOf(cardId, sessionId);
    if (!session || session.runtime === "stream") return "no-session";
    if (
      session.tmuxSession != null &&
      (await hasSession(`=${session.tmuxSession}`))
    ) {
      return "busy";
    }
    const restart = onAccount(session, accountId);
    if (restart && session.claudeAccountStale !== true) return "same";
    const account = await movableAccount(accountId, restart);
    if (account === null) return "account";
    const free = () =>
      !store.isStarting(cardId) &&
      store.getCard(cardId)?.provisioningStep == null;
    const written = await setMovedAccount(
      cardId,
      session,
      account.id,
      "session action",
      free,
    );
    return written ? "recorded" : "busy";
  });
}

const REFUSALS = new Set<string>([
  "account",
  "no-session",
  "legacy",
  "limit-unknown",
  "draft",
  "not-started",
]);

/** Move one session now, queue the move when the session is busy, or record it when the session is stopped. See docs/adr/chat-account-switch.md. */
export async function moveOrQueue(
  cardId: string,
  accountId: string,
  sessionId?: string,
  opts: { pin?: boolean; inTerminal?: boolean } = {},
): Promise<SessionMoveOutcome | "queued" | "recorded"> {
  const initialId = sessionId ?? store.getCard(cardId)?.activeSessionId;
  if (initialId !== undefined)
    assertClaudeAccount(sessionOf(cardId, initialId));
  const refusal = await chosenAccountRefusal(accountId);
  const targetId = sessionId ?? store.getCard(cardId)?.activeSessionId;
  const target =
    targetId === undefined ? undefined : sessionOf(cardId, targetId);
  assertClaudeAccount(target);
  if (
    refusal === "account-unknown" ||
    (refusal !== null && !onAccount(target, accountId))
  ) {
    return "account";
  }
  if (terminalMoveActive(target)) {
    return opts.inTerminal &&
      target?.terminalMove?.phase === "waiting" &&
      target.terminalMove.accountId === accountId
      ? "waiting"
      : "busy";
  }
  if (opts.inTerminal && !target?.tmuxSession) return "no-session";
  const pending = target?.pendingClaudeAccountId;
  const pinId = opts.pin === true ? target?.id : undefined;
  const wasPinned = target?.accountPinned === true;
  const chainRef =
    pinId === undefined
      ? undefined
      : automaticQueued.get(refKey(cardId, pinId));
  const unpin = async (): Promise<void> => {
    if (pinId === undefined) return;
    if (chainRef !== undefined && pendingOf(cardId, pinId) !== undefined) {
      automaticQueued.set(refKey(cardId, pinId), chainRef);
    }
    if (!wasPinned) await store.setAccountPinned(cardId, pinId, false);
  };
  let outcome: SessionMoveOutcome | "recorded";
  const seen: MoveSeen = {};
  try {
    if (pinId !== undefined) {
      automaticQueued.delete(refKey(cardId, pinId));
      await store.setAccountPinned(cardId, pinId, true, { keepPending: true });
    }
    const moved = opts.inTerminal
      ? await moveSessionAccount(
          cardId,
          accountId,
          targetId,
          "session action",
          seen,
          undefined,
          true,
        )
      : await moveAnySession(
          cardId,
          accountId,
          sessionId,
          "session action",
          seen,
        );
    if (!opts.inTerminal && moved === "waiting") {
      await unpin();
      return "busy";
    }
    if (opts.inTerminal) {
      if (moved !== "waiting") await unpin();
      return moved;
    }
    if (seen.terminalEnded) {
      if (targetId !== undefined && pendingOf(cardId, targetId) === pending) {
        await store.setPendingAccount(cardId, targetId, accountId);
        automaticQueued.delete(refKey(cardId, targetId));
      }
      return "no-session";
    }
    outcome =
      moved === "no-session" && targetId !== undefined
        ? await recordStoppedAccount(cardId, targetId, accountId)
        : moved;
  } catch (err) {
    const written =
      targetId !== undefined &&
      onAccount(sessionOf(cardId, targetId), accountId);
    if (!written) await unpin();
    throw err;
  }
  const held = cardLocked(cardId);
  const settled = outcome === "recorded" || settles(outcome);
  if (
    settled &&
    targetId !== undefined &&
    pending !== undefined &&
    pendingOf(cardId, targetId) === pending
  ) {
    await store.setPendingAccount(cardId, targetId, undefined);
  }
  if (REFUSALS.has(outcome)) await unpin();
  if (settled) {
    if (targetId !== undefined) await explainWait(cardId, targetId, {});
    return outcome;
  }
  if (outcome !== "busy") return outcome;
  if (targetId === undefined) return "no-session";
  await store.setPendingAccount(cardId, targetId, accountId);
  automaticQueued.delete(refKey(cardId, targetId));
  await explainWait(cardId, targetId, seen);
  if (seen.backgroundMenu === true)
    waitsForTurnEnd.add(refKey(cardId, targetId));
  else if (
    held ||
    (seen.waitingForLimitResult &&
      streamTools.limitTurn(targetId) !== "waiting")
  )
    void tryPendingMove(cardId, targetId);
  return "queued";
}

/** Run a session's queued move. See docs/adr/chat-account-switch.md. */
export async function runPendingMove(
  cardId: string,
  sessionId: string,
): Promise<void> {
  if (
    sessionOf(cardId, sessionId)?.provider === "codex" ||
    terminalMoveActive(sessionOf(cardId, sessionId)) ||
    pendingOf(cardId, sessionId) === undefined
  )
    return;
  await cardLockFree(cardId);
  const pending = pendingOf(cardId, sessionId);
  if (pending === undefined) return;
  const key = refKey(cardId, sessionId);
  const automatic = automaticQueued.has(key);
  if (automatic && sessionOf(cardId, sessionId)?.accountPinned === true) {
    automaticQueued.delete(key);
    await store.setPendingAccount(cardId, sessionId, undefined);
    return;
  }
  const seen: MoveSeen = {};
  const outcome = await moveAnySession(
    cardId,
    pending,
    sessionId,
    automatic ? "automatic move" : "turn end",
    seen,
  );
  if (seen.backgroundMenu || seen.permission || settles(outcome)) {
    await explainWait(cardId, sessionId, seen);
  }
  if (outcome === "draft" || seen.backgroundMenu === true) {
    waitsForTurnEnd.add(key);
  }
  if (!settles(outcome) || outcome === "no-session") return;
  automaticQueued.delete(key);
  if (automatic && outcome === "moved") {
    await continueAfterMove({ cardId, sessionId }, seen);
  }
  if (pendingOf(cardId, sessionId) === pending) {
    await store.setPendingAccount(cardId, sessionId, undefined);
  }
}

function pendingOf(cardId: string, sessionId: string): string | undefined {
  return sessionOf(cardId, sessionId)?.pendingClaudeAccountId;
}

function tryPendingMove(cardId: string, sessionId: string): Promise<void> {
  return runPendingMove(cardId, sessionId).catch((err: unknown) => {
    console.warn(
      `[account-move] pending move failed for card ${cardId}: ${(err as Error).message}`,
    );
  });
}

setCardTurnEnd((cardId, sessionId) => {
  waitsForTurnEnd.delete(refKey(cardId, sessionId));
  void tryPendingMove(cardId, sessionId);
});

/**
 * Wait until no move holds the card, with the session's queued move run, before a message goes in.
 *
 * @remarks A terminal move can last longer than the lock wait. The message is then refused with
 * `session-busy`, because text typed during a move would land in the shell.
 */
export async function settleCardMove(
  cardId: string,
  sessionId: string,
): Promise<void> {
  await cardLockFree(cardId);
  await tryPendingMove(cardId, sessionId);
  await cardLockFree(cardId);
  if (cardLocked(cardId) || terminalMoveActive(sessionOf(cardId, sessionId)))
    throw new ConflictError("session-busy");
}

export async function sweepPendingMoves(): Promise<void> {
  for (const { card, session } of movableSessions()) {
    if (terminalMoveActive(session)) {
      await reconcileTerminalMove(card.id, session.id).catch((err: unknown) =>
        console.warn(
          `[account-move] could not check terminal for card ${card.id}: ${(err as Error).message}`,
        ),
      );
      continue;
    }
    if (session.pendingClaudeAccountId === undefined) continue;
    if (waitsForTurnEnd.has(refKey(card.id, session.id))) continue;
    await tryPendingMove(card.id, session.id);
  }
}

/**
 * Start the 30 s sweep of queued account and chat moves and return a function that stops it.
 *
 * @remarks Each tick schedules the next after it finishes, so two sweeps never overlap. The timer
 * is unref'd so it never holds the process open.
 */
export function startPendingMoveSweep(
  intervalMs = PENDING_SWEEP_MS,
): () => void {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => void tick(), intervalMs);
    timer.unref();
  };
  const tick = async (): Promise<void> => {
    try {
      await sweepPendingMoves();
      await sweepQueuedChatMoves();
    } finally {
      schedule();
    }
  };
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
