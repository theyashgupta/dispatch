import assert from "node:assert/strict";
import { test } from "node:test";
import { dismissedFeed, isOpenItem } from "./feed-items.js";
import type { Item } from "./types.js";

const item = (source: string, state: Item["state"] = "unread"): Item => ({
  id: `${source}:${state}`,
  source,
  type: "mention",
  title: source,
  snippet: "",
  createdAt: "2026-09-25T00:00:00Z",
  priority: 50,
  state,
  meta: {},
});

const ids = (list: Item[]) => list.map((i) => i.id);

test("isOpenItem is false for done and dismissed and true for every other state", () => {
  const states: Item["state"][] = ["unread", "read", "snoozed"];
  for (const state of states) {
    assert.equal(isOpenItem(item("github", state)), true, state);
  }
  assert.equal(isOpenItem(item("github", "done")), false);
  assert.equal(isOpenItem(item("github", "dismissed")), false);
});

test("dismissedFeed keeps only dismissed items of every source", () => {
  const items = [
    item("meeting", "dismissed"),
    item("github", "dismissed"),
    item("github", "unread"),
    item("calendar", "done"),
  ];
  assert.deepEqual(ids(dismissedFeed(items)), [
    "meeting:dismissed",
    "github:dismissed",
  ]);
});

test("dismissedFeed does not mutate the input list", () => {
  const items = [item("github", "dismissed"), item("github")];
  dismissedFeed(items);
  assert.equal(items.length, 2);
});
