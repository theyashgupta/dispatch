import assert from "node:assert/strict";
import test, { after } from "node:test";
import { Server } from "node:http";
import { Readable } from "node:stream";
import { isolateEnv } from "../../test-support/fixtures.js";
const env = isolateEnv();
after(() => env.cleanup());
const { issueChatTools, startToolServer } = await import("./index.js");

test("isolated MCP transport authenticates every call and never reports credentials", async (t) => {
  const logs: unknown[][] = [];
  for (const method of ["log", "info", "debug", "warn", "error"] as const)
    t.mock.method(console, method, (...args: unknown[]) => logs.push(args));
  let server: Server | undefined;
  t.mock.method(
    Server.prototype,
    "listen",
    function (this: Server, port: number, host: string) {
      assert.equal(port, 0);
      assert.equal(host, "127.0.0.1");
      server = this;
      queueMicrotask(() => this.emit("listening"));
      return this;
    },
  );
  t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
  let deleted = false;
  let header = "";
  const stop = await startToolServer((name, id) => {
    if (deleted) throw new Error(header);
    return Promise.resolve(name === "read_history" ? id : "[]");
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
    origin?: string,
    id: unknown = method.startsWith("notifications/") ? undefined : 1,
  ) {
    const req = Object.assign(
      Readable.from([
        Buffer.from(JSON.stringify({ jsonrpc: "2.0", method, params, id })),
      ]),
      { url: "/mcp", method: "POST", headers: { authorization, origin } },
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
  for (const bad of ["", "Bearer wrong", old])
    assert.equal((await post("ping", {}, bad)).status, 401);
  assert.equal((await post("ping", {}, header, "")).status, 403);
  assert.equal((await post("ping", { large: "x".repeat(70000) })).status, 413);
  assert.match((await post("initialize")).body, /protocolVersion/);
  assert.equal((await post("notifications/initialized")).status, 202);
  assert.match((await post("ping")).body, /"result":\{\}/);
  assert.match((await post("tools/list")).body, /capabilities.*read_history/);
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
  assert.ok(
    !JSON.stringify([
      logs,
      failure,
      await post("ping", {}, header, undefined, header),
    ]).includes(header.slice(7)),
  );
  stop();
  assert.equal(issue(), undefined);
});

test("a bind failure leaves chats without tool options", async (t) => {
  t.mock.method(Server.prototype, "listen", function (this: Server) {
    queueMicrotask(() => this.emit("error", new Error("bind")));
    return this;
  });
  const stop = await startToolServer();
  assert.equal(issueChatTools("a", "chat:a", "codex"), undefined);
  stop();
});
