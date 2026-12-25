import { boardRepository } from "../../../store/board-repository.js";
import type { StoredAttachment } from "./chat-attachments.schema.js";
export function saveAttachments(
  sessionId: string,
  ownerId: string,
  files: StoredAttachment[],
) {
  boardRepository.messageQueue().attachments?.save(sessionId, ownerId, files);
}
export function listAttachments(sessionId: string, inSendOrder = false) {
  return (
    boardRepository.messageQueue().attachments?.list(sessionId, inSendOrder) ??
    []
  );
}
export function findAttachment(sessionId: string, id: string) {
  return boardRepository.messageQueue().attachments?.find(sessionId, id);
}
