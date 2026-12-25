import { boardRepository } from "../../../store/board-repository.js";

export function messageQueue() {
  return boardRepository.messageQueue();
}
