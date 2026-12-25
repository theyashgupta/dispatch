import { showsQueue } from "../../../../shared/chat-queue.js";
import { useMemo } from "react";
import {
  isStreamCard,
  type StreamStatus,
} from "../../../../shared/stream-session.js";
import type { Card } from "../../../../shared/types.js";
import { unsentPreset } from "@/components/chat/composer-draft";

export function useSessionChatPreset(
  card: Card,
  sessionId: string | undefined,
  status: StreamStatus | undefined,
) {
  const unsent =
    isStreamCard(card) &&
    sessionId &&
    !showsQueue(sessionId) &&
    status?.sessionId === sessionId
      ? status.unsent
      : null;
  return useMemo(() => unsentPreset(unsent), [unsent]);
}
