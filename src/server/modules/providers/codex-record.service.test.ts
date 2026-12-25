import fs from "node:fs";
import http from "node:http";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { after } from "node:test";
import type { TurnDetails } from "./types/index.js";
import type { CodexLogLine } from "./utils/index.js";

const dir = mkdtempSync(join(tmpdir(), "dispatch-record-"));
process.env.DISPATCH_DIR = dir;
after(() => rmSync(dir, { recursive: true, force: true }));
const { createCodexProvider } = await import("./codex-provider.service.js");
const { CodexClient } = await import("./codex-client.service.js");
const { failure, codexLogPath, createCodexLogMapper } =
  await import("./utils/index.js");
const { record } = createCodexProvider();
function log(threadId: string) {
  const path = codexLogPath(threadId);
  assert.ok(path && dirname(path) === join(dir, "codex-events"));
  return path;
}
function lines(path: string) {
  return readFileSync(path, "utf8").trimEnd().split("\n");
}
function rows(path: string) {
  return lines(path).map((line) => JSON.parse(line) as CodexLogLine);
}
function fixture(name: string) {
  return readFileSync(
    new URL(
      "../../test-support/fixtures/codex-turns/" + name + ".jsonl",
      import.meta.url,
    ),
    "utf8",
  )
    .trim()
    .split("\n")
    .map(
      (line) =>
        JSON.parse(line) as {
          method: string;
          params: Record<string, unknown> & { delta?: string };
          result?: {
            thread?: { id: string };
            data?: Record<string, unknown>[];
          };
        },
    );
}
void test("the provider preserves cancelled text across reload and the recorded resume page", async () => {
  const messages = fixture("c-cancel");
  const threadId = messages[0].result?.thread?.id;
  assert.ok(threadId);
  const path = log(threadId);
  const writer = record.open(threadId);
  for (const m of messages) {
    if (m.result) writer.onReply?.("thread/resume", m.result, threadId);
    else writer.onNotification?.(m);
  }
  writer.close();
  assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const expected = messages.map((m) => m.params?.delta).join("");
  assert.ok(expected.endsWith("nineteen\n"));
  function verify() {
    const reader = createCodexLogMapper({ cwd: "" });
    const events = lines(path).flatMap((line) => reader.push(line));
    const partial = events.find((e) => e.type === "assistant");
    assert.ok(partial?.type === "assistant");
    assert.equal(partial.text, expected);
    assert.equal(
      rows(path).filter((r) => r.event?.type === "turn.ended").length,
      1,
    );
  }
  verify();
  const page = fixture("d-resume").find((m) => m.result?.data)?.result?.data;
  assert.ok(page);
  const resumed = record.open(threadId);
  const client = {
    listTurns: () => Promise.resolve({ data: page, nextCursor: null }),
  };
  await resumed.fill(client);
  const size = statSync(path).size;
  await resumed.fill(client);
  assert.equal(statSync(path).size, size);
  resumed.close();
  verify();
  const ids = rows(path).flatMap((r) =>
    r.chat?.op === "new" ? [r.chat.id] : [],
  );
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 11);
  record.delete(threadId);
  assert.equal(existsSync(path), false);
});
void test("a torn line is discarded and a paginated gap adds items before the single end", async () => {
  const threadId = randomUUID();
  const path = log(threadId);
  const turnId = "t";
  const item = { type: "agentMessage", id: "message", text: "hi" };
  const start = {
    method: "turn/started",
    params: { threadId, turn: { id: turnId } },
  };
  const message = {
    method: "item/started",
    params: { threadId, turnId, item },
  };
  const writer = record.open(threadId);
  writer.onNotification?.(start);
  writer.onNotification?.(message);
  writer.close();
  const inode = statSync(path).ino;
  appendFileSync(path, '{"n":99');
  const events: TurnDetails[] = [];
  const resumed = record.open(threadId, (event) => events.push(event));
  resumed.onNotification?.(start);
  resumed.onNotification?.(message);
  const turn = { id: turnId, status: "inProgress", items: [item] };
  await resumed.fill({
    listTurns: () => Promise.resolve({ data: [turn], nextCursor: null }),
  });
  assert.deepEqual(events, []);
  const final = {
    ...turn,
    status: "completed",
    items: [
      { ...item, text: "hello" },
      { type: "contextCompaction", id: "c" },
    ],
  };
  const client = {
    listTurns(id: string, cursor?: string) {
      assert.equal(id, threadId);
      return Promise.resolve(
        cursor
          ? { data: [final], nextCursor: null }
          : { data: [turn], nextCursor: "next" },
      );
    },
  };
  await resumed.fill(client);
  await resumed.fill(client);
  resumed.onNotification?.({
    method: "turn/completed",
    params: { threadId, turn: final },
  });
  resumed.close();
  assert.equal(statSync(path).ino, inode);
  assert.deepEqual(events, [
    { type: "turn.ended", turnId, status: "completed", code: "success" },
  ]);
  assert.deepEqual(
    rows(path).map((r) => [r.n, r.event?.type, r.chat]),
    [
      [1, "turn.started", undefined],
      [
        2,
        "chat",
        { op: "new", id: "message:0", type: "assistant", text: "hi" },
      ],
      [
        3,
        undefined,
        { op: "set", id: "message:0", type: "assistant", text: "hello" },
      ],
      [4, undefined, { op: "new", id: "c", type: "compaction" }],
      [5, "turn.ended", { op: "new", id: "t:turn", type: "turn" }],
    ],
  );
});
void test("invalid names and linked files cannot redirect writes", () => {
  assert.throws(() => record.open("../x"));
  assert.throws(() => record.delete("../x"));
  const id = randomUUID();
  record.open(id).close();
  record.delete(id);
  const target = join(dir, "outside");
  writeFileSync(target, "untouched");
  symlinkSync(target, log(id));
  assert.throws(() => record.open(id));
  assert.equal(readFileSync(target, "utf8"), "untouched");
});
void test("the size limit drops appends and keeps one notice and final text", () => {
  const threadId = randomUUID();
  const path = log(threadId);
  const turnId = "t";
  const item = { type: "agentMessage", id: "m", text: "" };
  const writer = record.open(threadId);
  writer.onNotification?.({
    method: "turn/started",
    params: { threadId, turn: { id: turnId } },
  });
  writer.onNotification?.({
    method: "item/started",
    params: { threadId, turnId, item },
  });
  writer.close();
  const pad = " ".repeat(1024 * 1024);
  for (let n = 3; n <= 66; n++)
    appendFileSync(path, JSON.stringify({ n }) + pad + "\n");
  const resumed = record.open(threadId);
  for (const delta of ["a", "b"])
    resumed.onNotification?.({
      method: "item/agentMessage/delta",
      params: { threadId, turnId, itemId: "m", delta },
    });
  resumed.onNotification?.({
    method: "item/completed",
    params: { threadId, turnId, item: { ...item, text: "ab" } },
  });
  resumed.onNotification?.({
    method: "turn/completed",
    params: { threadId, turn: { id: turnId, status: "completed" } },
  });
  resumed.close();
  const tail = rows(path).slice(66);
  assert.deepEqual(
    tail.map((r) => r.chat?.op),
    ["new", "set", "new"],
  );
  assert.equal(tail[0].chat?.id, "log:limit");
  assert.deepEqual(tail[1].chat, {
    op: "set",
    id: "m:0",
    type: "assistant",
    text: "ab",
  });
  assert.equal(tail[2].event?.type, "turn.ended");
});
void test("a restart uses the previous turn total and the last call for context", () => {
  const first = fixture("b-deny");
  const second = fixture("a-chat");
  const id = first[0].result?.thread?.id;
  assert.ok(id);
  const path = log(id);
  const events: TurnDetails[] = [];
  for (const messages of [first, second]) {
    const writer = record.open(id, (event) => events.push(event));
    for (const m of messages) {
      if (m.result)
        writer.onReply?.(
          m.result.thread
            ? messages === first
              ? "thread/start"
              : "thread/resume"
            : "turn/start",
          m.result,
          id,
        );
      else writer.onNotification?.(m);
    }
    writer.close();
  }
  const totals = events.flatMap((e) => (e.type === "usage" ? [e.usage] : []));
  assert.deepEqual(totals.slice(2), [
    {
      input_tokens: 56,
      cache_read_input_tokens: 12117,
      cache_creation_input_tokens: 0,
      output_tokens: 37,
    },
    {
      input_tokens: 141,
      cache_read_input_tokens: 24287,
      cache_creation_input_tokens: 0,
      output_tokens: 50,
    },
  ]);
  assert.deepEqual(
    rows(path)
      .flatMap((r) => (r.usage?.tokens ? [r.usage.tokens] : []))
      .at(-1),
    { input: 85, cacheRead: 12170, cacheWrite: 0, output: 13 },
  );
});

