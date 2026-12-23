import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Board, BoardDeleteResult } from "../../../../shared/types.js";

export type ArchiveAction =
  | { kind: "none" }
  | { kind: "disabled"; reason: string }
  | { kind: "enabled" };

export function archiveAction(
  board: Pick<Board, "key">,
  archiveBlockers: number,
): ArchiveAction {
  if (board.key === DEFAULT_BOARD_KEY) return { kind: "none" };
  if (archiveBlockers > 0) {
    return {
      kind: "disabled",
      reason: `Stop the ${archiveBlockers} running ${archiveBlockers === 1 ? "session" : "sessions"} first.`,
    };
  }
  return { kind: "enabled" };
}

export function canDeleteBoard(
  board: Pick<Board, "key" | "archived">,
): boolean {
  return board.archived && board.key !== DEFAULT_BOARD_KEY;
}

export function deleteConfirmed(typed: string, name: string): boolean {
  return typed === name;
}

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

export function keyClash(
  board: Pick<Board, "key">,
  knownLinearTeamKeys: readonly string[],
): boolean {
  return (
    board.key !== DEFAULT_BOARD_KEY && knownLinearTeamKeys.includes(board.key)
  );
}
