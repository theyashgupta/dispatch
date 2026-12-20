import { boardRepository } from "../../../store/board-repository.js";
import type {
  BoardKey,
  BoardScope,
  BoardSnapshot,
  Card,
  Item,
} from "../../../../shared/types.js";

export function boardSnapshot(board: BoardKey): BoardSnapshot {
  return boardRepository.snapshot(board);
}

export function listCards(scope: BoardScope): Card[] {
  return boardRepository.listCards(scope);
}

export function wireItems(): Item[] {
  return boardRepository.wireItems();
}