function recording(onEvent?: (event: TurnDetails) => void) {
  const threadId = randomUUID();
  const events: TurnDetails[] = [];
  const writer = record.open(threadId, (e) => {
    events.push(e);
    onEvent?.(e);
  });
  const notify = (method: string, params: Record<string, unknown>) =>
    writer.onNotification?.({ method, params: { threadId, ...params } });
  const begin = (id: string) => notify("turn/started", { turn: { id } });
  const end = (id: string) =>
    notify("turn/completed", { turn: { id, status: "completed" } });
  const delta = (text: string) =>
    notify("item/agentMessage/delta", {
      turnId: "old",
      itemId: "m",
      delta: text,
    });
  return { writer, events, begin, end, delta, notify, path: log(threadId) };
}
void test("all listed items precede queued messages in list order", async () => {
  const { writer, events, begin, end, path } = recording();
  begin("old");
  const filling = writer.fill({
    listTurns: () =>
      Promise.resolve({
        data: [
          {
            id: "past",
            status: "completed",
            items: [{ type: "userMessage", id: "u", content: [] }],
          },
          {
            id: "old",
            status: "completed",
            items: [{ type: "agentMessage", id: "a", text: "reply" }],
          },
        ],
        nextCursor: null,
      }),
  });
  begin("new");
  end("new");
  assert.equal(events.length, 1);
  await filling;
  writer.close();
  assert.deepEqual(
    rows(path).map((r) => r.chat?.id ?? r.turnId),
    ["old", "u", "a:0", "old:turn", "new", "new:turn"],
  );
  assert.deepEqual(
    events.map((e) => (e.type === "turn.ended" ? e.status : e.turnId)),
    ["old", "completed", "new", "completed"],
  );
});
for (const status of [
  "completed",
  "interrupted",
  "inProgress",
  "failed request",
]) {
  void test("held deltas survive a fill with " + status, async () => {
    const { writer, events, begin, end, delta, notify, path } = recording();
    begin("old");
    notify("item/started", {
      turnId: "old",
      item: { type: "agentMessage", id: "m", text: "hel" },
    });
    const filling = writer.fill({
      listTurns: () =>
        status === "failed request"
          ? Promise.reject(new Error("Unavailable"))
          : Promise.resolve({
              data: [
                {
                  id: "old",
                  status,
                  items:
                    status === "interrupted"
                      ? [{ type: "agentMessage", id: "m", text: "he" }]
                      : [{ type: "agentMessage", id: "m", text: "hello" }],
                },
              ],
              nextCursor: null,
            }),
    });
    delta("lo");
    end("old");
    const heldCount = events.length;
    if (status === "failed request")
      await assert.rejects(filling, /Unavailable/);
    else await filling;
    assert.equal(heldCount, 2);
    writer.close();
    const reader = createCodexLogMapper({ cwd: "" });
    const last = lines(path)
      .flatMap((line) => reader.push(line))
      .find((e) => e.type === "assistant");
    assert.ok(last?.type === "assistant");
    assert.equal(last.text, "hello");
    assert.equal(events.filter((e) => e.type === "turn.ended").length, 1);
  });
}
void test("a failed append preserves delivery through cancellation and socket end", (t) => {
  const { writer, events, begin, delta } = recording();
  t.mock.method(fs, "appendFileSync", () => {
    throw new Error("Full");
  });
  syncBuiltinESMExports();
  try {
    begin("old");
    delta("hi");
    writer.cancel();
    writer.onFailure?.(failure("transport", "closed", "Lost"));
    assert.deepEqual(
      events.map((e) => (e.type === "turn.ended" ? e.status : e.type)),
      ["turn.started", "chat", "cancelled"],
    );
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    writer.close();
  }
});
void test("the client reports a throwing recorder failure callback", async (t) => {
  const stream = Object.assign(new EventEmitter(), { destroy() {} });
  const req = Object.assign(new EventEmitter(), { setTimeout() {}, end() {} });
  let key = "";
  t.mock.method(
    http,
    "request",
    (options: { headers: Record<string, string> }) => {
      key = options.headers["Sec-WebSocket-Key"];
      return req;
    },
  );
  syncBuiltinESMExports();
  const error = new Error("Failure");
  const errors: unknown[] = [];
  const client = new CodexClient("unused", {
    onFailure: () => {
      throw error;
    },
    onCallbackError: (e) => errors.push(e),
  });
  try {
    const pending = client.connect();
    const accept = createHash("sha1")
      .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
      .digest("base64");
    req.emit(
      "upgrade",
      { statusCode: 101, headers: { "sec-websocket-accept": accept } },
      stream,
      Buffer.alloc(0),
    );
    const rejected = assert.rejects(pending, { code: "closed" });
    assert.doesNotThrow(() => stream.emit("end"));
    await rejected;
    assert.deepEqual(errors, [error]);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    client.close();
  }
});

