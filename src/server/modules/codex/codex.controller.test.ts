import test, { after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { isolateEnv } from "../../test-support/fixtures.js";
import { writeStubCodex } from "../../test-support/stub-codex.js";

const env = isolateEnv();
process.env.PATH = `${env.binDir}:/usr/bin:/bin`;
writeStubCodex(env.binDir);
const express = (await import("express")).default;
const { codexRouter } = await import("./codex.controller.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");

const app = express();
app.use("/api", express.json(), codexRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

test("GET /codex/status returns the status from the stub CLI", async () => {
  const res = await fetch(`${base}/codex/status?refresh=1`);
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    state: string;
    account: { maskedEmail: string };
  };
  assert.equal(body.state, "ready");
  assert.equal(body.account.maskedEmail, "st***@example.com");
});

test("GET /codex/status without refresh serves the cached status", async () => {
  const res = await fetch(`${base}/codex/status`);
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as { state: string }).state, "ready");
});

test("GET /codex/status rejects a refresh value other than 1 with invalid-refresh", async () => {
  const res = await fetch(`${base}/codex/status?refresh=yes`);
  assert.deepEqual(
    { status: res.status, text: await res.text() },
    { status: 400, text: JSON.stringify({ error: "invalid-refresh" }) },
  );
});
