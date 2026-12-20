import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { TicketDraft } from "../../../../shared/chats.js";
import type { BoardKey } from "../../../../shared/types.js";

/**
 * The board a new ticket goes to: the chosen board while it is open, else the default board.
 *
 * @remarks The choice can be the last board of the session, which can be archived since. An unread
 * board list keeps the choice, so the first render does not fall back.
 */
export function ticketBoard(
  chosen: BoardKey,
  boards: readonly { key: BoardKey; archived: boolean }[] | undefined,
): BoardKey {
  if (boards === undefined) return chosen;
  return boards.some((board) => board.key === chosen && !board.archived)
    ? chosen
    : DEFAULT_BOARD_KEY;
}

/**
 * The dialog fields after the chat draft loads.
 *
 * @remarks An edit before the draft loads keeps the typed field and fills only the blank ones, so
 * the draft is never lost and the person's text is never overwritten.
 */
export function draftFields(
  current: TicketDraft,
  draft: TicketDraft,
  edited: boolean,
): TicketDraft {
  if (!edited) return draft;
  const pick = (typed: string, drafted: string) =>
    typed.trim() === "" ? drafted : typed;
  return {
    title: pick(current.title, draft.title),
    description: pick(current.description, draft.description),
  };
}
