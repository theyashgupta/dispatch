import { join } from "node:path";
import { Readable } from "node:stream";
import fs from "node:fs";
import { Server } from "node:http";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";
import type { QueueRow } from "../modules/chat-queue/index.js";
import type {
  ProviderSession,
  StreamExit,
} from "../modules/providers/index.js";

import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
const { mountApi } = await import("./index.js");
const { serverVersionHeader } = await import("../modules/updates/index.js");
const { remoteAuthRouter } = await import("../routes/remote-auth-gate.js");
const express = (await import("express")).default;

const { setBoardRepository } = await import("../store/board-repository.js");
const { readChatHistory } = await import("../modules/handoff/index.js");
const { getProvider, lookupProvider } =
  await import("../modules/providers/index.js");
const { readToolServerEnabled } = await import("./config.js");
const { startToolServer } = await import("../modules/tool-server/index.js");
const { enqueueMessage } = await import("../modules/chat-queue/index.js");
const stream = await import("../services/orchestration/stream-session.js");

after(env.cleanup);

test("version middleware runs before parsers can reject API requests", (t) => {
  const app = express();
  const use = t.mock.method(app, "use");
  const post = t.mock.method(app, "post");
  mountApi(app, express.Router());
  assert.equal(post.mock.calls[0]?.arguments[0], "/api/chat-uploads");
  assert.equal(use.mock.calls[0]?.arguments[0], serverVersionHeader);
  assert.equal(use.mock.calls[1]?.arguments[0], remoteAuthRouter);
});

test("idle checks include all shutdown owners and update exit uses the normal teardown", async (t) => {
  t.mock.method(process, "exit", () => assert.fail("update bypassed teardown"));
  const { startServiceUpdates } = await import("./index.js");
  const schedule =
    t.mock.fn<NonNullable<Parameters<typeof startServiceUpdates>[2]>>();
  const calls: string[] = [];
  const tools = {
    loop: () => void calls.push("loop"),
    supervisor: () => void calls.push("supervisor"),
    watchdog: () => void calls.push("watchdog"),
    status: () => void calls.push("status"),
    mcp: () => void calls.push("mcp"),
    tunnel: () => void calls.push("tunnel"),
    children: () => {
      calls.push("children");
      return Promise.resolve();
    },
    exit: () => void calls.push("exit"),
  };
  let owner = "none";
  startServiceUpdates(
    {
      ask: () => owner === "ask",
      granola: () => owner === "granola",
      owned: () => owner === "owned",
    },
    tools,
    schedule,
  );
  const activity = schedule.mock.calls[0]?.arguments[0];
  assert.ok(activity);
  for (owner of ["ask", "granola", "owned", "none"]) {
    assert.equal(activity.active(), owner !== "none", owner);
  }
  await activity.exit();
  assert.deepEqual(calls, [
    "loop",
    "supervisor",
    "watchdog",
    "status",
    "mcp",
    "tunnel",
    "children",
    "exit",
  ]);
});

