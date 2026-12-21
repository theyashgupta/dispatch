import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { IncomingMessage, Server } from "node:http";
import express from "express";
import { isRequestAllowed, remoteAuthRouter } from "./remote-auth-gate.js";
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

test("the CSRF check refuses a code POST from another localhost port", async () => {
  const res = await fetch(`${base}/__remote/verify`, {
    method: "POST",
    headers: { Origin: "http://localhost:3000" },
    body: new URLSearchParams({ code: mintToken() }),
    redirect: "manual",
  });
  assert.equal(res.status, 403);
  assert.deepEqual(await res.json(), { error: "forbidden" });
});

test("the WebSocket gate refuses a different localhost port", () => {
  const req = {
    method: "GET",
    url: "/sessions/terminal",
    headers: {
      upgrade: "websocket",
      host: "localhost:4700",
      origin: "http://localhost:3000",
    },
  } as IncomingMessage;
  assert.equal(isRequestAllowed(req), false);
  req.headers.origin = "http://localhost:4700";
  assert.equal(isRequestAllowed(req), true);
});

test("the gate accepts a tunnel request with a valid session", () => {
  const req = {
    headers: {
      host: "abc.trycloudflare.com",
      origin: "https://abc.trycloudflare.com",
      cookie: `${COOKIE_NAME}=${signSessionValue(mintToken())}`,
    },
  } as IncomingMessage;
  assert.equal(isRequestAllowed(req), true);
});
