import test from "node:test";
import assert from "node:assert/strict";
import { queueKinds, showsQueue } from "./chat-queue.js";

void test("only enabled session kinds show the queue", () => {
  assert.deepEqual([...queueKinds], ["chat"]);
  assert.equal(showsQueue("chat:one"), true);
  assert.equal(showsQueue("review:one"), false);
  assert.equal(showsQueue("one"), false);
  assert.equal(showsQueue("chatty:one"), false);
});
