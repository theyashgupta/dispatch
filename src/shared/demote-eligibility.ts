import { agentSessionId } from "./active-session.js";
import type { Card } from "./types.js";

/** A To Do card is demote-eligible only when it has never carried a live session. See docs/adr/inbox-return.md. */
export function isDemoteEligible(card: Card): boolean {
  return (
    card.branch == null &&
    card.tmuxSession == null &&
    agentSessionId(card) == null &&
    card.workspacePath == null &&
    card.provisioningStep == null &&
    card.startError == null
  );
}

export function hasSessionHistory(card: Card): boolean {
  return (
    !isDemoteEligible(card) ||
    (card.sessions?.length ?? card.sessionSummaries?.length ?? 0) > 0
  );
}

export const SESSION_HISTORY_REASON = "has session history";

export function groupRefusalText(
  refused: readonly { name: string; reason: string }[],
): string {
  return refused
    .map(({ name, reason }) => `${name} ${reason} and cannot join a group`)
    .join(". ");
}
