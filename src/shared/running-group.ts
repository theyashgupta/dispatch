import { hasLiveSession, sessionAlive } from "./stream-session.js";
import type { Card, LoopProgress } from "./types.js";

export function hasRunningSession(card: Card): boolean {
  return card.provisioningStep == null && hasLiveSession(card);
}

export function hasAnyRunningSession(card: Card): boolean {
  return (
    hasRunningSession(card) ||
    (card.sessions ?? []).some(
      (s) => s.id !== card.activeSessionId && sessionAlive(s),
    )
  );
}

export function isActiveCard(card: Card): boolean {
  return (
    card.column !== "done" &&
    (hasRunningSession(card) || card.provisioningStep != null)
  );
}

export function hasLoopProgress(
  card: Card,
): card is Card & { loopProgress: LoopProgress } {
  return (card.loopProgress?.units.length ?? 0) > 0;
}

export function isLoopCard(card: Card): boolean {
  return card.source === "group" || card.launch !== undefined;
}
