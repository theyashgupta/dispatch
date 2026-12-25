import type { Card } from "../../../shared/types.js";
import fsp from "node:fs/promises";
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { setTranscriptOwner, ownedTranscriptPage, assertTranscriptProvider } =
  await import("./session-transcript.js");

after(() => env.cleanup());

const FIXTURE = new URL(
  "../../test-support/fixtures/transcripts/full-session.jsonl",
  import.meta.url,
);
const root = path.join(env.root, "review", "claude-config");
const outside = path.join(env.root, "elsewhere");
fs.mkdirSync(path.join(root, "projects"), { recursive: true });
fs.mkdirSync(outside, { recursive: true });
fs.copyFileSync(FIXTURE, path.join(outside, "secret.jsonl"));

const files = new Map<string, string>();
setTranscriptOwner("review", (key) => {
  const file = files.get(key);
  return file === undefined
    ? undefined
    : {
        provider: "claude",
        live: true,
        locate: () =>
          Promise.resolve({ path: file, sessionId: key, cwd: "/w", root }),
      };
});

void test("a key whose prefix is no registered owner, or an object method name, finds no transcript", async () => {
  for (const key of [
    "constructor:x",
    "toString:x",
    "__proto__:x",
    "hasOwnProperty:x",
    "unknown:x",
  ]) {
    const page = await ownedTranscriptPage(key, { limit: 50 });
    assert.equal(page.found, false, key);
  }
});

void test("a rooted owner reads a transcript file under its root", async () => {
  const dir = path.join(root, "projects", "-w");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "inside.jsonl");
  fs.copyFileSync(FIXTURE, file);
  files.set("review:inside", file);
  const page = await ownedTranscriptPage("review:inside", { limit: 50 });
  assert.equal(page.found, true);
  assert.ok(page.events.length > 0);
});

void test("a planted folder link out of the root is refused", async () => {
  fs.symlinkSync(outside, path.join(root, "projects", "-linked"));
  files.set(
    "review:dir-link",
    path.join(root, "projects", "-linked", "secret.jsonl"),
  );
  await assert.rejects(ownedTranscriptPage("review:dir-link", { limit: 50 }), {
    name: "ConflictError",
  });
});

void test("a planted file link out of the root is refused", async () => {
  const dir = path.join(root, "projects", "-file");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "link.jsonl");
  fs.symlinkSync(path.join(outside, "secret.jsonl"), file);
  files.set("review:file-link", file);
  await assert.rejects(ownedTranscriptPage("review:file-link", { limit: 50 }), {
    name: "ConflictError",
  });
});

void test("an unknown review key has no transcript", async () => {
  const page = await ownedTranscriptPage("review:gone", { limit: 50 });
  assert.equal(page.found, false);
});

const { getHistory, getProvider, UnknownProviderError } =
  await import("../../modules/providers/index.js");
const thread = "01950c5a-49b8-73d2-8c4d-f7b3b682bffe";

void test("history lookup preserves Claude readers and refuses unknown providers", () => {
  const { usage, ...readers } = getHistory("claude");
  assert.deepEqual(readers, getProvider("claude").history);
  assert.deepEqual(usage(JSON.stringify({ cwd: env.root })), {
    folder: env.root,
  });
  assert.throws(() => getHistory("missing"), UnknownProviderError);
  assert.throws(() => getProvider("codex"), UnknownProviderError);
});

void test("a Codex owner keeps cancelled partial text and reads later appends", async () => {
  const history = getHistory("codex");
  const cwd = env.root;
  const resolve = () =>
    history.resolvePath({ cwd, configDir: root, claudeSessionId: thread });
  assert.equal(await resolve(), null);
  const dir = path.join(env.dispatchDir, "codex-events");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, thread + ".jsonl");
  const at = "2026-01-01T00:00:00Z";
  const event = { type: "chat", id: "a" };
  const rows = [
    {
      event,
      chat: { op: "new", id: "a", type: "assistant", partial: true, text: "a" },
    },
    { event, chat: { op: "append", id: "a", text: "b" } },
    { event, chat: { op: "append", id: "a", text: "c" } },
    {
      event: { type: "turn.ended", status: "cancelled", turnId: "t" },
      usage: {
        contextMax: 500,
        tokens: { input: 3, cacheRead: 2, cacheWrite: 1, output: 4 },
      },
    },
  ];
  fs.writeFileSync(
    file,
    rows
      .map(
        (row, i) =>
          JSON.stringify({ n: i + 1, at, turnId: "t", ...row }) + "\n",
      )
      .join(""),
  );
  setTranscriptOwner("log", () => ({
    provider: "codex",
    live: true,
    locate: async () => ({ path: await resolve(), sessionId: thread, cwd }),
  }));
  const key = "log:partial";
  assertTranscriptProvider(key);
  const page = await ownedTranscriptPage(key, { limit: 10 });
  assert.deepEqual(page.events, [
    { id: "a", seq: 0, at, type: "assistant", text: "abc" },
  ]);
  assert.equal(page.usage?.contextUsed, 6);
  assert.equal(page.usage?.contextMax, 500);
  fs.appendFileSync(
    file,
    JSON.stringify({
      n: 5,
      at,
      event: { type: "chat", id: "b" },
      chat: { op: "new", id: "b", type: "user", text: "next" },
    }) + "\n",
  );
  const next = await ownedTranscriptPage(key, { limit: 10 });
  assert.equal(next.generation, page.generation);
  assert.ok(next.rev > page.rev);
  assert.deepEqual(next.events, [
    ...page.events,
    { id: "b", seq: 1, at, type: "user", text: "next" },
  ]);
});

