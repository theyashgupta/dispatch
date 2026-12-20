import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { apiJsonParseErrorHandler, mountApi } = await import("./index.js");

const app = express();
app.post("/api/echo", express.json({ limit: "64b" }), (req, res) => {
  res.status(200).json(req.body as unknown);
});
app.use("/api", apiJsonParseErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/echo`;
after(() => {
  server.close();
  env.cleanup();
});

/** Post a raw JSON body and answer the status and the parsed answer. */
async function post(body: string) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
  return { status: res.status, json: (await res.json()) as unknown };
}

test("a body over the parser limit answers 413 too-large with a reason", async () => {
  assert.deepEqual(await post(JSON.stringify({ text: "x".repeat(100) })), {
    status: 413,
    json: {
      error: "too-large",
      reason: "The request is too large. Send fewer or smaller files.",
    },
  });
});

test("a body that is not JSON answers 400 malformed-body and does not quote the body", async () => {
  assert.deepEqual(await post("secret-value"), {
    status: 400,
    json: { error: "malformed-body" },
  });
});

test("a body in the limit reaches the route", async () => {
  assert.deepEqual(await post('{"a":1}'), { status: 200, json: { a: 1 } });
});

test("a question hook body over 300 KB answers 413, one under it reaches the route", async () => {
  const api = express();
  const router = express.Router();
  router.post("/hook/question", (_req, res) => {
    res.status(204).end();
  });
  mountApi(api, router);
  const s: Server = await new Promise((resolve) => {
    const l = api.listen(0, "127.0.0.1", () => resolve(l));
  });
  after(() => s.close());
  const port = (s.address() as { port: number }).port;
  const send = (size: number) =>
    fetch(`http://127.0.0.1:${port}/api/hook/question`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(size) }),
    }).then((r) => r.status);
  assert.equal(await send(400 * 1024), 413);
  assert.equal(await send(200 * 1024), 204);
});
