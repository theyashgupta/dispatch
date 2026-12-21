import { restoreArchivedGroup } from "../card-status/index.js";
import type { ArchivedGroupSummary, BoardKey } from "../../../shared/types.js";
import { resolveBoard } from "../../services/orchestration/boards.js";
import { getArchived, listArchive, redactArchivedGroup } from "./data/index.js";

export function listArchived(
  board: BoardKey | undefined,
): ArchivedGroupSummary[] {
  const { key } = resolveBoard(board);
  return listArchive(key).map(redactArchivedGroup);
}

export function restoreArchived(
  archiveId: string,
): ReturnType<typeof restoreArchivedGroup> {
  return restoreArchivedGroup(archiveId);
}

export function deleteBlockedReason(archiveId: string): string | undefined {
  return getArchived(archiveId)?.deleteBlocked;
}
