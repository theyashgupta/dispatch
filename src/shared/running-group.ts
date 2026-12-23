import { activeSessionParked, isParked } from "./session-park.js";
import {
  hasLiveSession,
  isLiveAgentSession,
  sessionAlive,
} from "./stream-session.js";
import type { Card, LoopProgress } from "./types.js";

export function hasRunningSession(card: Card): boolean {
  return card.provisioningStep == null && hasLiveSession(card);
}

/**
 * Count a card once when it has a live session for the board sidebar.
 *
 * @remarks A live, unparked sibling can keep the card live even when the active session is parked or dead.
 */
export function hasBoardLiveSession(card: Card): boolean {
  if (card.provisioningStep != null) return false;
  const parked = card.sessions ? activeSessionParked(card) : isParked(card);
  if (!parked && hasRunningSession(card)) return true;
  if (card.sessions) {
    return card.sessions.some(
      (session) =>
        session.id !== card.activeSessionId &&
        !isParked(session) &&
        isLiveAgentSession(card, session),
    );
  }
  return (
    card.sessionSummaries?.some(
      (session) =>
        !session.active &&
        !session.lost &&
        !isParked(session) &&
        session.state !== "lost" &&
        session.state !== "stopped",
    ) ?? false
  );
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
