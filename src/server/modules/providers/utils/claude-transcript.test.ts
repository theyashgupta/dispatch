import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  isTranscriptPath,
  type KeptFile,
  keepLastFile,
  listConversations,
  listSubagents,
  projectsDirOf,
  readTranscriptLines,
  readTranscriptTail,
  resolveTranscriptPath,
} from "./claude-transcript.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "transcript-test-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const CWD = "/Users/someone/dispatch-workspaces/GROUP.9";
const projectDir = path.join(
  root,
  "projects",
  "-Users-someone-dispatch-workspaces-GROUP-9",
);
fs.mkdirSync(projectDir, { recursive: true });

const line = (entry: unknown) => JSON.stringify(entry) + "\n";
const assistant = (text: string) =>
  line({
    type: "assistant",
    message: { role: "assistant", content: [{ type: "text", text }] },
  });
const user = (text: string) =>
  line({ type: "user", message: { role: "user", content: text } });

void test("a large transcript reports its full size and the last assistant text from the tail", async () => {
  const file = path.join(root, "large.jsonl");
  const filler = user("x".repeat(1000));
  fs.writeFileSync(
    file,
    assistant("old answer") + filler.repeat(400) + assistant("Shall I go on?"),
  );
  const tail = await readTranscriptTail(file);
  assert.equal(tail?.size, fs.statSync(file).size);
  assert.ok((tail?.size ?? 0) > 256 * 1024);
  assert.equal(tail?.lastAssistantText, "Shall I go on?");
  assert.ok((tail?.userTexts.length ?? 0) > 0);
  assert.ok(tail?.userTexts.every((t) => t === "x".repeat(1000)));
});

void test("an assistant entry outside the last 256 KiB is not read", async () => {
  const file = path.join(root, "old-only.jsonl");
  fs.writeFileSync(
    file,
    assistant("only answer") + user("y".repeat(1000)).repeat(400),
  );
  const tail = await readTranscriptTail(file);
  assert.equal(tail?.lastAssistantText, null);
});

void test("a missing transcript reads as null", async () => {
  assert.equal(await readTranscriptTail(path.join(root, "absent.jsonl")), null);
});

void test("the fallback order is the stored path, then the session id file, then the newest file", async () => {
  const named = path.join(projectDir, "sid-1.jsonl");
  const newest = path.join(projectDir, "other.jsonl");
  fs.writeFileSync(named, user("a"));
  fs.writeFileSync(newest, user("b"));
  fs.utimesSync(named, new Date(1_000_000), new Date(1_000_000));
  const stored = path.join(root, "stored.jsonl");
  fs.writeFileSync(stored, user("c"));
  const base = { configDir: root, cwd: CWD };

  assert.equal(
    await resolveTranscriptPath({ ...base, stored, claudeSessionId: "sid-1" }),
    stored,
  );
  assert.equal(
    await resolveTranscriptPath({
      ...base,
      stored: path.join(root, "gone.jsonl"),
      claudeSessionId: "sid-1",
    }),
    named,
  );
  assert.equal(
    await resolveTranscriptPath({ ...base, claudeSessionId: "sid-unknown" }),
    newest,
  );
  assert.equal(await resolveTranscriptPath(base), newest);
  assert.equal(
    await resolveTranscriptPath({ ...base, cwd: "/no/such/project" }),
    null,
  );
});

void test("a lookup folder that is not under the projects folder is refused before a disk read", async () => {
  fs.writeFileSync(path.join(root, "projects", "stray.jsonl"), user("x"));
  const stat = mock.method(fsp, "stat");
  const readdir = mock.method(fsp, "readdir");
  try {
    assert.equal(
      await resolveTranscriptPath({
        configDir: root,
        cwd: "",
        claudeSessionId: "stray",
      }),
      null,
    );
    assert.equal(stat.mock.callCount(), 0);
    assert.equal(readdir.mock.callCount(), 0);
  } finally {
    stat.mock.restore();
    readdir.mock.restore();
  }
});

void test("a cwd with an underscore and a space resolves to the folder with both replaced by a dash", async () => {
  const dir = path.join(root, "projects", "-Users-some-one-my-repo-v2");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "only.jsonl");
  fs.writeFileSync(file, user("a"));
  assert.equal(
    await resolveTranscriptPath({
      configDir: root,
      cwd: "/Users/some_one/my repo/v2",
    }),
    file,
  );
});

void test("a cwd behind a symlink resolves to the folder of its real path, as Claude Code names it", async () => {
  const real = fs.realpathSync(fs.mkdtempSync(path.join(root, "real-")));
  const link = path.join(root, "linked");
  fs.symlinkSync(real, link);
  const dir = projectsDirOf(root, real);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "sid-link.jsonl");
  fs.writeFileSync(file, user("a"));
  assert.equal(
    await resolveTranscriptPath({
      configDir: root,
      cwd: link,
      claudeSessionId: "sid-link",
      exact: true,
    }),
    file,
  );
});

