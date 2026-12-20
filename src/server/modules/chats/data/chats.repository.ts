import type { Board, BoardKey, Card } from "../../../../shared/types.js";
import { boardRepository } from "../../../store/board-repository.js";
import type { ChatRow } from "./chats.schema.js";

export function listChatRows(): ChatRow[] {
  return boardRepository.listChats();
}

export function getChatRow(id: string): ChatRow | undefined {
  return boardRepository.getChat(id);
}

export function putChatRow(row: ChatRow): Promise<void> {
  return boardRepository.putChat(row);
}

export function deleteChatRow(id: string): Promise<void> {
  return boardRepository.deleteChat(id);
}

export function recordChatAccountMove(reason: string): Promise<void> {
  return boardRepository.recordAccountEvent("account_moved", reason);
}

export function listBoardRows(): Board[] {
  return boardRepository.listBoards();
}

export function getBoardRow(key: BoardKey): Board | undefined {
  return boardRepository.getBoard(key);
}

export function getCardRow(id: string): Card | undefined {
  return boardRepository.getCard(id);
}

export function boardFolders(key: BoardKey): string[] {
  return boardRepository.getWorkspaceFolders(key).folders;
}
