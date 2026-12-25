import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";
void test("queue routes require a user and repeat edits and removals safely", async (t) => {
  const env = isolateEnv();
  t.after(() => env.cleanup());

  const { queueRouter } = await import("./chat-queue.controller.js");
  const { store } = await import("../../store/board.store.js");
  await store.load();
  const id = randomUUID(),
    ownerId = randomUUID();
  store.messageQueue().addMessage({
    id,
    ownerId,
    sessionId: ownerId,
    text: "one",
    files: [],
    state: "waiting",
    system: false,
  });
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
  assert.equal((await request("GET", "/" + id, undefined, false)).status, 403);
  assert.equal((await request("GET", "/" + randomUUID())).status, 404);
  assert.deepEqual((await request("GET", "/" + id)).body, { state: "waiting" });
  const permissionMode = "skip";
  assert.equal(
    (await request("PATCH", "/" + id, { text: "edit", rev: 1, permissionMode }))
      .status,
    400,
  );
  assert.equal(
    (await request("POST", "/" + id + "/send", { rev: 1, permissionMode }))
      .status,
    400,
  );
  assert.equal(
    (
      await request("POST", "/release", {
        sessionId: ownerId,
        holdId: randomUUID(),
        permissionMode,
      })
    ).status,
    400,
  );
  const list = "?owner=" + ownerId;
  assert.equal((await request("GET", list, undefined, false)).status, 403);
  assert.equal((await request("GET", list)).status, 200);
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await request("PATCH", "/" + id, { text: "two", rev: 1 })).status,
      200,
    );
  assert.equal(
    (await request("PATCH", "/" + id, { text: "three", rev: 1 })).status,
    409,
  );
  for (let i = 0; i < 2; i++)
    assert.equal((await request("DELETE", "/" + id)).status, 200);
  assert.equal(
    (await request("POST", "/" + id + "/send", { rev: 1 })).status,
    409,
  );

  for (const [method, path] of [
    ["PATCH", "/" + id],
    ["DELETE", "/" + id],
    ["POST", "/" + id + "/send"],
    ["POST", "/release"],
  ]) {
    assert.equal((await request(method, path, {}, false)).status, 403);
  }
  assert.deepEqual(
    (await request("PATCH", "/" + id, { text: "new", rev: 1 })).body,
    { error: "row-gone", state: "removed" },
  );
  assert.deepEqual((await request("GET", list)).body, { rows: [] });
  assert.deepEqual((await request("GET", "/" + id)).body, { state: "removed" });
  const sent = randomUUID();
  store.messageQueue().addMessage({
    id: sent,
    ownerId,
    sessionId: ownerId,
    state: "sending",
    text: "sent",
    files: [],
    system: false,
  });
  assert.deepEqual((await request("DELETE", "/" + sent)).body, {
    error: "row-sent",
  });
  assert.deepEqual(
    (await request("POST", "/" + sent + "/send", { rev: 1 })).body,
    { state: "sending" },
  );
  assert.equal(
    (
      await request("POST", "/release", {
        sessionId: ownerId,
        holdId: randomUUID(),
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("POST", "/release", { sessionId: ownerId, holdId: "bad" }))
      .status,
    400,
  );
  store.messageQueue().finishTurn(ownerId);
  assert.deepEqual((await request("GET", "/" + sent)).body, {
    state: "delivered",
  });
});