void test("a hook transcript path must be an absolute .jsonl under a projects folder", () => {
  assert.equal(isTranscriptPath("/h/.claude/projects/-w/abc.jsonl"), true);
  assert.equal(isTranscriptPath("h/.claude/projects/-w/abc.jsonl"), false);
  assert.equal(isTranscriptPath("/h/.claude/projects/-w/abc.json"), false);
  assert.equal(isTranscriptPath("/h/.claude/other/-w/abc.jsonl"), false);
  assert.equal(isTranscriptPath("/h/.claude/projects/abc.jsonl"), false);
  assert.equal(
    isTranscriptPath("/h/.claude/projects/-w/../../../etc/x.jsonl"),
    false,
  );
  assert.equal(isTranscriptPath(42), false);
});

void test("listConversations lists top level jsonl files by id and ignores nested ones", async () => {
  const dir = path.join(root, "conversations");
  fs.mkdirSync(path.join(dir, "sub"), { recursive: true });
  fs.writeFileSync(path.join(dir, "aaa.jsonl"), "");
  fs.writeFileSync(path.join(dir, "bbb.jsonl"), "");
  fs.writeFileSync(path.join(dir, "notes.txt"), "");
  fs.writeFileSync(path.join(dir, "sub", "nested.jsonl"), "");
  const found = await listConversations(dir);
  assert.deepEqual(found.map((c) => c.id).sort(), ["aaa", "bbb"]);
  assert.ok(found.every((c) => c.bornAtMs > 0));
});

void test("listConversations skips a file whose name is not a valid session id", async () => {
  const dir = path.join(root, "bad-names");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "good-1.jsonl"), "");
  fs.writeFileSync(path.join(dir, ".jsonl"), "");
  fs.writeFileSync(path.join(dir, "-x.jsonl"), "");
  assert.deepEqual(
    (await listConversations(dir)).map((c) => c.id),
    ["good-1"],
  );
});

void test("listConversations leaves out top level agent subagent transcripts", async () => {
  const dir = path.join(root, "agent-names");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "real-1.jsonl"), "");
  fs.writeFileSync(path.join(dir, "agent-a1b2c3.jsonl"), "");
  assert.deepEqual(
    (await listConversations(dir)).map((c) => c.id),
    ["real-1"],
  );
});

void test("listConversations of a missing folder is empty", async () => {
  assert.deepEqual(await listConversations(path.join(root, "nowhere")), []);
});

void test("listConversations falls back to the modified time only when the file system reports no birth time", async () => {
  const dir = path.join(root, "birth-times");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "no-birth.jsonl"), "");
  fs.writeFileSync(path.join(dir, "has-birth.jsonl"), "");
  const stats: Record<string, { birthtimeMs: number; mtimeMs: number }> = {
    "no-birth.jsonl": { birthtimeMs: 0, mtimeMs: 2_000 },
    "has-birth.jsonl": { birthtimeMs: 1_000, mtimeMs: 2_000 },
  };
  const stat = mock.method(fsp, "stat", (file: string) =>
    Promise.resolve({ isFile: () => true, ...stats[path.basename(file)] }),
  );
  try {
    const found = await listConversations(dir);
    const bornAt = Object.fromEntries(found.map((c) => [c.id, c.bornAtMs]));
    assert.deepEqual(bornAt, { "no-birth": 2_000, "has-birth": 1_000 });
  } finally {
    stat.mock.restore();
  }
});

void test("projectsDirOf encodes the working directory the way Claude Code does", () => {
  assert.equal(
    projectsDirOf("/cfg", "/Users/a.b/c_d"),
    path.join("/cfg", "projects", "-Users-a-b-c-d"),
  );
});

void test("listSubagents reads each agent meta file and skips bad names, big files and bad JSON", async () => {
  const main = path.join(projectDir, "sub-session.jsonl");
  const dir = path.join(projectDir, "sub-session", "subagents");
  await fsp.mkdir(dir, { recursive: true });
  const meta = (name: string, body: string) =>
    fs.writeFileSync(path.join(dir, name), body);
  meta(
    "agent-a1.meta.json",
    JSON.stringify({
      agentType: "Explore",
      description: "Find it",
      toolUseId: "toolu_1",
    }),
  );
  meta(
    "agent-a2.meta.json",
    JSON.stringify({ toolUseId: "toolu_2", finished: true }),
  );
  meta("agent-bad.id.meta.json", JSON.stringify({ toolUseId: "toolu_3" }));
  meta(`agent-${"x".repeat(65)}.meta.json`, JSON.stringify({ toolUseId: "t" }));
  meta("agent-broken.meta.json", "{not json");
  meta("agent-notool.meta.json", JSON.stringify({ agentType: "Explore" }));
  meta(
    "agent-huge.meta.json",
    JSON.stringify({ toolUseId: "toolu_4", pad: "p".repeat(70 * 1024) }),
  );
  meta("agent-a1.jsonl", "");
  const found = (await listSubagents(main)).sort((a, b) =>
    a.agentId.localeCompare(b.agentId),
  );
  assert.deepEqual(found, [
    {
      agentId: "a1",
      toolUseId: "toolu_1",
      agentType: "Explore",
      description: "Find it",
      finished: false,
      path: path.join(dir, "agent-a1.jsonl"),
    },
    {
      agentId: "a2",
      toolUseId: "toolu_2",
      finished: true,
      path: path.join(dir, "agent-a2.jsonl"),
    },
  ]);
  assert.deepEqual(
    await listSubagents(path.join(projectDir, "none.jsonl")),
    [],
  );
});

