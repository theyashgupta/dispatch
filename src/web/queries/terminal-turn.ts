import type { Card } from "../../shared/types.js";

export function terminalTurn(
  card: Pick<
    Card,
    "activeSessionId" | "state" | "sessions" | "sessionSummaries"
  >,
) {
  const endedAt = (card.sessions ?? card.sessionSummaries)?.find(
    (s) => s.id === card.activeSessionId,
  )?.turnEndedAt;
  return {
    endedAt,
    running: card.state === "working" && endedAt === undefined,
  };
}
