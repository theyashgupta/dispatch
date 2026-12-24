import { useMemo } from "react";
import type { StreamStatus } from "../../../../shared/stream-session.js";
import { unsentPreset } from "@/components/chat/composer-draft";

export function useReviewChatPreset(
  status: StreamStatus | undefined,
  ask: { text: string } | null,
) {
  const unsent = status?.unsent ?? null;
  const returned = useMemo(() => unsentPreset(unsent), [unsent]);
  return ask ?? returned;
}
