import type { Item } from "./types.js";

export function isOpenItem(item: Item): boolean {
  return item.state !== "done" && item.state !== "dismissed";
}

export function dismissedFeed(items: readonly Item[]): Item[] {
  return items.filter((item) => item.state === "dismissed");
}
