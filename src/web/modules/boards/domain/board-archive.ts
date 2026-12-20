import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Board, BoardDeleteResult } from "../../../../shared/types.js";

export type ArchiveAction =
  | { kind: "none" }
  | { kind: "disabled"; reason: string }
  | { kind: "enabled" };

/** What the row menu shows for the Archive item: none for the default board, disabled while sessions run. */
export function archiveAction(
  board: Pick<Board, "key">,
  running: number,
): ArchiveAction {
  if (board.key === DEFAULT_BOARD_KEY) return { kind: "none" };
  if (running > 0) {
    return {
      kind: "disabled",
      reason: `Stop the ${running} running ${running === 1 ? "session" : "sessions"} first.`,
    };
  }
  return { kind: "enabled" };
}

/** True when a board can be deleted: it is archived and it is not the default board. */
export function canDeleteBoard(
  board: Pick<Board, "key" | "archived">,
): boolean {
  return board.archived && board.key !== DEFAULT_BOARD_KEY;
}

/** True when the typed text is the board name exactly, which unlocks Delete board. */
export function deleteConfirmed(typed: string, name: string): boolean {
  return typed === name;
}

/** The toast after a delete: the board name, the cards removed and the folders removed. */
export function deletedBoardText(
  name: string,
  result: Pick<BoardDeleteResult, "deletedCards" | "removedFolders">,
): string {
  const cards = `${result.deletedCards} ${result.deletedCards === 1 ? "card" : "cards"}`;
  const folders = result.removedFolders.length;
  return folders === 0
    ? `Board ${name} deleted with ${cards}.`
    : `Board ${name} deleted with ${cards} and ${folders} workspace ${folders === 1 ? "folder" : "folders"}.`;
}

/** True when a non-default board has the key of a known Linear team (the D-2 warning). */
export function keyClash(
  board: Pick<Board, "key">,
  knownLinearTeamKeys: readonly string[],
): boolean {
  return (
    board.key !== DEFAULT_BOARD_KEY && knownLinearTeamKeys.includes(board.key)
  );
}
