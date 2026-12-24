import { isTicketCard } from "./linear-state.js";
import type { BoardSnapshot, Column } from "./types.js";

export function pageCounts(snapshot: BoardSnapshot) {
  return {
    board: snapshot.cardCount ?? snapshot.cards.length,
    tickets: snapshot.ticketCount ?? snapshot.cards.filter(isTicketCard).length,
  };
}

export function columnCount(
  column: Column,
  loaded: number,
  doneTotal?: number,
): number {
  return column === "done" ? (doneTotal ?? loaded) : loaded;
}
