import assert from "node:assert/strict";
import { test } from "node:test";
import { promptHistory, stepHistory } from "./composer-history.js";

const user = (text: string, id = text) => ({
  type: "user" as const,
  text,
  id,
  seq: 1,
});
const entries = promptHistory([user("first"), user("last")]);
const up = {
  key: "ArrowUp",
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
};
const down = { ...up, key: "ArrowDown" };
const box = { value: "", selectionStart: 0, selectionEnd: 0 };

test("only neighbouring user prompts collapse after removing image and file context", () => {
  assert.deepEqual(
    promptHistory([
      user("first"),
      { ...user("answer"), type: "assistant" },
      { ...user("child"), parent: "p" },
      user("[image]"),
      user("Attached files: /tmp/file"),
      user("first\n\nAttached files: a, b", "again"),
      user("last Attached files: /tmp/a", "second"),
      user("first"),
    ]),
    [
      { id: "first", text: "first" },
      { id: "second", text: "last" },
      { id: "again", text: "first" },
    ],
  );
});

test("recall starts at the newest, stops at the oldest and exits to the draft", () => {
  const draft = { ...box, value: "draft" };
  assert.equal(stepHistory([], null, up, draft, false), undefined);
  assert.equal(stepHistory(entries, null, down, draft, false), undefined);
  const latest = stepHistory(entries, null, up, draft, false);
  assert.deepEqual(latest, entries[0]);
  assert.deepEqual(
    stepHistory(entries, entries[0], up, box, false),
    entries[1],
  );
  assert.equal(stepHistory(entries, entries[1], up, box, false), undefined);
  assert.deepEqual(stepHistory(entries, entries[1], down, box, false), latest);
  assert.equal(stepHistory(entries, entries[0], down, box, false), null);
  const long = "a".repeat(20000);
  assert.equal(
    stepHistory(promptHistory([user(long)]), null, up, box, false)?.text,
    long,
  );
});

test("only unmodified arrows at line boundaries browse history", () => {
  for (const flag of [
    "shiftKey",
    "ctrlKey",
    "altKey",
    "metaKey",
    "isComposing",
  ]) {
    assert.equal(
      stepHistory(entries, null, { ...up, [flag]: true }, box, false),
      undefined,
    );
  }
  assert.equal(stepHistory(entries, null, up, box, true), undefined);
  assert.equal(
    stepHistory(
      entries,
      null,
      up,
      { ...box, value: "abc", selectionEnd: 1 },
      false,
    ),
    undefined,
  );
  const line = (i: number) => ({
    value: "a\nb\nc",
    selectionStart: i,
    selectionEnd: i,
  });
  assert.equal(stepHistory(entries, null, up, line(2), false), undefined);
  assert.equal(
    stepHistory(entries, entries[0], down, line(3), false),
    undefined,
  );
  assert.equal(stepHistory(entries, entries[0], down, line(4), false), null);
  assert.deepEqual(stepHistory(entries, null, up, line(1), false), entries[0]);
});

test("wrapped rows keep native moves until the caret reaches the visual edge", () => {
  const paragraph = {
    value: "word ".repeat(50),
    selectionStart: 100,
    selectionEnd: 100,
  };
  assert.equal(
    stepHistory(entries, null, up, paragraph, false, () => false),
    undefined,
  );
  assert.equal(
    stepHistory(entries, entries[0], down, paragraph, false, () => false),
    undefined,
  );
});

test("Down leaves a recall even when no history remains", () => {
  assert.equal(stepHistory([], entries[0], down, box, false), null);
  assert.equal(stepHistory([], null, down, box, false), undefined);
});
