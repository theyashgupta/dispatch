import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachmentsToRestore,
  isStopKey,
  mergeRestore,
} from "./composer-stop.js";

const key = (over: Partial<Parameters<typeof isStopKey>[0]> = {}) => ({
  key: "Escape",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  isComposing: false,
  defaultPrevented: false,
  ...over,
});

test("Escape stops, also over a selection", () => {
  assert.equal(isStopKey(key(), false), true);
  assert.equal(isStopKey(key(), true), true);
});

test("Ctrl+C stops only with no selection and no meta key", () => {
  const ctrlC = key({ key: "c", ctrlKey: true });
  assert.equal(isStopKey(ctrlC, false), true);
  assert.equal(isStopKey(key({ key: "C", ctrlKey: true }), false), true);
  assert.equal(isStopKey(ctrlC, true), false);
  assert.equal(isStopKey({ ...ctrlC, metaKey: true }, false), false);
});

test("Cmd+C and a plain c never stop", () => {
  assert.equal(isStopKey(key({ key: "c", metaKey: true }), false), false);
  assert.equal(isStopKey(key({ key: "c" }), false), false);
});

test("a composing or already handled key never stops", () => {
  assert.equal(isStopKey(key({ isComposing: true }), false), false);
  assert.equal(isStopKey(key({ defaultPrevented: true }), false), false);
});

test("mergeRestore puts the given back text before the draft on a new line", () => {
  assert.equal(mergeRestore("one", "two"), "one\ntwo");
  assert.equal(mergeRestore("one\nqueued", ""), "one\nqueued");
});

test("the attachments of the last send come back only when the text starts with the sent text", () => {
  const last = { text: "look", items: [1, 2] };
  assert.deepEqual(attachmentsToRestore("look\nqueued", last), [1, 2]);
  assert.deepEqual(attachmentsToRestore("other", last), []);
  assert.deepEqual(attachmentsToRestore("look", null), []);
  assert.deepEqual(attachmentsToRestore("x", { text: "", items: [1] }), []);
});

test("the attachments match on an exact line boundary", () => {
  const last = { text: "ok", items: [1] };
  assert.deepEqual(attachmentsToRestore("okay then", last), []);
  assert.deepEqual(attachmentsToRestore("ok", last), [1]);
  assert.deepEqual(attachmentsToRestore("ok\nqueued", last), [1]);
});
