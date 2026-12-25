import test from "node:test";
import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { hash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
const env = isolateEnv();
test.after(() => env.cleanup());
const { setBoardRepository } = await import("../../store/board-repository.js");
const { openBoardDb } = await import("../../store/board-db.js");
const { chatAttachmentsRouter } =
  await import("./chat-attachments.controller.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");
const app = express();
app.use("/api", chatAttachmentsRouter, httpErrorHandler);
const id = randomUUID();
function get(session: string, attachment: string = id) {
  const req = new IncomingMessage(new Socket());
  req.method = "GET";
  req.url = "/api/chat-attachments/" + session + "/" + attachment;
  const res = new ServerResponse(req);
  return new Promise<ServerResponse>((resolve) => {
    res.end = () => {
      resolve(res);
      return res;
    };
    app(req, res);
  });
}
test("GET scopes IDs by session, rejects changed data and sets nosniff", async () => {
  const db = openBoardDb();
  setBoardRepository(fakeBoardRepository({ messageQueue: () => db.queue }));
  const dir = path.join(fs.realpathSync(env.home), ".dispatch-uploads");
  fs.mkdirSync(dir);
  const target = path.join(dir, "one");
  const bytes = Buffer.from("GIF89a");
  fs.writeFileSync(target, bytes);
  db.queue.attachments?.save("chat:a", "a", [
    {
      id,
      name: "one",
      kind: "image",
      mime: "image/gif",
      size: bytes.length,
      sha256: hash("sha256", bytes),
      path: target,
    },
  ]);
  const result = await get("chat%3Aa");
  assert.equal(result.statusCode, 200);
  assert.equal(result.getHeader("content-type"), "image/gif");
  assert.equal(result.getHeader("x-content-type-options"), "nosniff");
  assert.equal((await get("chat:b")).statusCode, 404);
  assert.equal((await get("chat:a", "..%2Fone")).statusCode, 404);
  fs.writeFileSync(target, "GIF87a");
  assert.equal((await get("chat:a")).statusCode, 404);
});

test("a sessionless upload checks the name and bytes", async () => {
  function post(name: string, body: Buffer) {
    const req = new IncomingMessage(new Socket());
    req.method = "POST";
    req.url = "/api/chat-uploads?name=" + encodeURIComponent(name);
    Object.assign(req, { body });
    const res = new ServerResponse(req);
    return new Promise<number>((resolve) => {
      res.end = () => {
        resolve(res.statusCode);
        return res;
      };
      app(req, res);
    });
  }
  assert.equal(await post("a", Buffer.from("ok")), 200);
  assert.equal(await post("../a", Buffer.from("ok")), 200);
  assert.equal(await post("a", Buffer.alloc(0)), 400);
  assert.equal(await post("a", Buffer.alloc(50 * 1024 * 1024 + 1)), 413);
  const image = Buffer.alloc(10 * 1024 * 1024 + 1);
  image.write("GIF89a");
  assert.equal(await post("a.txt", image), 413);
});
