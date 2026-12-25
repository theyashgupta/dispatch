import fsp from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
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
  const empty = randomUUID();
  await chats.insertChat({
    ...chats.requireChat(id),
    id: empty,
    firstSendFailed: { text: "", notice: "files" },
  });
  (await chats.startChats())();
  assert.equal(row(empty), undefined);
  assert.equal(store.getChat(empty)?.firstSendFailed, undefined);
  await chats.removeChat(empty);
  assert.equal(row(id)?.state, "failed");
  assert.equal(row(id)?.text, "original");
  (await chats.startChats())();
  assert.deepEqual(store.getChat(id)?.firstSendFailed, firstSendFailed);
  queue.storeFailedFirst(id, chats.chatKey(id), "other");
  await assert.rejects(
    chats.sendChatInput(id, "!invalid", [], false, { id: randomUUID() }),
  );
  assert.equal(queue.failedFirstText(id), "original");
  const saved = row(id);
  assert.ok(saved);
  records.save({ ...saved, state: "removed", text: "" });
  assert.equal(store.getChat(id)?.firstSendFailed, undefined);
  await chats.changeChat(id, (chat) => {
    chat.title = "changed";
  });
  assert.equal(store.getChat(id)?.firstSendFailed, undefined);
  await chats.removeChat(id);
});

async function createChat() {
  const id = randomUUID(),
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
    worktree: { repo: env.root, branch: "test" },
  });
  return id;
}

void test("failed boot cleanup does not mask chat removal or a missing review", async () => {
  const { BOARD_DB_PATH } = await import("../../store/board-db.js");
  const { getReview } =
    await import("../../services/orchestration/pr-review-session.js");
  const db = new DatabaseSync(BOARD_DB_PATH);
  const id = await createChat(),
    key = chats.chatKey(id),
    receipt = randomUUID();
  queue.holdMessages(id, key, receipt, false);
  queue.addMessage({
    ownerId: "other",
    sessionId: "review:other",
    id: randomUUID(),
    state: "waiting",
    system: false,
    text: "old",
    files: [],
  });
  db.exec(
    "CREATE TRIGGER reject_sweep BEFORE DELETE ON queued_messages BEGIN SELECT RAISE(ABORT,'delete failed'); END",
  );
  try {
    queue.sweepQueue();
    await chats.removeChat(id);
    assert.throws(() => chats.requireChat(id), /unknown-chat/);
    await assert.rejects(getReview("org__repo__1"), /not-found/);
  } finally {
    db.exec("DROP TRIGGER reject_sweep");
    db.close();
  }
  assert.equal(queue.knownMessage(receipt, key), undefined);
});

void test("Stop during chat worktree validation holds the incoming send", async (t) => {
  const id = await createChat(),
    key = chats.chatKey(id);
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID(),
    h = randomUUID();
  queue.setQueuePort({
    running: () => true,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
  });
  const send = (message: string) =>
    chats.sendChatInput(id, message, [], false, { id: message });
  await send(a);
  await send(b);
  let enter!: () => void, resume!: () => void;
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const stat = fsp.stat;
  t.mock.method(
    fsp,
    "stat",
    async (path: string) => {
      enter();
      await ready;
      return stat(path);
    },
    { times: 1 },
  );
  const saving = send(c);
  await entered;
  queue.holdMessages(id, key, h, true);
  resume();
  assert.equal(await saving, "held");
  for (const message of [a, b, c]) {
    assert.equal(row(message)?.state, "held");
    assert.equal(row(message)?.holdId, h);
  }
  await chats.removeChat(id);
});

void test("a waiting message blocks a permission change without a live turn", async () => {
  const id = await createChat();
  queue.addMessage({
    ownerId: id,
    sessionId: chats.chatKey(id),
    id: randomUUID(),
    state: "waiting",
    system: false,
    text: "next",
    files: [],
  });
  try {
    await assert.rejects(chats.setChatPermissionMode(id, "auto"), {
      code: "messages-waiting",
      status: 409,
    });
    assert.equal(chats.requireChat(id).permissionMode, "ask");
  } finally {
    await chats.removeChat(id);
  }
});
