import { useState } from "react";
import type { BoardKey, BoardSnapshot } from "../../../../shared/types.js";
import {
  latestBoard,
  useBoardSnapshot,
} from "@/queries/board-snapshot-queries";

export function useTicketsBoard(boardKey: BoardKey, doneLimit: number) {
  const current = useBoardSnapshot(boardKey, doneLimit);
  const [lastBoard, setLastBoard] = useState<BoardSnapshot | null>(null);
  const board = latestBoard(current ?? undefined, lastBoard, boardKey);
  if (board !== lastBoard) setLastBoard(board);
  return board;
}
