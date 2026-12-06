import { hideDisabledSlack } from "./hide-disabled-slack.js";
import type { Item } from "./types.js";

/** Whether an item is still open: neither done nor dismissed. */
export function isOpenItem(item: Item): boolean {
  return item.state !== "done" && item.state !== "dismissed";
}

/**
 * Whether an item is an open Slack item that needs a session.
 *
 * @remarks Linear reaches the Inbox as cards; GitHub, Calendar and Meeting items stay on their own pages.
 */
export function isInboxItem(item: Item): boolean {
  return (
    item.source === "slack" &&
    item.meta.needsSession === "true" &&
    isOpenItem(item)
  );
}

/** The items the Inbox, its badge and Today list: Slack items that need a session, Slack hidden while it is off. */
export function inboxFeed(
  items: readonly Item[],
  enabledSources: readonly string[],
): Item[] {
  return hideDisabledSlack(items.filter(isInboxItem), enabledSources);
}

/** The items the Inbox lists under Dismissed: items with state dismissed, Slack hidden while it is off. */
export function dismissedFeed(
  items: readonly Item[],
  enabledSources: readonly string[],
): Item[] {
  return hideDisabledSlack(
    items.filter((item) => item.state === "dismissed"),
    enabledSources,
  );
}
