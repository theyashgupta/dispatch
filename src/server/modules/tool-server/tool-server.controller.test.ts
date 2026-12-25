import fs from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import test, { after } from "node:test";
import { Server } from "node:http";
import { Readable } from "node:stream";
import { isolateEnv } from "../../test-support/fixtures.js";
const env = isolateEnv();
after(() => env.cleanup());
const { issueChatTools, startToolServer } = await import("./index.js");
const emptyHistory = () => Promise.resolve("");

test("isolated MCP transport authenticates every call and never reports credentials", async (t) => {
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
  let deleted = false;
  let header = "";
  const stop = await startToolServer(true, (id) => {
    if (deleted) throw new Error(header);
    return Promise.resolve(id);
  });
  t.after(stop);
  assert.ok(server);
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
  deleted = true;
  const failure = await post("tools/call", params);
  assert.match(failure.body, /"isError":true/);
  for (const credential of [header, old, foreign])
    assert.ok(!JSON.stringify([logs, failure]).includes(credential.slice(7)));
  const child = issueChatTools("a", "chat:a", "codex");
  assert.ok(child?.mcp);
  const closing = child.mcp.http_headers.Authorization;
  assert.equal((await post("ping", {}, closing)).status, 200);
  child.revoke();
  assert.equal((await post("ping", {}, closing)).status, 401);
  const folder = join(env.dispatchDir, "mcp-tools");
  stop();
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(join(folder, "stale.json"), "stale");
  const restarted = await startToolServer(true, emptyHistory);
  t.after(restarted);
  assert.equal(fs.existsSync(folder), false);
  assert.equal((await post("ping", {}, foreign)).status, 401);
  assert.ok(issue());
  restarted();
  assert.equal(issue(), undefined);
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
  const stop = await startToolServer(false, emptyHistory);
  t.after(stop);
  assert.equal(listen.mock.calls.length, 0);
  for (const provider of ["codex", "claude"])
    assert.equal(issueChatTools("a", "chat:a", provider), undefined);
  assert.equal(fs.existsSync(folder), false);
});
