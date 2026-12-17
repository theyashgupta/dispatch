import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addRecentPr,
  parseRecentPrs,
  refreshRecentPr,
  removeRecentPr,
} from "./pr-recent.js";

const first = {
  owner: "Org",
  name: "App",
  number: 1,
  title: "Fix tabs",
  author: "amy",
  githubState: "closed",
} as const;
const reopened = {
  ...first,
  owner: "org",
  name: "APP",
  title: "Updated title",
  githubState: "open",
} as const;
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

test("a reload retains only the opened row identity and display data", () => {
  for (const githubState of ["open", "closed", "merged"] as const) {
    const entry = { ...first, githubState };
    const row = { ...entry, unread: true, url: "https://example.org" };
    const saved = addRecentPr([], row);
    assert.deepEqual(saved, [entry]);
    const restored = parseRecentPrs(JSON.parse(JSON.stringify(saved)));
    assert.deepEqual(restored, [entry]);
  }
});

test("legacy and partially corrupt entries recover each field independently", () => {
  const target = { owner: "Org", name: "App", number: 1 };
  const fallback = {
    ...target,
    title: "Org/App#1",
    author: "",
    githubState: "open",
  };
  assert.deepEqual(parseRecentPrs([target]), [fallback]);
  const partial = { ...target, title: "Known", author: 4, githubState: 0 };
  const expected = { ...fallback, title: "Known" };
  assert.deepEqual(parseRecentPrs([partial]), [expected]);
  assert.deepEqual(parseRecentPrs([{ ...first, title: "  " }]), [
    { ...first, title: fallback.title },
  ]);
});

test("fresh detail updates a saved entry in place without restoring a removal", () => {
  const saved = [second, first];
  const detail = { title: "New", author: "max", state: "merged" } as const;
  const updated = refreshRecentPr(saved, first, detail);
  assert.deepEqual(updated, [
    second,
    { ...first, title: "New", author: "max", githubState: "merged" },
  ]);
  assert.equal(refreshRecentPr(updated, first, detail), updated);
  assert.equal(refreshRecentPr(saved, { ...first, number: 3 }, detail), saved);
});
