import type { Session } from "../../../../shared/types.js";
import { boardRepository } from "../../../store/board-repository.js";

/** Read a session when it is the active session of its card, the only one the chat shows. */
export function findActiveSession(
  cardId: string,
  sessionId: string,
): Session | undefined {
  const card = boardRepository.getCard(cardId);
  return card?.activeSessionId === sessionId
    ? card.sessions?.find((s) => s.id === sessionId)
    : undefined;
}

/** Move the card out of Needs Input after its question got an answer. */
export async function resumeCard(
  cardId: string,
  sessionId: string,
): Promise<void> {
  await boardRepository.flipBack(cardId, sessionId);
}
