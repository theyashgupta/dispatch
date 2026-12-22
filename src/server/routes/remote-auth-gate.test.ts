import assert from "node:assert/strict";
import { once } from "node:events";
import { after, test } from "node:test";
import { request, type IncomingMessage } from "node:http";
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
app.all(
  ["/", "/api", "/api/x", "/api/board", "/api/hook/claude"],
  (_req, res) => {
    res.json({ ok: true });
  },
);
app.use(httpErrorHandler);
const server = app.listen(0, "127.0.0.1");
await once(server, "listening");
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

function requestStatus(
  path: string,
  headers: Record<string, string>,
  method = "GET",
): Promise<number | undefined> {
  return new Promise((resolve, reject) => {
    const req = request(base + path, { method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
}

const navigation = {
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Dest": "document",
};

for (const site of ["cross-site", "same-site"]) {
  test(`the local gate refuses a ${site} API GET without Origin`, async () => {
    assert.equal(
      await requestStatus("/api/x", { "Sec-Fetch-Site": site }),
      403,
    );
  });

  test(`the local gate accepts a ${site} page load`, async () => {
    const headers = { ...navigation, "Sec-Fetch-Site": site };
    assert.equal(await requestStatus("/", headers), 200);
  });
}

for (const site of [undefined, "same-origin", "none"]) {
  test(`the local gate accepts an API GET with Sec-Fetch-Site ${site ?? "absent"}`, async () => {
    const headers: Record<string, string> = {};
    if (site) headers["Sec-Fetch-Site"] = site;
    assert.equal(await requestStatus("/api/x", headers), 200);
  });
}

const crossSiteLoad = { ...navigation, "Sec-Fetch-Site": "cross-site" };

for (const path of ["/api", "/api/x", "/API/x"]) {
  test(`the local gate refuses a cross-site page load of ${path}`, async () => {
    assert.equal(await requestStatus(path, crossSiteLoad), 403);
  });
}

test("the local gate refuses a cross-site frame", async () => {
  const headers = { ...crossSiteLoad, "Sec-Fetch-Dest": "iframe" };
  assert.equal(await requestStatus("/", headers), 403);
});

test("the local gate refuses a cross-site document request in no-cors mode", async () => {
  const headers = { ...crossSiteLoad, "Sec-Fetch-Mode": "no-cors" };
  assert.equal(await requestStatus("/", headers), 403);
});

test("the local gate accepts a hook POST without Sec-Fetch-Site", async () => {
  assert.equal(await requestStatus("/api/hook/claude", {}, "POST"), 200);
});

test("the local gate refuses a same-site POST without Origin", async () => {
  const headers = { ...navigation, "Sec-Fetch-Site": "same-site" };
  assert.equal(await requestStatus("/", headers, "POST"), 403);
});

test("a remote cross-site API GET with a valid session passes", async () => {
  const headers = {
    ...remote,
    "Sec-Fetch-Site": "cross-site",
    Cookie: `${COOKIE_NAME}=${signSessionValue(mintToken())}`,
  };
  assert.equal(await requestStatus("/api/x", headers), 200);
});
