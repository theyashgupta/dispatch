import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import express from "express";
import type { QueueRow } from "../../shared/chat-queue.js";
import { isolateEnv } from "../test-support/fixtures.js";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { mountApi } = await import("./index.js");
const { apiRouter } = await import("../routes/index.js");
const { httpErrorHandler } = await import("../shared/http/index.js");
const { setBoardRepository } = await import("../store/board-repository.js");
const { openBoardDb } = await import("../store/board-db.js");
const { setQueuePort, deleteQueue, endMessage } =
  await import("../modules/chat-queue/index.js");
const { streamSendInput } =
  await import("../services/orchestration/session-input.js");
const app = express();
mountApi(app, apiRouter);
app.use(httpErrorHandler);

function get(url: string) {
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = "/api/" + url;
  req.headers = { "sec-fetch-site": "same-origin" };
  const res = new ServerResponse(req);
  return new Promise<{ status: number; body: Buffer }>((resolve) => {
    res.end = (chunk?: unknown) => {
      const body = Buffer.isBuffer(chunk)
        ? chunk
        : Buffer.from(typeof chunk === "string" ? chunk : "");
      resolve({ status: res.statusCode, body });
      return res;
    };
    app(req, res);
  });
}

test("queued uploads use the same public ids after delivery and become inaccessible on session deletion", async () => {
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  setQueuePort({
    running: () => true,
    check() {},
    pump() {},
    prepare: () => Promise.resolve(),
  });
  const target = {
    sessionId: "chat:one",
    ownerId: "one",
    provider: "claude",
    root: env.root,
  };
  const jpeg = Buffer.from([255, 216, 255, 224]);
  const webp = Buffer.from("RIFF1234WEBP");
  const uploads = [
    { name: "photo.jpg", data: jpeg.toString("base64") },
    { name: "tile.webp", data: webp.toString("base64") },
    { name: "drawing.svg", data: Buffer.from("<svg/>").toString("base64") },
  ];
  const id = randomUUID();
  await streamSendInput(target, "caption", uploads, () => {}, { id });
  const response = await get("queue?owner=one");
  assert.equal(response.status, 200);
  const { rows } = JSON.parse(response.body.toString()) as { rows: QueueRow[] };
  assert.equal(rows[0].text, "caption");
  const urls = rows[0].files.map((file) => {
    assert.ok(file.id);
    assert.deepEqual(Object.keys(file).sort(), [
      "id",
      "kind",
      "mime",
      "name",
      "size",
    ]);
    return "chat-attachments/chat%3Aone/" + file.id;
  });
  assert.equal(endMessage(target.sessionId, null, id), true);
  assert.equal(endMessage(target.sessionId, id), true);
  assert.deepEqual(await get(urls[0]), { status: 200, body: jpeg });
  assert.deepEqual(await get(urls[1]), { status: 200, body: webp });
  assert.equal((await get(urls[2])).status, 404);
  assert.equal(deleteQueue(target.sessionId), true);
  assert.equal((await get(urls[0])).status, 404);
});
