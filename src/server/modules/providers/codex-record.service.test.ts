import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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
const { codexLogPath, createCodexLogMapper } = await import("./utils/index.js");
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
