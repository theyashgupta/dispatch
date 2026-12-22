import { PERMISSION_MARKER_PREFIX } from "../../shared/marker-key.js";
import { transcriptRunning } from "../../shared/chat-activity.js";
import type { ChatEvent } from "../../shared/transcript-events.js";
import type { Card } from "../../shared/types.js";

export function terminalTurn(
  card: Pick<
    Card,
    "activeSessionId" | "state" | "sessions" | "sessionSummaries"
  >,
  events: readonly ChatEvent[] = [],
) {
  const session = (card.sessions ?? card.sessionSummaries)?.find(
    (s) => s.id === card.activeSessionId,
  );
  const endedAt = session?.turnEndedAt;
  const marker = session?.lastMarker;
  const transcript =
    (card.state === "working" ||
      card.state === "idle" ||
      card.state === "permission_prompt" ||
      card.state === undefined) &&
    transcriptRunning(events, endedAt);
  return {
    endedAt,
    transcript,
    permissionMarker: marker?.startsWith(PERMISSION_MARKER_PREFIX)
      ? marker
      : undefined,
    running:
      (card.state === "working" && endedAt === undefined) ||
      (card.state !== "permission_prompt" && transcript),
  };
}
