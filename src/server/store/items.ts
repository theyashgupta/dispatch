import { isOpenItem } from "../../shared/feed-items.js";
import {
  ITEM_DESCRIPTION_MAX,
  ITEM_TITLE_MAX,
} from "../../shared/orchestrator-limits.js";
import type {
  BoardKey,
  Card,
  Item,
  SettableItemState,
  SourceKind,
} from "../../shared/types.js";

export { ITEM_DESCRIPTION_MAX, ITEM_TITLE_MAX };

export interface ItemUpsertOptions {
  source: string;
  kind: SourceKind;
  partial: boolean;
  now: string;
}

export interface ItemUpsertResult {
  upserts: Item[];
  counts: { inserted: number; updated: number; resolved: number };
}

const INTERNAL_META_KEYS = new Set(["authorAvatar"]);

/** Present an expired snooze as unread. See docs/adr/item-state.md. */
export function wakeItem(item: Item, now: string): Item {
  if (item.state !== "snoozed") return item;
  if (item.snoozedUntil !== undefined && item.snoozedUntil > now) return item;
  return withState(item, "unread");
}

/** A copy of the item in a non-snoozed state. See docs/adr/item-state.md. */
export function withState(item: Item, state: SettableItemState): Item {
  const next: Item = { ...item, state };
  delete next.snoozedUntil;
  delete next.autoResolved;
  return next;
}

/** Compute the rows one source poll changes. See docs/adr/item-state.md. */
export function applyItemUpserts(
  existing: ReadonlyMap<string, Item>,
  incoming: readonly Item[],
  opts: ItemUpsertOptions,
): ItemUpsertResult {
  const upserts: Item[] = [];
  const counts = { inserted: 0, updated: 0, resolved: 0 };
  const latest = new Map(incoming.map((i) => [i.id, i]));
  for (const next of latest.values()) {
    const prior = existing.get(next.id);
    if (prior?.meta.prState === "merged") continue;
    if (!prior) {
      const fresh: Item = { ...next };
      delete fresh.cardId;
      upserts.push(fresh);
      counts.inserted += 1;
      continue;
    }
    const woken = wakeItem(prior, opts.now);
    const kept =
      woken.autoResolved === true ? withState(woken, "unread") : woken;
    const merged: Item = {
      ...kept,
      type: next.type,
      title: next.title,
      snippet: next.snippet,
      url: next.url,
      priority: next.priority,
      createdAt: next.createdAt,
      meta:
        opts.kind === "snapshot"
          ? { ...next.meta }
          : { ...kept.meta, ...next.meta },
    };
    if (JSON.stringify(merged) === JSON.stringify(prior)) continue;
    upserts.push(merged);
    counts.updated += 1;
  }
  if (opts.kind === "snapshot" && !opts.partial) {
    for (const item of existing.values()) {
      if (item.source !== opts.source || latest.has(item.id)) continue;
      if (!isOpenItem(item)) continue;
      upserts.push({ ...withState(item, "done"), autoResolved: true });
      counts.resolved += 1;
    }
  }
  return { upserts, counts };
}

/**
 * The wire copy of an item.
 *
 * @remarks Every field named, so a future field stays off the wire until listed.
 */
export function redactItem(item: Item): Item {
  return {
    id: item.id,
    source: item.source,
    type: item.type,
    title: item.title,
    snippet: item.snippet,
    ...(item.url !== undefined ? { url: item.url } : {}),
    createdAt: item.createdAt,
    priority: item.priority,
    state: item.state,
    ...(item.snoozedUntil !== undefined
      ? { snoozedUntil: item.snoozedUntil }
      : {}),
    meta: { ...item.meta },
    ...(item.cardId !== undefined ? { cardId: item.cardId } : {}),
  };
}

/** Build the local Inbox card a promoted item becomes. See docs/adr/item-state.md. */
export function buildPromotedCard(
  item: Item,
  boardKey: BoardKey,
  identifier: string,
  now: string,
  context?: string,
): Card {
  const parts = [item.snippet.trim()];
  if (item.url !== undefined) parts.push(`Source: ${item.url}`);
  const metaLines = Object.entries(item.meta)
    .filter(([k]) => !INTERNAL_META_KEYS.has(k))
    .map(([k, v]) => `- ${k}: ${v}`);
  if (metaLines.length > 0) parts.push(metaLines.join("\n"));
  const tail = context?.trim() ? `\n\n## Context\n\n${context.trim()}` : "";
  const head = parts
    .filter((p) => p !== "")
    .join("\n\n")
    .slice(0, ITEM_DESCRIPTION_MAX - tail.length);
  const description = (
    tail && head === "" ? tail.trimStart() : head + tail
  ).replace(/DISPATCH_STATUS:/gi, "DISPATCH-STATUS:");
  return {
    id: identifier,
    boardKey,
    issueId: item.id,
    identifier,
    title: item.title.trim().slice(0, ITEM_TITLE_MAX),
    description: description === "" ? null : description,
    priority: 0,
    column: "inbox",
    updatedAt: now,
    source: "local",
  };
}
