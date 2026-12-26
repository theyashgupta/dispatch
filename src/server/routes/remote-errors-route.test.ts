import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import { test } from "node:test";
import type { Request, Response, Router } from "express";
import type { BoardSnapshot } from "../../shared/types.js";
import { TUNNEL_HOST } from "../adapters/cloudflared.js";
import "../modules/push/index.js";
import { vaultRouter } from "../modules/vault/index.js";
import {
  getHooksRuntime,
  VAULT_METADATA_PATH,
  VAULT_PREVIOUS_PATH,
} from "../shared/config/index.js";
import { HttpError } from "../shared/errors/index.js";
import {
  COOKIE_NAME,
  mintToken,
  signSessionValue,
} from "../services/infra/remote-auth.js";
import {
  getTunnelState,
  tunnelEmitter,
  tunnelStartFailure,
  visibleTunnelState,
} from "../services/orchestration/tunnel.js";
import { setBoardRepository } from "../store/board-repository.js";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";
import { remoteRouter } from "./remote.route.js";
import { remoteAuthRouter, isRequestAllowed } from "./remote-auth-gate.js";
import { sseHandler } from "./sse.route.js";

const host = "192.0.2.1";
const local = "127.0.0.1";
const code = mintToken();
const cookie = COOKIE_NAME + "=" + signSessionValue(code);
const state = { status: "on", url: "https://" + host, code } as const;
Object.assign(getTunnelState(), state);

function request(url: string, target = host, method = "GET", origin?: string) {
  return Object.assign(new EventEmitter(), {
    url,
    path: url,
    query: {},
    method,
    headers: {
      host: target,
      origin,
      cookie,
      upgrade: url === "/sessions/" ? "websocket" : undefined,
    },
  }) as unknown as Request;
}

function dispatch(
  router: Router,
  req: Request,
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      status(n: number) {
        this.statusCode = n;
        return this;
      },
      json(body: unknown) {
        resolve({ status: this.statusCode, body });
      },
    };
    router(req, res as unknown as Response, (err?: unknown) => {
      if (err instanceof HttpError)
        resolve({ status: err.status, body: err.code });
      else if (err)
        reject(
          err instanceof Error ? err : new Error("route error", { cause: err }),
        );
      else resolve({ status: 204, body: null });
    });
  });
}

for (const path of ["value", "previous"]) {
  test("remote vault refuses " + path, async (t) => {
    const read = t.mock.method(fs, "readFile", () =>
      Promise.resolve("SAMPLE='sample'"),
    );
    t.mock.method(fs, "lstat", () => Promise.reject(new Error()));
    const result = await dispatch(
      vaultRouter,
      request("/vault/SAMPLE/" + path),
    );
    assert.equal(result.status, 403);
    assert.equal(read.mock.callCount(), 0);
  });
}
test("local vault reads current and previous values", async (t) => {
  t.mock.method(fs, "lstat", () => Promise.reject(new Error()));
  t.mock.method(fs, "readFile", (file: string) =>
    Promise.resolve(
      file === VAULT_PREVIOUS_PATH ? "SAMPLE='old'" : "SAMPLE='new'",
    ),
  );
  for (const [path, value] of [
    ["value", "new"],
    ["previous", "old"],
  ]) {
    assert.deepEqual(
      await dispatch(vaultRouter, request("/vault/SAMPLE/" + path, local)),
      { status: 200, body: { value } },
    );
  }
});

test("remote vault lists names and filled state", async (t) => {
  t.mock.method(fs, "stat", () => Promise.reject(new Error()));
  t.mock.method(fs, "lstat", () => Promise.reject(new Error()));
  t.mock.method(fs, "readFile", (file: string) => {
    assert.equal(file, VAULT_METADATA_PATH);
    return Promise.resolve(
      JSON.stringify({ keys: [{ name: "SAMPLE", filled: true }] }),
    );
  });
  const result = await dispatch(vaultRouter, request("/vault"));
  assert.equal(result.status, 200);
  assert.match(JSON.stringify(result.body), /"name":"SAMPLE","filled":true/);
});

test("remote status omits the code", async () => {
  assert.deepEqual((await dispatch(remoteRouter, request("/remote"))).body, {
    status: "on",
    url: state.url,
  });
});

test("local Remote settings receive the code", async () => {
  assert.deepEqual(
    (await dispatch(remoteRouter, request("/remote", local))).body,
    state,
  );
});

