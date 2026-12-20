import { boardRepository } from "../../../store/board-repository.js";
import type {
  Item,
  SourceCursor,
  SourceKind,
} from "../../../../shared/types.js";

/**
 * Insert or update the items of one source.
 */
export function upsertItems(
  source: string,
  incoming: readonly Item[],
  opts: { kind: SourceKind; partial?: boolean; fetchStartedAt?: number },
): Promise<{ inserted: number; updated: number; resolved: number }> {
  return boardRepository.upsertItems(source, incoming, opts);
}

/**
 * Read the stored cursors of one source.
 */
export function getSourceCursors(
  sourceId: string,
): Record<string, SourceCursor> {
  return boardRepository.getSourceCursors(sourceId);
}

/**
 * Replace the stored cursors of one source.
 */
export function setSourceCursors(
  sourceId: string,
  cursors: Record<string, SourceCursor>,
): Promise<void> {
  return boardRepository.setSourceCursors(sourceId, cursors);
}
