import type { Card, CardNotice, Column } from "../../../../shared/types.js";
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
  ref: { cardId: string; sessionId: string },
  move: {
    column: Extract<Column, "needs_input" | "agent_done">;
    reason: string | undefined;
    key: string;
    again: boolean;
    notice: CardNotice;
  },
): Promise<void> {
  return store.applyMarker(
    ref.cardId,
    ref.sessionId,
    move.column,
    move.reason,
    move.key,
    move.column === "needs_input" ? "status_needs_input" : "status_agent_done",
    { again: move.again, notice: move.notice },
  );
}

/** Move a card back to In Progress; false when the store refused the move. */
export function moveToWork(
  cardId: string,
  sessionId: string,
): Promise<boolean> {
  return store.flipBack(cardId, sessionId);
}

/** Forget the consumed marker key of a session. */
export function forgetMarker(cardId: string, sessionId: string): Promise<void> {
  return store.clearLastMarker(cardId, sessionId);
}

/** Forget the last notice of a card, so an equal reason notifies again. */
export function forgetNotice(cardId: string): Promise<void> {
  return store.clearNotice(cardId);
}
