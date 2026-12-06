import type { Item } from "./types.js";

/** Whether an item is still open: neither done nor dismissed. */
export function isOpenItem(item: Item): boolean {
  return item.state !== "done" && item.state !== "dismissed";
}

/** The items the Inbox lists under Dismissed: items with state dismissed. */
export function dismissedFeed(items: readonly Item[]): Item[] {
  return items.filter((item) => item.state === "dismissed");
}
