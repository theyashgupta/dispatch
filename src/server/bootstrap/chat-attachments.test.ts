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

function request(
  url: string,
  bytes?: Buffer,
  headers: Record<string, string | undefined> = {},
  chunks?: Buffer[],
  onPause?: (remaining: number) => void,
) {
  const req = new IncomingMessage(new Socket());
  req.method = bytes
    ? "POST"
    : url.startsWith("chat-uploads/")
      ? "DELETE"
      : "GET";
  req.url = "/api/" + url;
  req.headers = { "sec-fetch-site": "same-origin" };
  if (!bytes) Object.assign(req.headers, headers);
  if (bytes) {
    req.headers["content-type"] = "application/octet-stream";
    req.headers["content-length"] = String(bytes.length);
    Object.assign(req.headers, headers);
    for (const chunk of chunks ?? [bytes]) req.push(chunk);
    req.push(null);
    req.complete = true;
  }
  if (onPause) req.on("pause", () => onPause(req.readableLength));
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

const uploadUrl = "chat-uploads?name=notes.txt";
const chunked = { "content-length": undefined, "transfer-encoding": "chunked" };

test("S1 the real upload mount refuses remote, foreign origin and cross-site writes", async () => {
  const bytes = Buffer.from("blocked");
  for (const headers of [
    { host: "remote.example" },
    { host: "localhost", origin: "https://remote.example" },
  ])
    assert.equal((await request(uploadUrl, bytes, headers)).status, 401);
  for (const site of ["cross-site", "same-site", undefined])
    assert.equal(
      (await request(uploadUrl, bytes, { "sec-fetch-site": site })).status,
      403,
    );
});

test("S2 declared and chunked bodies are limited before staging", async () => {
  const mib = 1024 * 1024;
  const block = Buffer.alloc(mib);
  const image = Buffer.from("GIF89a......");
  assert.equal(
    (
      await request(uploadUrl, block, {
        "content-length": String(50 * mib + 1),
      })
    ).status,
    413,
  );
  assert.equal(
    (
      await request(uploadUrl, image, {
        "content-length": String(10 * mib + 1),
      })
    ).status,
    413,
  );
  for (const [header, count] of [
    [image, 10],
    [Buffer.from("unknown file"), 50],
  ] as const) {
    const chunks = [
      header.subarray(0, 2),
      header.subarray(2),
      ...Array.from({ length: count }, () => block),
    ];
    let unread = 0;
    chunks.push(block);
    const reply = await request(
      uploadUrl,
      block,
      chunked,
      chunks,
      (remaining) => {
        unread = Math.max(unread, remaining);
      },
    );
    assert.equal(reply.status, 413);
    assert.ok(unread >= mib, "the raw parser stopped before the last chunk");
  }
});

test("S6 byte signatures override the declared media type and extension", async () => {
  const image = await request(uploadUrl, Buffer.from("GIF89a"), {
    "content-type": "application/json",
  });
  assert.equal(image.status, 200);
  assert.match(image.body.toString(), /"kind":"image"/);
  assert.match(image.body.toString(), /"mime":"image\/gif"/);
  const binary = await request(
    "chat-uploads?name=fake.png",
    Buffer.from([0, 1]),
    { "content-type": "image/png" },
  );
  assert.equal(binary.status, 200);
  assert.match(binary.body.toString(), /"kind":"file"/);
});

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
  const jpeg = Buffer.alloc(10 * 1024 * 1024);
  jpeg.set([255, 216, 255, 224]);
  const url = "chat-uploads?name=photo.jpg";
  const post = await request(url, jpeg);
  assert.equal(post.status, 200);
  const upload = JSON.parse(post.body.toString()) as { uploadId: string };
  assert.ok(upload.uploadId);
  const webp = Buffer.from("RIFF1234WEBP");
  const uploads = [
    { name: "photo.jpg", uploadId: upload.uploadId },
    { name: "tile.webp", data: webp.toString("base64") },
    { name: "drawing.svg", data: Buffer.from("<svg/>").toString("base64") },
  ];
  const id = randomUUID();
  await streamSendInput(target, "caption", uploads, () => {}, { id });
  const response = await request("queue?owner=one");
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
  assert.deepEqual(await request(urls[0]), { status: 200, body: jpeg });
  assert.deepEqual(await request(urls[1]), { status: 200, body: webp });
  assert.equal((await request(urls[2])).status, 404);
  assert.equal(deleteQueue(target.sessionId), true);
  assert.equal((await request(urls[0])).status, 404);
});

test("F4 deletion requires access, a user fetch and an exact id", async () => {
  const result = await request(uploadUrl, Buffer.from("hello"));
  const { uploadId } = JSON.parse(result.body.toString()) as {
    uploadId: string;
  };
  const url = "chat-uploads/" + uploadId;
  assert.equal(
    (await request(url, undefined, { host: "remote.example" })).status,
    401,
  );
  assert.equal(
    (await request(url, undefined, { "sec-fetch-site": "cross-site" })).status,
    403,
  );
  assert.equal((await request(url + "0")).status, 400);
  const fs = await import("node:fs/promises");
  const file = env.dispatchDir + "/" + url;
  assert.equal(await fs.readFile(file, "utf8"), "hello");
  assert.equal((await request(url)).status, 204);
  await assert.rejects(fs.stat(file), { code: "ENOENT" });
});
