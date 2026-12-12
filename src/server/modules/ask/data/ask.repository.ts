import { boardRepository } from "../../../store/board-repository.js";
import type {
  BoardKey,
  BoardScope,
  BoardSnapshot,
  Card,
  Item,
} from "../../../../shared/types.js";

/**
 * Read the board snapshot of one board.
 */
export function boardSnapshot(board: BoardKey): BoardSnapshot {
  return boardRepository.snapshot(board);
}

/**
 * Read every card in a board scope.
 */
export function listCards(scope: BoardScope): Card[] {
  return boardRepository.listCards(scope);
}

/**
 * Read every inbox item in its wire shape.
 */
export function wireItems(): Item[] {
  return boardRepository.wireItems();
}
