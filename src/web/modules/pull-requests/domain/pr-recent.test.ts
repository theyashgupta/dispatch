import assert from "node:assert/strict";
import { test } from "node:test";
import { addRecentPr, parseRecentPrs, removeRecentPr } from "./pr-recent.js";

const first = { owner: "Org", name: "App", number: 1 };
const reopened = { owner: "org", name: "APP", number: 1 };
const second = { ...first, number: 2 };

test("reopening moves a target to the front without changing the old list", () => {
  const old = [second, first];
  assert.deepEqual(addRecentPr(old, reopened), [reopened, second]);
  assert.deepEqual(old, [second, first]);
});

test("removal ignores case but keeps another repository or number", () => {
  const other = { ...first, name: "lib" };
  assert.deepEqual(removeRecentPr([first, other, second], reopened), [
    other,
    second,
  ]);
});

test("adding and restoring keep the newest ten unique targets", () => {
  const entries = Array.from({ length: 11 }, (_, i) => ({
    ...first,
    number: i + 1,
  }));
  const ten = entries.slice(0, 10);
  assert.deepEqual(addRecentPr(entries.slice(1), first), ten);
  assert.deepEqual(parseRecentPrs([first, reopened, ...entries]), ten);
});

test("storage recovery skips malformed entries and discards extra fields", () => {
  for (const raw of [undefined, null, "{", {}, 1]) {
    assert.deepEqual(parseRecentPrs(raw), []);
  }
  const stored = [
    null,
    {},
    { ...first, owner: ".." },
    { ...first, name: "a/b" },
    { ...first, number: "1" },
    { ...first, number: 1.5 },
    { ...first, number: -1 },
    { ...first, url: "https://example.org" },
  ];
  assert.deepEqual(parseRecentPrs(stored), [first]);
});