function deferred<T>() {
  let resolve: (value: T) => void = () => assert.fail();
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

function chatStreamFixture(t: TestContext, provider: "claude" | "codex") {
  const repo = fakeBoardRepository({});
  const rows = new Map<string, QueueRow>();
  const list = (key: string) =>
    [...rows.values()].filter((row) => row.sessionId === key);
  repo.messageQueue().records = {
    find: (id) => rows.get(id),
    transaction: (step) => step(),
    list,
    waiting: (key) => list(key).filter((row) => row.state === "waiting"),
    queued: (key) => list(key).length,
    save: (row) => rows.set(row.id, row),
    delete: () => rows.clear(),
  };
  setBoardRepository(repo);
  const owner = "a";
  const key = "chat:a";
  const done = () => Promise.resolve();
  stream.setStreamOwner("chat", {
    find: () => ({ provider, terminal: false, turnLost: false }),
    isStarting: () => false,
    setState: done,
    addCost: done,
    setContextMax: done,
    setModelChoice: done,
    launch: () => Promise.resolve({ argv: ["fake"], env: {}, cwd: env.root }),
  });
  let listener: Server | undefined;
  const keep = (value: Server) => {
    listener = value;
  };
  function ping(authorization: string) {
    const req = Object.assign(
      Readable.from([
        Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" })),
      ]),
      {
        method: "POST",
        url: "/mcp",
        headers: {
          authorization,
          host: "127.0.0.1:12345",
          "content-type": "application/json",
        },
      },
    );
    return new Promise<number>((resolve) => {
      const res = {
        statusCode: 200,
        setHeader: () => {},
        end: () => resolve(res.statusCode),
      };
      listener?.emit("request", req, res);
    });
  }
  const send = () => stream.sendStream(owner, key, "hello", true);

  t.mock.method(Server.prototype, "listen", function (this: Server) {
    keep(this);
    queueMicrotask(() => this.emit("listening"));
    return this;
  });
  t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
  return { owner, key, send, ping };
}

test("concurrent chat opens, a failed open, exit, close and queued relaunch own separate files", async (t) => {
  const { owner, key, send, ping } = chatStreamFixture(t, "claude");
  const paths: string[] = [];
  const headers: string[] = [];
  const folder = join(env.dispatchDir, "mcp-tools");
  let fail = false;
  let exit: (value: StreamExit) => void = () => assert.fail();
  const sent = deferred<void>();
  t.mock.method(
    getProvider("claude"),
    "spawnStream",
    (argv: string[], options: { env: Record<string, string> }) => {
      assert.deepEqual(options.env, {});
      if (argv.includes("--mcp-config")) {
        const file = argv.at(-1);
        assert.ok(file);
        const data = JSON.parse(fs.readFileSync(file, "utf8")) as {
          mcpServers: { dispatch: { headers: { Authorization: string } } };
        };
        assert.ok(
          !argv
            .join(" ")
            .includes(data.mcpServers.dispatch.headers.Authorization.slice(7)),
        );
        headers.push(data.mcpServers.dispatch.headers.Authorization);
        paths.push(file);
      } else assert.equal(JSON.stringify(argv), JSON.stringify(["fake"]));
      if (fail) throw new Error("failed");
      const ended = deferred<StreamExit>();
      exit = ended.resolve;
      return {
        exited: ended.promise,
        stop: () => {
          ended.resolve({ code: 0, signal: null });
          return ended.promise;
        },
        write: (line: string) => {
          if (line.includes("queued text")) sent.resolve();
        },
      };
    },
  );
  const off = await startToolServer(readToolServerEnabled({}), readChatHistory);
  await send();
  assert.deepEqual(paths, []);
  assert.equal(fs.existsSync(folder), false);
  await stream.stopStream(key);
  off();
  const stop = await startToolServer(
    readToolServerEnabled({ DISPATCH_TOOL_SERVER: "1" }),
    readChatHistory,
  );
  t.after(stop);
  fs.mkdirSync(env.dispatchDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(folder, "blocked");
  const warnings: unknown[][] = [];
  const warn = t.mock.method(console, "warn", (...args: unknown[]) =>
    warnings.push(args),
  );
  assert.equal(await send(), "sent");
  assert.deepEqual(paths, []);
  assert.deepEqual(
    warnings.filter((args) => args[0] === "Cannot issue chat tools."),
    [["Cannot issue chat tools."]],
  );
  warn.mock.restore();
  await stream.stopStream(key);
  fs.unlinkSync(folder);
  fail = true;
  await assert.rejects(send());
  assert.equal(paths.length, 1);
  assert.equal(fs.existsSync(paths[0]), false);
  assert.equal(await ping(headers[0]), 401);
  fail = false;
  assert.deepEqual(await Promise.all([send(), send()]), ["sent", "queued"]);
  assert.equal(paths.length, 2);
  assert.ok(fs.existsSync(paths[1]));
  assert.equal(await ping(headers[1]), 200);
  exit({ code: 1, signal: null });
  await Promise.resolve();
  assert.equal(fs.existsSync(paths[1]), false);
  assert.equal(await ping(headers[1]), 401);
  enqueueMessage({
    ownerId: owner,
    sessionId: key,
    id: "queued",
    text: "queued text",
    state: "waiting",
    system: false,
    files: [],
  });
  await sent.promise;
  assert.equal(paths.length, 3);
  assert.ok(fs.existsSync(paths[2]));
  await stream.stopStream(key);
  assert.equal(fs.existsSync(paths[2]), false);
  assert.equal(await ping(headers[2]), 401);
});

test("Codex receives chat tools only when enabled and stop revokes the token", async (t) => {
  const { key, send, ping } = chatStreamFixture(t, "codex");
  const provider = lookupProvider("codex");
  const inputs: Parameters<typeof provider.open>[0][] = [];
  const open: typeof provider.open = (input) => {
    inputs.push(input);
    const unused = () => assert.fail("Unexpected session call");
    const child: ProviderSession = {
      nativeId: "thread",
      events: { [Symbol.asyncIterator]: unused },
      send: () => Promise.resolve({ turnId: "turn" }),
      configure: unused,
      answer: unused,
      cancel: unused,
      history: unused,
      terminal: () => null,
      close() {
        input.onExit?.({ code: 0, signal: null });
        return Promise.resolve();
      },
    };
    input.onOpen?.(child);
    return Promise.resolve(child);
  };
  t.mock.method(provider, "open", open);
  const off = await startToolServer(readToolServerEnabled({}), readChatHistory);
  await send();
  assert.equal(Object.hasOwn(inputs[0], "mcp"), false);
  await stream.stopStream(key);
  off();
  const stop = await startToolServer(
    readToolServerEnabled({ DISPATCH_TOOL_SERVER: "1" }),
    readChatHistory,
  );
  t.after(stop);
  await send();
  const { mcp } = inputs[1];
  assert.ok(mcp);
  assert.equal(mcp.url, "http://127.0.0.1:12345/mcp");
  const header = mcp.http_headers.Authorization;
  assert.equal(await ping(header), 200);
  await stream.stopStream(key);
  assert.equal(await ping(header), 401);
});
