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
