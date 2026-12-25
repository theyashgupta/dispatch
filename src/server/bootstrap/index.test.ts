import fs from "node:fs";
import { Server } from "node:http";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";
import type { QueueRow } from "../modules/chat-queue/index.js";
import type { StreamExit } from "../modules/providers/index.js";

import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { mountApi } = await import("./index.js");
const { serverVersionHeader } = await import("../modules/updates/index.js");
const { remoteAuthRouter } = await import("../routes/remote-auth-gate.js");
const express = (await import("express")).default;

test("version middleware runs before parsers can reject API requests", (t) => {
  const app = express();
  const use = t.mock.method(app, "use");
  mountApi(app, express.Router());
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
const { setBoardRepository } = await import("../store/board-repository.js");
const { getProvider } = await import("../modules/providers/index.js");
const { startToolServer } = await import("../modules/tool-server/index.js");
const { enqueueMessage } = await import("../modules/chat-queue/index.js");
const stream = await import("../services/orchestration/stream-session.js");

test("concurrent chat opens, a failed open, exit, close and queued relaunch own separate files", async (t) => {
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
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    setState: done,
    addCost: done,
    setContextMax: done,
    setModelChoice: done,
    launch: () => Promise.resolve({ argv: ["fake"], env: {}, cwd: env.root }),
  });
  const paths: string[] = [];
  let fail = false;
  let exit: (value: StreamExit) => void = () => assert.fail();
  const sent = deferred<void>();
  t.mock.method(getProvider("claude"), "spawnStream", (argv: string[]) => {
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
      paths.push(file);
    }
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
  });
  const send = () => stream.sendStream(owner, key, "hello", true);
  await send();
  assert.deepEqual(paths, []);
  await stream.stopStream(key);
  t.mock.method(Server.prototype, "listen", function (this: Server) {
    queueMicrotask(() => this.emit("listening"));
    return this;
  });
  t.mock.method(Server.prototype, "address", () => ({ port: 12345 }));
  const stop = await startToolServer();
  t.after(stop);
  fail = true;
  await assert.rejects(send());
  assert.equal(paths.length, 1);
  assert.equal(fs.existsSync(paths[0]), false);
  fail = false;
  assert.deepEqual(await Promise.all([send(), send()]), ["sent", "queued"]);
  assert.equal(paths.length, 2);
  assert.ok(fs.existsSync(paths[1]));
  exit({ code: 1, signal: null });
  await Promise.resolve();
  assert.equal(fs.existsSync(paths[1]), false);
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
});