test("tunnel stream separates local and remote on connect and change", () => {
  setBoardRepository(
    fakeBoardRepository({ snapshot: () => ({}) as BoardSnapshot }),
  );
  const requests = [request("/stream"), request("/stream", local)];
  const frames: string[][] = [[], []];
  try {
    requests.forEach((req, i) => {
      const res = Object.assign(new EventEmitter(), {
        status() {
          return this;
        },
        set() {
          return this;
        },
        flushHeaders() {},
        write(frame: string) {
          if (frame.startsWith("event: tunnel")) frames[i].push(frame);
        },
      });
      sseHandler(req, res as unknown as Response);
    });
    tunnelEmitter.emit("change", state);
    for (const group of frames) assert.equal(group.length, 2);
    for (const frame of frames[0])
      assert.ok(!frame.includes('"code"') && !frame.includes(code));
    for (const frame of frames[1]) assert.ok(frame.includes(code));
  } finally {
    for (const req of requests) req.emit("close");
  }
});
for (const origin of [
  undefined,
  "null",
  "https://192.0.2.2",
  "http://" + host,
  "https://" + host + ":81",
]) {
  test("remote write rejects origin " + (origin ?? "absent"), async () => {
    const req = request("/api/x", host, "POST", origin);
    req.headers["x-forwarded-host"] = "192.0.2.2";
    assert.equal((await dispatch(remoteAuthRouter, req)).status, 403);
  });
  test("terminal upgrade rejects origin " + (origin ?? "absent"), () => {
    const req = request("/sessions/", host, "GET", origin);
    assert.equal(isRequestAllowed(req), false);
  });
}
test("local write passes without Origin", async () => {
  assert.equal(
    (await dispatch(remoteAuthRouter, request("/api/x", local, "POST"))).status,
    204,
  );
});

test("local terminal upgrade passes", () => {
  assert.ok(
    isRequestAllowed(request("/sessions/", local, "GET", "http://" + local)),
  );
});

test("same-origin remote write and terminal upgrade pass", async () => {
  assert.equal(
    (
      await dispatch(
        remoteAuthRouter,
        request("/api/x", host, "POST", state.url),
      )
    ).status,
    204,
  );
  assert.ok(isRequestAllowed(request("/sessions/", host, "GET", state.url)));
});

test("the sentinel accepts only the live public origin", async () => {
  for (const origin of [state.url, "https://192.0.2.2", undefined, "null"]) {
    const allowed = origin === state.url;
    const req = request("/api/x", TUNNEL_HOST, "PATCH", origin);
    assert.equal(
      (await dispatch(remoteAuthRouter, req)).status,
      allowed ? 204 : 403,
    );
    assert.equal(
      isRequestAllowed(request("/sessions/", TUNNEL_HOST, "GET", origin)),
      allowed,
    );
  }
});

test("the bare sentinel of no instance is refused", async () => {
  const req = request("/api/x", "dispatch.invalid", "PATCH", state.url);
  assert.equal((await dispatch(remoteAuthRouter, req)).status, 403);
});

test("a public Origin cannot authorize a Host rewritten to loopback", async () => {
  const req = request("/api/x", local, "DELETE", state.url);
  req.headers["x-forwarded-host"] = host;
  assert.equal((await dispatch(remoteAuthRouter, req)).status, 403);
  assert.equal(
    isRequestAllowed(request("/sessions/", local, "GET", state.url)),
    false,
  );
});

test("a remote code form refuses opaque and missing origins", async () => {
  for (const origin of [undefined, "null"]) {
    const req = request("/__remote/verify", TUNNEL_HOST, "POST", origin);
    req.body = { code };
    req.headers.referer = state.url;
    assert.deepEqual(await dispatch(remoteAuthRouter, req), {
      status: 403,
      body: { error: "forbidden" },
    });
  }
});

test("remote status hides tunnel error details", async () => {
  const current = getTunnelState();
  Object.assign(current, { status: "error", message: code });
  try {
    const result = await dispatch(remoteRouter, request("/remote"));
    assert.ok(!JSON.stringify(result.body).includes(code));
  } finally {
    Reflect.deleteProperty(current, "message");
    Object.assign(current, state);
  }
});

test("POST /remote/enable answers 503 server not ready before the hooks runtime is set", async () => {
  assert.equal(getHooksRuntime(), null);
  assert.deepEqual(
    await dispatch(remoteRouter, request("/remote/enable", local, "POST")),
    { status: 503, body: { error: "server not ready" } },
  );
});

test("disabling the tunnel removes remote subscriptions and revokes sessions", async () => {
  const removed: string[] = [];
  setBoardRepository(
    fakeBoardRepository({
      listPushSubscriptions: () =>
        [host, local].map((origin) => ({
          origin,
          endpoint: "https://" + origin,
          p256dh: "p",
          auth: "a",
          createdAt: "",
        })),
      removePushSubscription: (endpoint) => {
        removed.push(endpoint);
        return true;
      },
    }),
  );
  const off = { status: 200, body: { status: "off" } };
  assert.deepEqual(
    await dispatch(remoteRouter, request("/remote/disable", local, "POST")),
    off,
  );
  assert.deepEqual(
    await dispatch(remoteRouter, request("/remote", local)),
    off,
  );
  assert.equal(isRequestAllowed(request("/")), false);
  assert.deepEqual(removed, [state.url]);
});

test("tunnel start failure logs the cause without subprocess output or secrets", (t) => {
  const warn = t.mock.method(console, "warn", () => undefined);
  const failure = tunnelStartFailure(
    new Error("cloudflared exited early (7): " + code + " private-output"),
  );
  assert.deepEqual(visibleTunnelState(failure, false), {
    status: "error",
    message: "Tunnel unavailable",
  });
  const messages = warn.mock.calls
    .map((call) => JSON.stringify(call.arguments))
    .join(" ");
  assert.match(messages, /cloudflared exited early \(7\)/);
  assert.ok(!messages.includes(code));
  assert.doesNotMatch(messages, /private-output/);
});
