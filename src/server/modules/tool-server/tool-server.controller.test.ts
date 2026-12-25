import fs from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import test, { after, afterEach, beforeEach } from "node:test";
import { Server } from "node:http";
import { Readable } from "node:stream";
import { isolateEnv } from "../../test-support/fixtures.js";
const env = isolateEnv();
after(() => env.cleanup());
const { issueChatTools, revokeChatTools, startToolServer } =
  await import("./index.js");
const emptyHistory = () => Promise.resolve("");

const originalEnv = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    NO_PROXY: "10.0.0.1",
    no_proxy: "10.0.0.2, 127.0.0.1",
  };
});

afterEach(() => {
  process.env = originalEnv;
});

test("isolated MCP transport authenticates every call and never reports credentials", async (t) => {
  t.mock.method(Date, "now", () => 0);
  const logs: unknown[][] = [];
  for (const method of ["log", "info", "debug", "warn", "error"] as const)
    t.mock.method(console, method, (...args: unknown[]) => logs.push(args));
  let server: Server | undefined;
  const keep = (value: Server) => {
    server = value;
  };
  t.mock.method(
    Server.prototype,
    "listen",
    function (this: Server, port: number, host: string) {
      assert.equal(port, 0);
      assert.equal(host, "127.0.0.1");
      keep(this);
      queueMicrotask(() => this.emit("listening"));
      return this;
    },
  );
  t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
  let pending: ((id: string) => Promise<string>) | undefined;
  let deleted = false;
  let header = "";
  const stop = await startToolServer(true, (id) => {
    if (pending) return pending(id);
    if (deleted) throw new Error(header);
    return Promise.resolve(id);
  });
  t.after(stop);
  assert.ok(server);
  assert.equal(server.maxConnections, 64);
  assert.equal(server.headersTimeout, 10000);
  assert.equal(server.requestTimeout, 30000);
  assert.ok("connectionsCheckingInterval" in server);
  assert.equal(server.connectionsCheckingInterval, 5000);
  assert.equal(process.env.NO_PROXY, "10.0.0.1,127.0.0.1");
  assert.equal(process.env.no_proxy, "10.0.0.2, 127.0.0.1");
  assert.equal(issueChatTools("a", "review:a", "claude"), undefined);
  assert.equal(issueChatTools("a", "a", "codex"), undefined);
  const issue = () =>
    issueChatTools("a", "chat:a", "codex")?.mcp?.http_headers.Authorization;
  const old = issue();
  header = issue() ?? "";
  assert.ok(header);
  const foreign = issueChatTools("b", "chat:b", "codex")?.mcp?.http_headers
    .Authorization;
  assert.ok(foreign && old);
  function post(
    method: string,
    params: unknown = {},
    authorization = header,
    headers: Record<string, string | undefined> = {},
  ) {
    const id = method.startsWith("notifications/") ? undefined : 1;
    const req = Object.assign(
      Readable.from([
        Buffer.from(JSON.stringify({ jsonrpc: "2.0", method, params, id })),
      ]),
      {
        url: "/mcp",
        method: "POST",
        headers: {
          authorization,
          host: "127.0.0.1:12345",
          "content-type": "application/json",
          ...headers,
        },
      },
    );
    return new Promise<{ status: number; body: string }>((resolve) => {
      const res = {
        statusCode: 200,
        setHeader: () => {},
        end: (body = "") => resolve({ status: res.statusCode, body }),
      };
      server?.emit("request", req, res);
    });
  }
  for (const bad of ["", "Bearer wrong", old]) {
    const refused = await post("ping", {}, bad);
    assert.equal(refused.status, 401);
    assert.equal(refused.body, "");
  }
  assert.equal((await post("ping", {}, header, { origin: "" })).status, 403);
  for (const host of [
    undefined,
    "127.0.0.1",
    "127.0.0.1:12346",
    "127.0.0.2:12345",
  ])
    assert.equal((await post("ping", {}, header, { host })).status, 403);
  for (const type of [undefined, "text/plain", "application/jsonp"])
    assert.equal(
      (await post("ping", {}, header, { "content-type": type })).status,
      415,
    );
  assert.equal((await post("ping", { large: "x".repeat(70000) })).status, 413);
  assert.equal(
    (
      await post("ping", {}, header, {
        "content-type": "application/json; charset=utf-8",
      })
    ).status,
    200,
  );
  assert.match((await post("initialize")).body, /protocolVersion/);
  assert.equal((await post("notifications/initialized")).status, 202);
  assert.match((await post("ping")).body, /"result":\{\}/);
  const { result } = JSON.parse((await post("tools/list")).body) as {
    result: { tools: { name: string; annotations: unknown }[] };
  };
  assert.deepEqual(
    result.tools.map((tool) => tool.name),
    ["capabilities", "read_history"],
  );
  for (const tool of result.tools)
    assert.deepEqual(tool.annotations, {
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
  assert.match((await post("missing")).body, /-32601/);
  assert.match((await post("tools/call", { name: "missing" })).body, /-32602/);
  const params = { name: "read_history" };
  assert.match(
    (await post("tools/call", { ...params, arguments: { chatId: "b" } })).body,
    /-32602/,
  );
  const first = await post("tools/call", params);
  assert.match(first.body, /"text":"a"/);
  assert.deepEqual(await post("tools/call", params), first);
  assert.match((await post("tools/call", params, foreign)).body, /"text":"b"/);
  const credentials = ["c", "d", "e"].map((id) => {
    const child = issueChatTools(id, "chat:" + id, "codex");
    assert.ok(child?.mcp);
    return child.mcp.http_headers.Authorization;
  });
  const read = (token: string) => post("tools/call", params, token);
  const releases = new Map<string, (value: string) => void>();
  let firstReady = () => {};
  const reading = new Promise<void>((resolve) => {
    firstReady = resolve;
  });
  let ready = () => {};
  const started = new Promise<void>((resolve) => {
    ready = resolve;
  });
  const hold = (id: string) =>
    new Promise<string>((resolve) => {
      releases.set(id, resolve);
      if (id === "a") firstReady();
      if (releases.size === 4) ready();
    });
  pending = hold;
  const firstRead = read(header);
  const busyRead = async (token: string) => {
    const busy = await read(token);
    assert.match(busy.body, /"isError":true/);
    assert.match(busy.body, /History read is busy\./);
  };
  await reading;
  pending = undefined;
  await busyRead(header);
  pending = hold;
  const others = [foreign, ...credentials.slice(0, 2)].map(read);
  await started;
  pending = undefined;
  await busyRead(credentials[2]);
  revokeChatTools("a");
  for (const release of releases.values()) release("done");
  assert.equal((await firstRead).status, 401);
  for (const response of await Promise.all(others))
    assert.match(response.body, /"done"/);
  header = issue() ?? "";
  deleted = true;
  const failure = await post("tools/call", params);
  assert.match(failure.body, /"isError":true/);
  for (const credential of [header, old, foreign])
    assert.ok(!JSON.stringify([logs, failure]).includes(credential.slice(7)));
  deleted = false;
  assert.match((await read(header)).body, /"text":"a"/);
  pending = () => {
    revokeChatTools("a");
    return Promise.reject(new Error("deleted"));
  };
  assert.equal((await read(header)).status, 401);
  pending = undefined;
  header = issue() ?? "";
  assert.match((await read(header)).body, /"text":"a"/);
  const child = issueChatTools("a", "chat:a", "codex");
  assert.ok(child?.mcp);
  const closing = child.mcp.http_headers.Authorization;
  for (let i = 0; i < 120; i++)
    assert.equal((await post("ping", {}, closing)).status, 200);
  assert.equal((await post("ping", {}, closing)).status, 429);
  child.revoke();
  assert.equal((await post("ping", {}, closing)).status, 401);
  const folder = join(env.dispatchDir, "mcp-tools");
  stop();
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(join(folder, "stale.json"), "stale");
  const restarted = await startToolServer(true, emptyHistory, {
    allowed: (id) => id === "a",
    delegate: (id) => {
      revokeChatTools(id);
      return Promise.resolve("busy");
    },
    read: (id, name, callId) =>
      Promise.resolve({ id, name, callId, state: "unknown" }),
    clear: () => {},
  });
  t.after(restarted);
  assert.equal(fs.existsSync(folder), false);
  assert.equal((await post("ping", {}, foreign)).status, 401);
  header = issue() ?? "";
  const childHeader = issueChatTools("b", "chat:b", "codex")?.mcp?.http_headers
    .Authorization;
  assert.ok(childHeader);
  assert.doesNotMatch(
    (await post("tools/list", {}, childHeader)).body,
    /delegate/,
  );
  const list = (await post("tools/list")).body;
  for (const name of ["delegate", "wait", "call_status", "cancel_call"]) {
    assert.ok(list.includes(name));
    const args =
      name === "delegate" ? { to: "codex", task: "work" } : { callId: "old" };
    assert.match(
      (await post("tools/call", { name, arguments: args }, childHeader)).body,
      /-32602/,
    );
    for (const extra of ["chatId", "access", "schema"])
      assert.match(
        (
          await post("tools/call", {
            name,
            arguments: { ...args, [extra]: "x" },
          })
        ).body,
        /-32602/,
      );
  }
  assert.match(
    (
      await post("tools/call", {
        name: "call_status",
        arguments: { callId: "old" },
      })
    ).body,
    /unknown/,
  );
  assert.equal(
    (
      await post("tools/call", {
        name: "delegate",
        arguments: { to: "codex", task: "work" },
      })
    ).status,
    401,
  );
  restarted();
  assert.equal(issue(), undefined);
});

for (const key of ["no_proxy", "NO_PROXY"]) {
  test("startup inherits proxy exclusions from " + key, async (t) => {
    delete process.env.NO_PROXY;
    delete process.env.no_proxy;
    process.env[key] = "10.0.0.3";
    t.mock.method(Server.prototype, "listen", function (this: Server) {
      queueMicrotask(() => this.emit("listening"));
      return this;
    });
    t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
    t.after(await startToolServer(true, emptyHistory));
    assert.equal(process.env.NO_PROXY, "10.0.0.3,127.0.0.1");
    assert.equal(process.env.no_proxy, "10.0.0.3,127.0.0.1");
  });
}

test("startup preserves wildcard proxy exclusions", async (t) => {
  process.env.NO_PROXY = " * ";
  process.env.no_proxy = "*";
  t.mock.method(Server.prototype, "listen", function (this: Server) {
    queueMicrotask(() => this.emit("listening"));
    return this;
  });
  t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
  t.after(await startToolServer(true, emptyHistory));
  assert.equal(process.env.NO_PROXY, " * ");
  assert.equal(process.env.no_proxy, "*");
});

test("a bind failure leaves chats without tool options", async (t) => {
  t.mock.method(Server.prototype, "listen", function (this: Server) {
    queueMicrotask(() => this.emit("error", new Error("bind")));
    return this;
  });
  const stop = await startToolServer(true, emptyHistory);
  assert.equal(issueChatTools("a", "chat:a", "codex"), undefined);
  stop();
});

test("disabled startup removes crash files and never listens or issues", async (t) => {
  const folder = join(env.dispatchDir, "mcp-tools");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(join(folder, "stale.json"), "stale");
  const listen = t.mock.method(Server.prototype, "listen", () =>
    assert.fail("unexpected listen"),
  );
  process.env.no_proxy = "";
  const stop = await startToolServer(false, emptyHistory);
  assert.equal(process.env.NO_PROXY, "10.0.0.1");
  assert.equal(process.env.no_proxy, "");
  t.after(stop);
  assert.equal(listen.mock.calls.length, 0);
  for (const provider of ["codex", "claude"])
    assert.equal(issueChatTools("a", "chat:a", provider), undefined);
  assert.equal(fs.existsSync(folder), false);
});
