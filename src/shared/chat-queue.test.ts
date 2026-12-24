import test from "node:test";
import assert from "node:assert/strict";
import { queueKinds, showsQueue } from "./chat-queue.js";

void test("only enabled session kinds show the queue", (t) => {
  assert.equal(queueKinds.size, 0);
  assert.equal(showsQueue("chat:one"), false);
  queueKinds.add("chat");
  t.after(() => {
    queueKinds.delete("chat");
  });
  assert.equal(showsQueue("chat:one"), true);
  assert.equal(showsQueue("review:one"), false);
  assert.equal(showsQueue("one"), false);
  assert.equal(showsQueue("chatty:one"), false);
});
