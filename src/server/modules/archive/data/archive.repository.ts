import { boardRepository } from "../../../store/board-repository.js";
import type { BoardKey, Card } from "../../../../shared/types.js";
import type { ArchivedGroup } from "./archive.schema.js";

export { redactArchivedGroup } from "../../../store/board-repository.js";

/**
 * Read one card by id.
 */
export function getCard(id: string): Card | undefined {
  return boardRepository.getCard(id);
}

/**
 * Read the archived rows of one board.
 */
export function listArchive(board: BoardKey): ArchivedGroup[] {
  return boardRepository.listArchive(board);
}

/**
 * Read one archived row by id.
 */
export function getArchived(archiveId: string): ArchivedGroup | undefined {
  return boardRepository.getArchived(archiveId);
}

/**
 * Drop one archived row.
 */
export function deleteArchived(archiveId: string): Promise<boolean> {
  return boardRepository.deleteArchived(archiveId);
}

/**
 * Record on an archived row why its delete was refused.
 */
export function recordArchiveDeleteBlocked(
  archiveId: string,
  reason: string,
): Promise<void> {
  return boardRepository.recordArchiveDeleteBlocked(archiveId, reason);
}

/**
 * Tell whether a start or a resume holds a card.
 */
export function isStarting(id: string): boolean {
  return boardRepository.isStarting(id);
}

/**
 * Tell whether a cleanup holds a card.
 */
export function isCleaningUp(id: string): boolean {
  return boardRepository.isCleaningUp(id);
}

/**
 * Take the card-scoped cleanup guard.
 */
export function beginCleanup(id: string): void {
  boardRepository.beginCleanup(id);
}

/**
 * Release the card-scoped cleanup guard.
 */
export function endCleanup(id: string): void {
  boardRepository.endCleanup(id);
}