function page(data: Record<string, unknown>[] = []) {
  return { listTurns: () => Promise.resolve({ data, nextCursor: null }) };
}
void test("cancel follows the queued start and precedes the socket failure", async () => {
  const { writer, events, begin } = recording();
  const fill = writer.fill(page());
  begin("old");
  writer.cancel();
  writer.onFailure?.(failure("transport", "closed", "Lost"));
  await fill;
  writer.close();
  assert.deepEqual(events.at(-1), {
    type: "turn.ended",
    turnId: "old",
    status: "cancelled",
    code: "interrupted",
  });
});
void test("a listed final text supersedes every held delta for its item", async () => {
  const { writer, begin, delta, path } = recording();
  begin("old");
  const fill = writer.fill(
    page([
      {
        id: "old",
        status: "completed",
        items: [{ id: "m", type: "agentMessage", text: "answer" }],
      },
    ]),
  );
  delta("answer");
  delta("again");
  await fill;
  writer.close();
  assert.deepEqual(
    rows(path).flatMap((r) => (r.chat?.id === "m:0" ? [r.chat] : [])),
    [{ type: "assistant", text: "answer", id: "m:0", op: "new" }],
  );
});
void test("close drains live text before discarding an outstanding list", async () => {
  const { writer, delta, path } = recording();
  const fill = writer.fill(
    page([
      {
        id: "old",
        status: "completed",
        items: [{ id: "m", type: "agentMessage", text: "history" }],
      },
    ]),
  );
  delta("partial");
  writer.close();
  await fill;
  assert.ok(statSync(path).size);
  assert.deepEqual(rows(path).at(-1)?.chat, {
    id: "m:0",
    type: "assistant",
    text: "partial",
    op: "new",
  });
});
for (const reject of [false, true]) {
  void test(
    "a throwing queued callback still drains the queue on " +
      (reject ? "rejection" : "success"),
    async () => {
      const first = new Error("First");
      const { writer, events, begin, delta, end } = recording((event) => {
        if (event.type === "turn.started") throw first;
        if (event.type === "chat") throw new Error("Second");
      });
      const fill = writer.fill(
        reject
          ? { listTurns: () => Promise.reject(new Error("Unavailable")) }
          : page(),
      );
      begin("old");
      delta("text");
      end("old");
      await assert.rejects(fill, (error) => error === first);
      writer.close();
      assert.deepEqual(
        events.map((e) => e.type),
        ["turn.started", "chat", "turn.ended"],
      );
    },
  );
}
void test("a queued start cannot reopen a listed final turn over a running turn", async () => {
  const { writer, events, begin, end, delta } = recording();
  const fill = writer.fill(
    page([
      {
        id: "old",
        status: "completed",
        items: [{ id: "m", type: "agentMessage", text: "answer" }],
      },
      { id: "new", status: "inProgress", items: [] },
    ]),
  );
  begin("old");
  delta("answer");
  end("old");
  end("new");
  await fill;
  writer.close();
  assert.deepEqual(events, [
    { type: "turn.started", turnId: "new", source: "terminal" },
    { type: "turn.ended", turnId: "new", status: "completed", code: "success" },
  ]);
});

