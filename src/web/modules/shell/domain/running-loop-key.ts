import {
  hasBoardLiveSession,
  isActiveCard,
} from "../../../../shared/running-group.js";
import type { Card } from "../../../../shared/types.js";

/**
 * A stable key for refetching board counts when active groups or live sessions change.
 *
 * @remarks A group is active while provisioning, so its session must be tracked separately to refresh the live card count when it starts.
 */
export function runningLoopKey(cards: readonly Card[]): string {
  const groups: string[] = [];
  const liveCards: string[] = [];
  for (const card of cards) {
    if (card.source === "group" && isActiveCard(card)) groups.push(card.id);
    if (hasBoardLiveSession(card)) liveCards.push(card.id);
  }
  if (groups.length === 0 && liveCards.length === 0) return "";
  return JSON.stringify([groups.sort(), liveCards.sort()]);
}
