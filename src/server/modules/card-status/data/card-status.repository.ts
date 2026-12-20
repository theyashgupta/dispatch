import { ALL_BOARDS, DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type {
  Card,
  CardNotice,
  Column,
  Session,
} from "../../../../shared/types.js";
import { boardRepository as store } from "../../../store/board-repository.js";

/** Read one live card. */
export function findCard(cardId: string): Card | undefined {
  return store.getCard(cardId);
}

/**
 * Move a card to an attention column with its reason, its marker key and its notice in one mutation.
 *
 * @remarks `again` applies a key that the session already holds, for an equal line of a new turn.
 */
export function moveToAttention(
  ref: { cardId: string; sessionId: string | undefined },
  move: {
    column: Extract<Column, "needs_input" | "agent_done">;
    reason: string | undefined;
    key: string;
    again: boolean;
    notice: CardNotice;
    when?: (card: Card) => boolean;
  },
): Promise<void> {
  return store.applyMarker(
    ref.cardId,
    ref.sessionId,
    move.column,
    move.reason,
    move.key,
    move.column === "needs_input" ? "status_needs_input" : "status_agent_done",
    { again: move.again, notice: move.notice, when: move.when },
  );
}

/** Move a card back to In Progress; false when the store refused the move. */
export function moveToWork(
  cardId: string,
  sessionId: string,
  reason?: string,
): Promise<boolean> {
  return store.flipBack(cardId, sessionId, undefined, reason);
}

/** Read every session that has a tmux pane, on every board. */
export function liveSessions(): {
  card: Card;
  session: Session & { tmuxSession: string };
}[] {
  return store.sessionsWithTmux(ALL_BOARDS);
}

/** Read the In Progress cards whose terminal is lost and that have no pane. */
export function lostCards(): Card[] {
  return store
    .listCards(ALL_BOARDS)
    .filter(
      (c) =>
        c.column === "in_progress" &&
        c.sessionLost === true &&
        c.tmuxSession == null,
    );
}

/**
 * Store the background work of a session, or clear it with undefined.
 *
 * @remarks A clear of a value that is not set writes nothing, so each Stop with no work costs no write.
 */
export function recordPendingWork(
  ref: { cardId: string; sessionId: string },
  value: Session["pendingWork"],
): Promise<void> {
  const stored = store
    .getCard(ref.cardId)
    ?.sessions?.find((s) => s.id === ref.sessionId)?.pendingWork;
  if (stored === undefined && value === undefined) return Promise.resolve();
  return store.setPendingWork(ref.cardId, ref.sessionId, value);
}

/** Forget the consumed marker key of a session, or put back the key that an earlier status line held. */
export function forgetMarker(
  cardId: string,
  sessionId: string,
  restore?: string,
): Promise<void> {
  return store.clearLastMarker(cardId, sessionId, restore);
}

/** Move a card to Needs input for a permission dialog, with the dialog key as the marker. */
export function markPermission(
  cardId: string,
  sessionId: string,
  reason: string,
  key: string,
): Promise<void> {
  return store.applyMarker(
    cardId,
    sessionId,
    "needs_input",
    reason,
    key,
    "status_needs_input",
  );
}

/** Move a card back to In Progress, with the text that the card keeps after the move. */
export function flipBackWithReason(
  cardId: string,
  sessionId: string,
  statusReason?: string,
): Promise<boolean> {
  return store.flipBack(cardId, sessionId, statusReason);
}

/** Show a reason on a card without a column change. */
export function showStatusReason(
  cardId: string,
  reason: string | null,
): Promise<void> {
  return store.setStatusReason(cardId, reason);
}

/** Forget the last notice of a card, so an equal reason notifies again. */
export function forgetNotice(cardId: string): Promise<void> {
  return store.clearNotice(cardId);
}

/** Whether the supervisor of the board of a card is on. */
export function supervisorOn(card: Card): boolean {
  return (
    store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY)?.policy.supervisor ===
    "on"
  );
}

/**
 * Apply a manual column change.
 *
 * @remarks Keep validation inside the writer so it sees the same card as the move.
 */
export function writeManualMove(
  ...args: Parameters<typeof store.moveCardManual>
) {
  return store.moveCardManual(...args);
}

/**
 * Record a successful session start.
 *
 * @remarks Publish the session and column together so readers never see a partial start.
 */
export function recordStart(...args: Parameters<typeof store.completeStart>) {
  return store.completeStart(...args);
}

/**
 * Record an attachment to a running terminal.
 *
 * @remarks Preserve the attachment history when reusing a terminal.
 */
export function recordAttachment(
  ...args: Parameters<typeof store.attachExistingSession>
) {
  return store.attachExistingSession(...args);
}

/**
 * Reset a card to Inbox.
 *
 * @remarks Detach sessions in the same mutation that returns the card to Inbox.
 */
export function clearCard(...args: Parameters<typeof store.resetCard>) {
  return store.resetCard(...args);
}

/**
 * Record a pause for the active session.
 *
 * @remarks Let the store reject the pause if the session changed while its processes were
 * checked.
 */
export function recordPause(...args: Parameters<typeof store.markCardPaused>) {
  return store.markCardPaused(...args);
}

/**
 * Restore an archived group.
 *
 * @remarks Restore members together so their columns cannot diverge from the group.
 */
export function restoreArchivedGroup(
  ...args: Parameters<typeof store.restoreGroup>
) {
  return store.restoreGroup(...args);
}

/**
 * Unwind a group and release its members.
 *
 * @remarks Archive the group before its members resume independent moves.
 */
export function archiveGroup(...args: Parameters<typeof store.unwindGroup>) {
  return store.unwindGroup(...args);
}

/**
 * Check whether the card has a start in flight.
 *
 * @remarks Protect a start or resume whose session is not visible yet.
 */
export function startInFlight(...args: Parameters<typeof store.isStarting>) {
  return store.isStarting(...args);
}

/**
 * Clear a pause or roll back a failed signal.
 *
 * @remarks Pass the failed mark through so a delayed signal failure cannot undo a newer
 * pause.
 */
export function releasePause(
  ...args: Parameters<typeof store.clearCardPaused>
) {
  return store.clearCardPaused(...args);
}
