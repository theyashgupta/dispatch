import type { Item } from "./types.js";
import type { InboxRowModel } from "./item-actions.js";

const ACRONYMS: Record<string, string> = { pr: "PR", ci: "CI", dm: "DM" };

export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function humanizeType(type: string): string {
  return capitalize(
    type
      .split(/[_\s-]+/)
      .filter(Boolean)
      .map((w) => ACRONYMS[w] ?? w)
      .join(" "),
  );
}

export function itemRow(item: Item): InboxRowModel {
  return {
    kind: "item",
    id: item.id,
    source: item.source,
    title: item.title,
    snippet: item.snippet,
    priority: item.priority,
    time: item.createdAt,
    unread: item.state === "unread",
    url: item.url,
    typeLabel: humanizeType(item.type),
    item,
  };
}
