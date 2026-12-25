import test from "node:test";
import assert from "node:assert/strict";
import {
  queueKinds,
  queueTimeline,
  showsQueue,
  type QueueRow,
} from "./chat-queue.js";

void test("only enabled session kinds show the queue", () => {
  assert.deepEqual([...queueKinds], ["chat", "card", "review"]);
  assert.equal(showsQueue("chat:one"), true);
  assert.equal(showsQueue("review:one"), true);
  assert.equal(showsQueue("one"), true);
  assert.equal(showsQueue("chatty:one"), false);
});

void test("another session's waiting row stays out of the active transcript", () => {
  const row: QueueRow = {
    ownerId: "card",
    sessionId: "old",
    id: "message",
    text: "old draft",
    files: [],
    position: 1,
    state: "waiting",
    rev: 1,
    reason: null,
    holdId: null,
  };
  const view = queueTimeline([row], [], undefined, false, [row], [], "new");
  assert.deepEqual(view.events, []);
  assert.deepEqual(view.rows, [row]);
  assert.equal(view.starting, false);
  assert.deepEqual(view.claim, []);
});
