import { boardRepository } from "../../../store/board-repository.js";
import type {
  Item,
  SourceCursor,
  SourceKind,
} from "../../../../shared/types.js";

export function upsertItems(
  source: string,
  incoming: readonly Item[],
  opts: { kind: SourceKind; partial?: boolean; fetchStartedAt?: number },
): Promise<{ inserted: number; updated: number; resolved: number }> {
  return boardRepository.upsertItems(source, incoming, opts);
}

export function getSourceCursors(
  sourceId: string,
): Record<string, SourceCursor> {
  return boardRepository.getSourceCursors(sourceId);
}

export function setSourceCursors(
  sourceId: string,
  cursors: Record<string, SourceCursor>,
): Promise<void> {
  return boardRepository.setSourceCursors(sourceId, cursors);
}