void test("a socket failure during fill blocks adoption until a new start", async () => {
  const { writer, events, begin, end } = recording();
  const fill = writer.fill(
    page([{ id: "old", status: "inProgress", items: [] }]),
  );
  writer.onFailure?.(failure("transport", "closed", "Lost"));
  await fill;
  begin("new");
  end("new");
  writer.close();
  assert.deepEqual(events, [
    { type: "turn.started", turnId: "new", source: "terminal" },
    { type: "turn.ended", turnId: "new", status: "completed", code: "success" },
  ]);
});

void test("a chat notice is a complete Codex log before a thread exists", async () => {
  const { writeCodexChatNotice } = await import("./codex-record.service.js");
  const id = randomUUID();
  writeCodexChatNotice(id, "Moved");
  assert.throws(() => writeCodexChatNotice(id, "Duplicate"));
  const events = lines(log(id)).flatMap((line) =>
    createCodexLogMapper({ cwd: "." }).push(line),
  );
  assert.deepEqual(
    events.map((e) => e.type),
    ["notice"],
  );
  assert.equal(events[0].type === "notice" && events[0].text, "Moved");
  record.delete(id);
  assert.equal(existsSync(log(id)), false);
});

test("thread start and resume preserve the original bytes without chat tools", async (t) => {
  const { encodeFrame, decodeFrames } = await import("./utils/index.js");
  const threadId = randomUUID();
  const mcp = { url: "/mcp", http_headers: { Authorization: "Bearer sample" } };
  const calls: string[] = [];
  const events: TurnDetails[] = [];
  t.mock.method(
    http,
    "request",
    (options: { headers: Record<string, string> }) => {
      const accept = createHash("sha1")
        .update(
          options.headers["Sec-WebSocket-Key"] +
            "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
        )
        .digest("base64");
      const decode = decodeFrames(true);
      const peer = new EventEmitter();
      const stream = Object.assign(peer, {
        end() {},
        resume() {},
        destroy() {},
        write(bytes: Buffer) {
          for (const frame of decode(bytes)) {
            const { method, id, params } = JSON.parse(
              frame.payload.toString(),
            ) as { method: string; id?: number; params?: { config?: unknown } };
            if (id === undefined) continue;
            if (method === "thread/start" || method === "thread/resume")
              calls.push(JSON.stringify(params));
            const result =
              method === "thread/turns/list"
                ? { data: [], nextCursor: null }
                : { thread: { id: threadId }, model: "m" };
            peer.emit(
              "data",
              encodeFrame(1, Buffer.from(JSON.stringify({ id, result }))),
            );
          }
        },
      });
      const req = new EventEmitter();
      return Object.assign(req, {
        setTimeout() {},
        end() {
          req.emit(
            "upgrade",
            { statusCode: 101, headers: { "sec-websocket-accept": accept } },
            stream,
            Buffer.alloc(0),
          );
        },
      });
    },
  );
  syncBuiltinESMExports();
  try {
    const provider = createCodexProvider({
      server: {
        start: () => Promise.resolve({ socketPath: "unused" }),
        stop: () => Promise.resolve(),
      },
    });
    for (const dispatch of [undefined, mcp]) {
      for (const nativeId of [undefined, threadId]) {
        const session = await provider.open({
          sessionId: "chat:a",
          cwd: ".",
          nativeId,
          ...(dispatch && { mcp: dispatch }),
          turn: () => ({ model: null, effort: null, permissionPolicy: [] }),
          lookup: () => undefined,
          onEvent: (e) => events.push(e),
        });
        await session.close();
      }
      const policy = {
        sandbox: "read-only",
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
      };
      const extra = dispatch ? { config: { mcp_servers: { dispatch } } } : {};
      assert.deepEqual(calls.splice(0), [
        JSON.stringify({
          historyMode: "paginated",
          ...extra,
          cwd: ".",
          ...policy,
        }),
        JSON.stringify({ ...extra, ...policy, threadId, excludeTurns: true }),
      ]);
    }
    const saved = readFileSync(log(threadId), "utf8");
    assert.ok(saved.length > 0);
    assert.doesNotMatch(saved + JSON.stringify(events), /Bearer sample/);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
