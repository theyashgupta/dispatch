import { restoreArchivedGroup } from "../card-status/index.js";
import type { ArchivedGroupSummary, BoardKey } from "../../../shared/types.js";
import { resolveBoard } from "../../services/orchestration/boards.js";
import { getArchived, listArchive, redactArchivedGroup } from "./data/index.js";

/**
 * List the archived groups of one board in their wire shape.
 *
 * @remarks An unknown board throws the typed `unknown-board` 404.
 */
export function listArchived(
  board: BoardKey | undefined,
): ArchivedGroupSummary[] {
  const { key } = resolveBoard(board);
  return listArchive(key).map(redactArchivedGroup);
}

/**
 * Put an archived group back on the board.
 */
export function restoreArchived(
  archiveId: string,
): ReturnType<typeof restoreArchivedGroup> {
  return restoreArchivedGroup(archiveId);
}

/**
 * Read the reason that an archived row records for its refused delete.
 */
export function deleteBlockedReason(archiveId: string): string | undefined {
  return getArchived(archiveId)?.deleteBlocked;
}
