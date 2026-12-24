import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { store } = await import("../../store/board.store.js");
await store.load();
const records = store.messageQueue().records;
assert.ok(records);
const row = (id: string) => records.find(id);
const queue = await import("../chat-queue/index.js");
const chats = await import("./chat-stream.service.js");

void test("chat deletion removes its queue and receipts", async () => {
  const id = randomUUID(),
    key = chats.chatKey(id),
    receipt = randomUUID(),
    now = new Date().toISOString();
  await chats.insertChat({
    id,
    folder: env.root,
    title: "test",
    scratch: false,
    state: "idle",
    turnLost: false,
    cost: 0,
    permissionMode: "ask",
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  queue.holdMessages(id, key, receipt, false);
  await chats.removeChat(id);
  assert.equal(row(receipt), undefined);
});

void test("a rejected id retry leaves the original failed first send alone", async () => {
  const id = randomUUID(),
    now = new Date().toISOString(),
    firstSendFailed = { text: "original", notice: "retry" };
  await chats.insertChat({
    id,
    folder: env.root,
    title: "test",
    scratch: false,
    state: "idle",
    turnLost: false,
    cost: 0,
    permissionMode: "ask",
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
    firstSendFailed,
  });
  await assert.rejects(
    chats.sendChatInput(id, "!invalid", [], false, { id: randomUUID() }),
  );
  assert.deepEqual(chats.requireChat(id).firstSendFailed, firstSendFailed);
  await chats.removeChat(id);
});
