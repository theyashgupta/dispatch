import { boardRepository } from "../../../store/board-repository.js";
import type { BoardKey, Card } from "../../../../shared/types.js";
import type { ArchivedGroup } from "./archive.schema.js";

export { redactArchivedGroup } from "../../../store/board-repository.js";

export function getCard(id: string): Card | undefined {
  return boardRepository.getCard(id);
}

export function listArchive(board: BoardKey): ArchivedGroup[] {
  return boardRepository.listArchive(board);
}

export function getArchived(archiveId: string): ArchivedGroup | undefined {
  return boardRepository.getArchived(archiveId);
}

export function deleteArchived(archiveId: string): Promise<boolean> {
  return boardRepository.deleteArchived(archiveId);
}

export function recordArchiveDeleteBlocked(
  archiveId: string,
  reason: string,
): Promise<void> {
  return boardRepository.recordArchiveDeleteBlocked(archiveId, reason);
}

export function isStarting(id: string): boolean {
  return boardRepository.isStarting(id);
}

export function isCleaningUp(id: string): boolean {
  return boardRepository.isCleaningUp(id);
}

export function beginCleanup(id: string): void {
  boardRepository.beginCleanup(id);
}

export function endCleanup(id: string): void {
  boardRepository.endCleanup(id);
}
