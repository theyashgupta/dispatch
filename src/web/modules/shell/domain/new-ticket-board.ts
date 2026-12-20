import type { Page } from "../../../../shared/route.js";
import type { BoardKey } from "../../../../shared/types.js";

/**
 * Return the board that the New ticket shortcut makes a ticket on, or null to ask for one.
 *
 * @remarks On a split board the focused pane wins, like the other board keys. Off a board page the dialog asks, because the remembered board is not visible there.
 */
export function newTicketBoard(
  page: Page,
  board: BoardKey,
  activeBoard: BoardKey | null,
): BoardKey | null {
  if (page !== "board") return null;
  return activeBoard ?? board;
}
