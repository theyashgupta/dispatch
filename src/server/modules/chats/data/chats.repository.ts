import type { Board, BoardKey, Card } from "../../../../shared/types.js";
import { boardRepository } from "../../../store/board-repository.js";
import type { ChatRow } from "./chats.schema.js";

/**
 * Read every chat row.
 */
export function listChatRows(): ChatRow[] {
  return boardRepository.listChats();
}

/**
 * Read one chat row, or undefined when no row has that id.
 */
export function getChatRow(id: string): ChatRow | undefined {
  return boardRepository.getChat(id);
}

/**
 * Write one chat row through the store writer.
 */
export function putChatRow(row: ChatRow): Promise<void> {
  return boardRepository.putChat(row);
}

/**
 * Delete one chat row through the store writer.
 */
export function deleteChatRow(id: string): Promise<void> {
  return boardRepository.deleteChat(id);
}

/**
 * Record one `account_moved` activity row that names no card.
 */
export function recordChatAccountMove(reason: string): Promise<void> {
  return boardRepository.recordAccountEvent("account_moved", reason);
}

/**
 * Read every board, archived ones included.
 */
export function listBoardRows(): Board[] {
  return boardRepository.listBoards();
}

/**
 * Read one board, or undefined when no board has that key.
 */
export function getBoardRow(key: BoardKey): Board | undefined {
  return boardRepository.getBoard(key);
}

/**
 * Read one card, or undefined when no card has that id.
 */
export function getCardRow(id: string): Card | undefined {
  return boardRepository.getCard(id);
}

/**
 * Read the repository folders of one board, as stored.
 */
export function boardFolders(key: BoardKey): string[] {
  return boardRepository.getWorkspaceFolders(key).folders;
}
