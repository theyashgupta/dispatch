import { agentSessionId } from "./active-session.js";
import type { Card, Session } from "./types.js";

/**
 * Derives a group card's members from the full snapshot instead of a duplicated wire shape.
 *
 * @remarks
 * Members are ordinary cards already present in the SSE snapshot, linked back via `groupId`.
 */
export function membersOf(card: Card, allCards: Card[]): Card[] {
  return allCards.filter((c) => c.groupId === card.id);
}

export function isGroupMember(card: Pick<Card, "groupId">): boolean {
  return card.groupId != null;
}

function hasSessionResources(record: Card | Session): boolean {
  return (
    record.branch != null ||
    record.tmuxSession != null ||
    agentSessionId(record) != null ||
    record.workspacePath != null
  );
}

/**
 * Unlike Restore, grouping allows a failed first start that left only an error
 * and an empty session record. An interrupted start still needs cleanup
 * because its tmux session and worktree can survive a restart.
 */
export function blocksGrouping(card: Card): boolean {
  if (card.startError?.step === "interrupted") return true;
  if (card.provisioningStep != null || hasSessionResources(card)) return true;
  if (card.sessions) return card.sessions.some(hasSessionResources);
  return (
    card.sessionSummaries?.some(
      (s) => !s.active && (s.branch != null || s.lost === false),
    ) ?? false
  );
}
