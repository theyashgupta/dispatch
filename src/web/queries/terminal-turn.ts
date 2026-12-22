import { PERMISSION_MARKER_PREFIX } from "../../shared/marker-key.js";
import { endsTurn, transcriptRunning } from "../../shared/chat-activity.js";
import type { ChatEvent } from "../../shared/transcript-events.js";
import type { Card } from "../../shared/types.js";

export function terminalTurn(
  card: Pick<
    Card,
    "activeSessionId" | "state" | "sessions" | "sessionSummaries"
  >,
  events: readonly ChatEvent[] = [],
  denied = false,
) {
  const session = (card.sessions ?? card.sessionSummaries)?.find(
    (s) => s.id === card.activeSessionId,
  );
  const endedAt = session?.turnEndedAt;
  const marker = session?.lastMarker;
  const transcript =
    !denied &&
    (card.state === "working" ||
      (card.state === "idle" && endedAt !== undefined) ||
      card.state === "permission_prompt" ||
      card.state === undefined) &&
    transcriptRunning(events, endedAt);
  const startedAt =
    session?.turnStartedAt === undefined
      ? undefined
      : Date.parse(session.turnStartedAt);
  const running =
    startedAt === undefined
      ? (card.state === "working" && endedAt === undefined) || transcript
      : !events.some(
          (event) =>
            event.parent === undefined &&
            endsTurn(event) &&
            Date.parse(event.at ?? "") > startedAt,
        );
  return {
    endedAt,
    transcript,
    permissionMarker: marker?.startsWith(PERMISSION_MARKER_PREFIX)
      ? marker
      : undefined,
    running: card.state !== "permission_prompt" && running,
  };
}
