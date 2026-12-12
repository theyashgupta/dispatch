import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Server } from "node:http";
import express from "express";
import { remoteAuthRouter } from "./remote-auth-gate.js";
import { httpErrorHandler } from "../shared/http/index.js";
import {
  clearToken,
  COOKIE_NAME,
  mintToken,
  signSessionValue,
} from "../services/infra/remote-auth.js";

const app = express();
app.use(remoteAuthRouter);
app.get("/api/board", (_req, res) => {
  res.json({ ok: true });
});
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const remote = { Origin: "https://remote.example" };

after(() => {
  server.close();
  clearToken();
});

test("an /api request from a remote client without a session answers 401 JSON", async () => {
  mintToken();
  for (const path of ["/api/board", "/api/events/stream"]) {
    const res = await fetch(base + path, { headers: remote });
    assert.equal(res.status, 401);
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/);
    assert.deepEqual(await res.json(), { error: "remote-session-required" });
  }
});

test("a page request from a remote client without a session gets the login page", async () => {
  mintToken();
  const res = await fetch(`${base}/`, { headers: remote });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /^text\/html/);
  assert.match(await res.text(), /Enter access code/);
});

test("a remote /api request with a valid session passes the gate", async () => {
  const cookie = `${COOKIE_NAME}=${signSessionValue(mintToken())}`;
  const res = await fetch(`${base}/api/board`, {
    headers: { ...remote, Cookie: cookie },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});
