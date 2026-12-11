import { hasLiveSession, sessionAlive } from "./stream-session.js";
import type { Card, LoopProgress } from "./types.js";

/** True for a card with a tmux or stream session that is neither starting nor lost. */
export function hasRunningSession(card: Card): boolean {
  return card.provisioningStep == null && hasLiveSession(card);
}

/** True for a card whose active session runs, or that holds another session record that is still alive. */
export function hasAnyRunningSession(card: Card): boolean {
  return (
    hasRunningSession(card) ||
    (card.sessions ?? []).some(
      (s) => s.id !== card.activeSessionId && sessionAlive(s),
    )
  );
}

/** True for a card that is not Done and has a live session or a provisioning step. */
export function isActiveCard(card: Card): boolean {
  return (
    card.column !== "done" &&
    (hasRunningSession(card) || card.provisioningStep != null)
  );
}

/** True when the card has loop progress with at least one unit. */
export function hasLoopProgress(
  card: Card,
): card is Card & { loopProgress: LoopProgress } {
  return (card.loopProgress?.units.length ?? 0) > 0;
}

/** True for a group card or a ticket card that the blocked start launched. */
export function isLoopCard(card: Card): boolean {
  return card.source === "group" || card.launch !== undefined;
}
