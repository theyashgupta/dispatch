import type { ActivityEvent, BoardKey } from "../../../../shared/types.js";

interface BoardChangeReaction {
  leftBoard: BoardKey | null;
  refetchCard: boolean;
}

/**
 * What this tab does for a cross-board event: leave a deleted board it shows, or refetch the open card that moved.
 *
 * @remarks The open card is fetched again by id, so the panel follows it to its new board.
 */
export function boardChangeReaction(
  event: Pick<ActivityEvent, "type" | "cardId" | "reason">,
  view: {
    board: BoardKey;
    split: BoardKey | null;
    selectedCardId: string | null;
  },
): BoardChangeReaction {
  const shown =
    event.type === "board_deleted" &&
    event.reason != null &&
    (event.reason === view.board || event.reason === view.split);
  return {
    leftBoard: shown ? (event.reason as BoardKey) : null,
    refetchCard:
      event.type === "card_board_moved" &&
      event.cardId != null &&
      event.cardId === view.selectedCardId,
  };
}
