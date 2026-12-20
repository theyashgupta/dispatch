import type { BoardKey, Card } from "../../../shared/types.js";
import {
  boardRepository as store,
  type MoveCardBoardRefusal,
} from "../../store/board-repository.js";
import {
  BoardConflictError,
  BoardNotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import { assertBoardNotDeleting } from "./boards.js";

const COPY: Record<
  Exclude<MoveCardBoardRefusal, "unknown-card" | "unknown-board">,
  string
> = {
  "same-board": "Select a board that is not the current board of the card.",
  "board-archived": "Restore the target board before you move a card to it.",
  "linear-card":
    "Change the team of this card in Linear, because its board follows its Linear team.",
  "grouped-card": "Unwind the group before you move this card.",
  "blocked-links":
    "Remove all blocked-by links to and from this card before you move it.",
  "card-starting":
    "Wait until the session start is complete, then move the card again.",
};

/**
 * Move a card to another board and return the live card.
 *
 * @remarks `id` can be the card id, its identifier or a former identifier. An unknown card answers
 * the same 400 as the other card routes, and an unknown target board the 404 `unknown-board`.
 */
export async function moveCardToBoard(
  id: string,
  board: BoardKey,
): Promise<Card> {
  assertBoardNotDeleting(store.getCard(id)?.boardKey);
  const result = await store.moveCardToBoard(id, board);
  if (result.ok) return result.card;
  if (result.reason === "unknown-card") {
    throw new ValidationError(`unknown card id: ${id}`);
  }
  if (result.reason === "unknown-board") {
    throw new BoardNotFoundError("unknown-board");
  }
  throw new BoardConflictError(result.reason, COPY[result.reason]);
}
