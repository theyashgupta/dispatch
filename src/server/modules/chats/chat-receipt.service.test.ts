import fsp from "node:fs/promises";
import { randomUUID } from "node:crypto";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { store } = await import("../../store/board.store.js");
await store.load();
const queue = await import("../chat-queue/index.js");
const chats = await import("./chat-stream.service.js");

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

void test("a receipt during worktree validation distinguishes still storing from row gone", async (t) => {
  const ownerId = await createChat(),
    id = randomUUID();
  const { queueRouter } = queue;
  const request = (method: string, path: string, body?: unknown, user = true) =>
    new Promise<{ status: number; body: unknown }>((resolve, reject) => {
      const req = {
        method,
        url: "/queue" + path,
        headers: user ? { "sec-fetch-site": "same-origin" } : {},
        body,
        query: { owner: ownerId },
      };
      const res = {
        statusCode: 200,
        status(code: number) {
          this.statusCode = code;
          return this;
        },
        json(data: unknown) {
          resolve({ status: this.statusCode, body: data });
        },
      };
      queueRouter(req as never, res as never, reject);
    });
  queue.setQueuePort({
    running: () => true,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
  });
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
  const saving = chats.sendChatInput(ownerId, "test", [], false, { id });
  await entered;
  try {
    assert.deepEqual(await request("GET", "/" + id), {
      status: 409,
      body: { error: "still-storing" },
    });
  } finally {
    resume();
  }
  assert.equal(await saving, "waiting");
  assert.deepEqual(await request("GET", "/" + id), {
    status: 200,
    body: { state: "waiting" },
  });
  await queue.withMessageStorage(id, () => Promise.resolve());
});
