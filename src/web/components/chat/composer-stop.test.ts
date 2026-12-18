import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachmentsToRestore,
  isStopKey,
  mergeRestore,
  stopKeyAction,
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

test("a matching first message restores the last send’s attachments", () => {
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

const ctx = (over: Partial<Parameters<typeof stopKeyAction>[1]> = {}) => ({
  running: true,
  msSinceStop: Infinity,
  hasSelection: false,
  requestOpen: false,
  menuOpen: false,
  fromTextarea: true,
  ...over,
});

test("a stop key right after a stop is swallowed, running or not", () => {
  assert.equal(
    stopKeyAction(key(), ctx({ running: false, msSinceStop: 50 })),
    "swallow",
  );
  assert.equal(stopKeyAction(key(), ctx({ msSinceStop: 50 })), "swallow");
});

test("a stop key long after a stop on an idle chat passes", () => {
  assert.equal(
    stopKeyAction(key(), ctx({ running: false, msSinceStop: 3000 })),
    "pass",
  );
});

test("a stop key on a running turn with no recent stop stops", () => {
  assert.equal(stopKeyAction(key(), ctx()), "stop");
});

test("Ctrl+C with a selection and Escape with a request open pass", () => {
  const ctrlC = key({ key: "c", ctrlKey: true });
  assert.equal(stopKeyAction(ctrlC, ctx({ hasSelection: true })), "pass");
  assert.equal(
    stopKeyAction(ctrlC, ctx({ hasSelection: true, msSinceStop: 50 })),
    "pass",
  );
  assert.equal(stopKeyAction(key(), ctx({ requestOpen: true })), "pass");
  assert.equal(stopKeyAction(ctrlC, ctx({ requestOpen: true })), "stop");
});

test("an empty restore returns a file-only send without changing the draft", () => {
  const last = { text: "", items: ["photo"] };
  assert.deepEqual(attachmentsToRestore("", last), last.items);
  assert.deepEqual(attachmentsToRestore("first\n", last), []);
  assert.deepEqual(attachmentsToRestore(null, last), []);
  assert.deepEqual(attachmentsToRestore("", { ...last, text: "other" }), []);
  assert.equal(mergeRestore("", "draft"), "draft");
});

test("the last dropped message restores its attachments at a line boundary", () => {
  const last = { text: "last\nmessage", items: ["notes"] };
  assert.deepEqual(
    attachmentsToRestore("first\nlast\nmessage", last),
    last.items,
  );
  assert.deepEqual(attachmentsToRestore("first last\nmessage", last), []);
  assert.deepEqual(attachmentsToRestore(null, last), []);
});

test("an open command menu keeps Escape and Ctrl+C during a running turn", () => {
  const menu = ctx({ menuOpen: true });
  assert.equal(stopKeyAction(key(), menu), "pass");
  assert.equal(stopKeyAction(key({ key: "c", ctrlKey: true }), menu), "pass");
});

test("an open command menu leaves stop keys in the message list alone", () => {
  const list = ctx({ menuOpen: true, fromTextarea: false });
  assert.equal(stopKeyAction(key(), list), "stop");
  assert.equal(stopKeyAction(key({ key: "c", ctrlKey: true }), list), "stop");
});
