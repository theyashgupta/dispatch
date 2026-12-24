import { useState } from "react";
import type { BoardKey, BoardSnapshot } from "../../../../shared/types.js";
import {
  latestBoard,
  usePageBoardSnapshotQuery,
} from "@/queries/board-snapshot-queries";

export function useTicketsBoard(
  boardKey: BoardKey,
  doneLimit: number,
  loadMoreDone: () => void,
) {
  const { data, isError, refetch } = usePageBoardSnapshotQuery(
    boardKey,
    doneLimit,
  );
  const [lastBoard, setLastBoard] = useState<BoardSnapshot | null>(null);
  const board = latestBoard(data, lastBoard, boardKey);
  if (board !== lastBoard) setLastBoard(board);
  return {
    board,
    loadFailed: isError,
    onLoadMore: isError ? () => void refetch() : loadMoreDone,
  };
}
