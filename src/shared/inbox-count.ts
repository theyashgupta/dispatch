import type { Card } from "./types.js";

/**
 * Whether a card is a ticket waiting in the Inbox.
 *
 * @remarks Exported so the strip badge, the To Do empty state and the Inbox list cannot drift onto two definitions of the same number. A member is excluded because `/move` 409s it via `groupedMemberError`.
 */
export function isInboxWaiting(card: Card): boolean {
  return (
    card.column === "inbox" &&
    card.groupId == null &&
    card.inboxDismissedAt == null
  );
}

export function isInboxDismissed(card: Card): boolean {
  return (
    card.column === "inbox" &&
    card.groupId == null &&
    card.inboxDismissedAt != null
  );
}

export function inboxWaitingCount(cards: readonly Card[]): number {
  return cards.filter(isInboxWaiting).length;
}