void test("readTranscriptLines returns the tail lines and the write time, or null for a missing file", async () => {
  const file = path.join(projectDir, "lines.jsonl");
  fs.writeFileSync(file, '{"type":"user"}\n{"type":"assistant"}\n');
  const at = new Date("2026-12-01T00:00:00Z");
  fs.utimesSync(file, at, at);
  const tail = await readTranscriptLines(file);
  assert.deepEqual(tail?.lines.filter(Boolean), [
    '{"type":"user"}',
    '{"type":"assistant"}',
  ]);
  assert.equal(tail?.mtimeMs, at.getTime());
  assert.equal(
    await readTranscriptLines(path.join(projectDir, "none.jsonl")),
    null,
  );
});

void test("keepLastFile shows the earlier file and its id only for a short gap after the id changed", () => {
  const memory = new Map<string, KeptFile>();
  assert.deepEqual(keepLastFile(memory, "k", "/a.jsonl", "a", 0), {
    path: "/a.jsonl",
    sessionId: "a",
  });
  assert.deepEqual(keepLastFile(memory, "k", null, "b", 1000), {
    path: "/a.jsonl",
    sessionId: "a",
  });
  assert.deepEqual(keepLastFile(memory, "k", null, "b", 600_000), {
    path: null,
    sessionId: "b",
  });
});

void test("keepLastFile ends on the newest file after two quick clears", () => {
  const memory = new Map<string, KeptFile>();
  keepLastFile(memory, "k", "/a.jsonl", "a", 0);
  assert.equal(keepLastFile(memory, "k", null, "b", 100).path, "/a.jsonl");
  assert.equal(keepLastFile(memory, "k", null, "c", 200).path, "/a.jsonl");
  assert.deepEqual(keepLastFile(memory, "k", "/c.jsonl", "c", 300), {
    path: "/c.jsonl",
    sessionId: "c",
  });
  assert.equal(keepLastFile(memory, "k", null, "c", 400).path, "/c.jsonl");
});

void test("a send offset excludes old lines and preserves the first new line", async () => {
  const file = path.join(root, "sent.jsonl");
  const old = user("界");
  const offset = Buffer.byteLength(old);
  fs.writeFileSync(file, old + user("next"));
  assert.deepEqual((await readTranscriptLines(file, offset))?.lines, [
    user("next").trim(),
    "",
  ]);
  fs.writeFileSync(file, "");
  assert.deepEqual((await readTranscriptLines(file, offset))?.lines, []);
});

void test("a stream stop can include an inline image larger than the default tail", async () => {
  const file = path.join(root, "photo.jsonl");
  const data = "A".repeat(300_000);
  const entry = line({
    type: "user",
    message: { content: [{ type: "image", source: { data } }] },
  });
  fs.writeFileSync(file, entry + user("stop"));
  assert.equal(
    (await readTranscriptLines(file, 0, data.length))?.lines[0].length,
    entry.length - 1,
  );
  assert.equal(
    (await readTranscriptLines(file))?.lines[0],
    user("stop").trim(),
  );
});

void test("tailStart and turnEnd count UTF-8 bytes from the start of the file", async () => {
  const file = path.join(root, "byte-offsets.jsonl");
  const prefix = assistant("界".repeat(100_000));
  const turns = user("café") + assistant("完了 ✓");
  const recap = line({
    type: "system",
    subtype: "away_summary",
    content: "résumé",
  });
  fs.writeFileSync(
    file,
    prefix + turns + recap + "\n" + user("続き").trimEnd(),
  );
  const tail = await readTranscriptTail(file);
  assert.equal(tail?.tailStart, Buffer.byteLength(prefix));
  assert.equal(tail?.turnEnd, Buffer.byteLength(prefix + turns));
});

void test("a short window with no complete turn has zero offsets", async () => {
  const file = path.join(root, "no-turn.jsonl");
  fs.writeFileSync(
    file,
    line({ type: "summary", summary: "✓" }) + "\n" + user("答").trimEnd(),
  );
  const tail = await readTranscriptTail(file);
  assert.equal(tail?.tailStart, 0);
  assert.equal(tail?.turnEnd, 0);
});