void test("a Codex card is refused before opening a Claude file", async (t) => {
  const { setBoardRepository } =
    await import("../../store/board-repository.js");
  const { fakeBoardRepository } =
    await import("../../test-support/fake-board-repository.js");
  const card = {
    id: "card",
    workspacePath: env.root,
    activeSessionId: "s",
    sessions: [
      {
        id: "s",
        createdAt: "",
        updatedAt: "",
        provider: "codex",
        claudeSessionId: thread,
        transcriptPath: path.join(root, "projects", "test", "stored.jsonl"),
      },
    ],
  } as Card;
  setBoardRepository(fakeBoardRepository({ getCard: () => card }));
  const stat = t.mock.method(fsp, "stat");
  const open = t.mock.method(fsp, "open");
  const read = t.mock.method(fsp, "readFile");
  assert.throws(() => assertTranscriptProvider(card.id), UnknownProviderError);
  await assert.rejects(
    ownedTranscriptPage(card.id, { limit: 10 }),
    UnknownProviderError,
  );
  assert.equal(stat.mock.callCount(), 0);
  assert.equal(open.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
});

void test("review keys still require a provider adapter", () => {
  setTranscriptOwner("review", () => ({
    provider: "codex",
    live: false,
    locate: () =>
      Promise.resolve({ path: null, sessionId: null, cwd: env.root }),
  }));
  assert.throws(
    () => assertTranscriptProvider("review:codex"),
    UnknownProviderError,
  );
});

test("a second reader skips a hidden page and keeps new rows", async () => {
  const file = path.join(root, "history.jsonl");
  const row = (uuid?: string) =>
    JSON.stringify({ type: "user", uuid, message: { content: "question" } }) +
    "\n";
  fs.writeFileSync(file, row() + row("a") + row("b") + row("c"));
  const key = "history:shared";
  let ranges: {
    requestId: string;
    messageId: string;
    ids: string[];
    files: string[];
  }[] = [];
  setTranscriptOwner("history", () => ({
    provider: "claude",
    stream: true,
    live: true,
    rewind: { ranges },
    locate: () =>
      Promise.resolve({ path: file, sessionId: key, cwd: root, root }),
  }));
  const first = await ownedTranscriptPage(key, { limit: 5 });
  assert.equal(first.events[0].editable, undefined);
  assert.equal(first.events[1].editable, true);
  ranges = [
    { requestId: "request", messageId: "b:0", ids: ["b:0", "c:0"], files: [] },
  ];
  const second = await ownedTranscriptPage(key, { limit: 1 });
  assert.notEqual(second.generation, first.generation);
  assert.deepEqual(
    second.events.map((e) => e.id),
    ["a:0"],
  );
  fs.appendFileSync(file, row("new"));
  assert.deepEqual(
    (await ownedTranscriptPage(key, { limit: 2 })).events.map((e) => e.id),
    ["a:0", "new:0"],
  );
});

void test("a single visible row behind 3000 hidden rows takes bounded reads", async (t) => {
  const key = "large:shared";
  const file = path.join(root, "large.jsonl");
  const uuids = Array.from({ length: 3003 }, (_, i) => "u" + String(i));
  fs.writeFileSync(
    file,
    uuids
      .map(
        (uuid) =>
          JSON.stringify({
            type: "user",
            uuid,
            message: { content: "question" },
          }) + "\n",
      )
      .join(""),
  );
  const ids = uuids.slice(3).map((uuid) => uuid + ":0");
  setTranscriptOwner("large", () => ({
    provider: "claude",
    live: true,
    stream: true,
    rewind: {
      ranges: [{ requestId: "cut", messageId: ids[0], ids, files: [] }],
    },
    locate: () =>
      Promise.resolve({ path: file, sessionId: key, cwd: root, root }),
  }));
  const reads = t.mock.method(getHistory("claude"), "readFrom");
  const page = await ownedTranscriptPage(key, { limit: 1 });
  assert.deepEqual(
    page.events.map((e) => e.id),
    ["u2:0"],
  );
  assert.equal(page.hasOlder, true);
  assert.ok(reads.mock.callCount() < 25);
  const older = await ownedTranscriptPage(key, {
    before: page.events[0].seq,
    limit: 1,
  });
  assert.deepEqual(
    older.events.map((e) => e.id),
    ["u1:0"],
  );
});
