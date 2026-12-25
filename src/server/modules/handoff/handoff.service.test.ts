import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";
import {
  fakeBoardRepository,
  fakeChatTable,
} from "../../test-support/fake-board-repository.js";
const env = isolateEnv();
after(() => env.cleanup());
const { setBoardRepository } = await import("../../store/board-repository.js");
const table = fakeChatTable();
setBoardRepository(fakeBoardRepository(table));
const { prepareHandoff, needsFreshThread, recordHandoffSegment } =
  await import("./index.js");
const { CLAUDE_HOME_DIR } = await import("../../shared/config/index.js");
const { projectsDirOf, getHistory } = await import("../providers/index.js");
const { hiddenOf, retractTranscriptLine } =
  await import("../../services/orchestration/session-transcript.js");
const { chatKey } = await import("../chats/index.js");
const { writeHandoff, readHandoff } = await import("./data/index.js");
const chatId = randomUUID();
const a = randomUUID();
const b = randomUUID();
const c = randomUUID();
const key = chatKey(chatId);
const project = projectsDirOf(CLAUDE_HOME_DIR, fs.realpathSync(env.root));
fs.mkdirSync(project, { recursive: true });
const claudeFile = path.join(project, b + ".jsonl");
const dir = path.join(env.dispatchDir, "codex-events");
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, a + ".jsonl");
const segment = (nativeId: string, start = 0) => ({
  nativeId,
  provider: "codex" as const,
  start,
  lastDelivered: null,
});
function record(text: string, id = "1") {
  return (
    JSON.stringify({ chat: { op: "new", id, type: "assistant", text } }) + "\n"
  );
}
beforeEach(() => {
  table.rows.set(chatId, {
    id: chatId,
    provider: "codex",
    claudeSessionId: a,
    handoffSegments: 1,
    title: "test",
    folder: env.root,
    scratch: true,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: "",
    updatedAt: "",
    lastMessageAt: "",
  });
  hiddenOf(key).clear();
  fs.rmSync(claudeFile, { force: true });
  fs.rmSync(file, { force: true });
  fs.rmSync(path.join(dir, b + ".jsonl"), { force: true });
  fs.writeFileSync(
    file,
    record("past") +
      JSON.stringify({ chat: { op: "append", id: "1", text: " work" } }) +
      "\n",
  );
  writeHandoff(chatId, { segments: [segment(a)], deliveries: [] });
});

function chat() {
  const row = table.getChat(chatId);
  assert.ok(row);
  return row;
}

async function open(provider: "claude" | "codex", nativeId: string) {
  const row = chat();
  const next = await prepareHandoff(row, provider, "now", "two", "one");
  await next.includeGapFill();
  const delivery = next.record(nativeId);
  await table.putChat({
    ...row,
    provider,
    claudeSessionId: nativeId,
    handoffSegments: delivery.count,
  });
  return delivery;
}

test("a claim precedes delivery and a return sends only missed history", async () => {
  const first = await open("claude", b);
  assert.equal(readHandoff(chatId).deliveries[0].status, "pending");
  assert.match(first.context ?? "", /full[\s\S]*past work/);
  first.finish(true);
  assert.equal(readHandoff(chatId).deliveries[0].status, "delivered");
  assert.equal(needsFreshThread(chat()), false);
  assert.throws(() => first.finish(true), /Handoff changed/);
  fs.writeFileSync(
    claudeFile,
    JSON.stringify({ type: "user", uuid: "own", message: { content: "own" } }) +
      "\n",
  );
  const back = await open("codex", a);
  assert.match(back.context ?? "", /own/);
  back.finish(true);
  fs.appendFileSync(file, record("missed", "2"));
  const returned = await open("claude", b);
  assert.match(returned.context ?? "", /delta[\s\S]*missed/);
  assert.doesNotMatch(returned.context ?? "", /past|own/);
  returned.finish(true);
});

test("failed and interrupted sends cannot reuse the uncertain native id", async () => {
  const failed = await open("claude", b);
  failed.finish(false);
  assert.equal(readHandoff(chatId).deliveries[0].status, "unknown");
  fs.writeFileSync(claudeFile, "");
  for (const status of ["unknown", "pending"] as const) {
    const saved = readHandoff(chatId);
    saved.deliveries[0].status = status;
    writeHandoff(chatId, saved);
    assert.ok(needsFreshThread(chat()));
    const source = { ...chat(), provider: "codex", claudeSessionId: a };
    const next = await prepareHandoff(source, "claude", "retry", "two");
    assert.equal(next.resumeId, undefined);
    assert.throws(() => next.record(b), /Unexpected native session/);
    assert.deepEqual(readHandoff(chatId), saved);
  }
  const fresh = await open("claude", c);
  assert.match(fresh.context ?? "", /full[\s\S]*past work/);
  assert.equal(readHandoff(chatId).deliveries[0].status, "unknown");
  fresh.finish(true);
  assert.equal(needsFreshThread(chat()), false);
});

test("a secret message and empty history leave no pending claim", async () => {
  await assert.rejects(
    prepareHandoff(chat(), "claude", "npm_" + "x".repeat(40), "two"),
    { kind: "draft", message: "Possible secret" },
  );
  assert.deepEqual(readHandoff(chatId).deliveries, []);
  fs.writeFileSync(file, "");
  const empty = await open("claude", b);
  assert.equal(empty.context, undefined);
  assert.equal(empty.items, undefined);
  assert.deepEqual(readHandoff(chatId).deliveries, [
    { nativeId: b, status: "delivered" },
  ]);
});

test("a resume rejects a mismatched target and transcripts outside the root", async (t) => {
  const first = await open("claude", b);
  first.finish(true);
  fs.writeFileSync(claudeFile, "");
  const next = await prepareHandoff(chat(), "codex", "now", "two");
  assert.equal(next.resumeId, a);
  assert.throws(() => next.record(c), /Unexpected native session/);
  t.mock.method(getHistory("codex"), "isInsideRoot", () =>
    Promise.resolve(false),
  );
  await assert.rejects(
    prepareHandoff(chat(), "codex", "now", "two"),
    /Invalid handoff transcript/,
  );
  assert.equal(readHandoff(chatId).deliveries.length, 1);
});

test("Claude clear boundaries reset a returning native thread without replaying images", async () => {
  retractTranscriptLine(key, "withdrawn");
  const entries = [
    {
      type: "derived-from",
      sessions: [{ id: a, type: "claude_code_session", via: "clear" }],
    },
    {
      type: "user",
      uuid: "withdrawn",
      message: { content: "retracted" },
    },
    {
      type: "user",
      uuid: "line",
      message: {
        content: [{ type: "text", text: "fresh" }, { type: "image" }],
      },
    },
  ];
  fs.writeFileSync(
    path.join(project, c + ".jsonl"),
    entries.map((entry) => JSON.stringify(entry)).join("\n") + "\n",
  );
  writeHandoff(chatId, {
    segments: [
      segment(a),
      { ...segment(b), lastDelivered: { [a]: "1" } },
      { ...segment(c), provider: "claude" },
    ],
    deliveries: [{ nativeId: b, status: "delivered" }],
  });
  fs.writeFileSync(path.join(dir, b + ".jsonl"), "");
  await table.putChat({
    ...chat(),
    provider: "claude",
    claudeSessionId: c,
    handoffSegments: 3,
  });
  const delivery = await open("codex", b);
  assert.match(delivery.context ?? "", /full[\s\S]*fresh/);
  assert.doesNotMatch(delivery.context ?? "", /past|image|retracted/);
  delivery.finish(true);
});

test("missing source transcripts fail before marking pending", async () => {
  fs.rmSync(file);
  await assert.rejects(prepareHandoff(chat(), "claude", "now", "two"), {
    name: "HandoffTranscriptMissing",
  });
  assert.deepEqual(readHandoff(chatId).deliveries, []);
});

test("segment registration validates ownership and survives a pending send", async () => {
  assert.throws(() => recordHandoffSegment(c, segment(a)), /chat/);
  assert.throws(() => recordHandoffSegment(chatId, segment("../bad")));
  const delivery = await open("claude", b);
  const cleared = { ...segment(c), provider: "claude" as const };
  recordHandoffSegment(chatId, cleared);
  delivery.finish(true);
  const state = readHandoff(chatId);
  assert.deepEqual(state.segments.at(-1), cleared);
  assert.equal(state.segments[1].lastDelivered?.[a], "1");
  assert.equal(state.deliveries[0].status, "delivered");
});

test("all blank history has no delivery", async () => {
  fs.writeFileSync(file, record("  ") + record("", "2"));
  const empty = await open("claude", b);
  assert.equal(empty.context, undefined);
  assert.equal(empty.items, undefined);
  assert.equal(needsFreshThread(chat()), false);
});

test("Codex stores stopped turn evidence separately from the answer", async () => {
  const turnId = "turn";
  fs.writeFileSync(
    file,
    [
      {
        turnId,
        chat: {
          op: "new",
          id: "answer",
          type: "assistant",
          text: "unfinished",
        },
      },
      {
        turnId,
        event: { type: "turn.ended", status: "cancelled", code: "interrupted" },
        chat: { op: "new", id: "end", type: "turn" },
      },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n") + "\n",
  );
  const delivery = await open("claude", b);
  assert.match(delivery.context ?? "", /status=stopped\]\nunfinished/);
  delivery.finish(true);
});

test("restart restores a withdrawn row without resending the answer", async () => {
  const withdrawn =
    JSON.stringify({
      chat: { op: "new", id: "w", type: "user", text: "withdrawn" },
    }) + "\n";
  fs.writeFileSync(file, withdrawn + record("answer", "x"));
  retractTranscriptLine(key, "w");
  const first = await open("claude", b);
  assert.match(first.context ?? "", /answer/);
  assert.doesNotMatch(first.context ?? "", /withdrawn/);
  first.finish(true);
  fs.writeFileSync(claudeFile, "");
  hiddenOf(key).clear();
  await open("codex", a);
  fs.appendFileSync(file, record("fresh", "y"));
  const returned = await open("claude", b);
  assert.match(returned.context ?? "", /delta[\s\S]*fresh/);
  assert.doesNotMatch(returned.context ?? "", /answer|withdrawn/);
  returned.finish(true);
});

test("Claude restart cannot move an invalid JSON row cursor before a delivered answer", async () => {
  const transcript = path.join(project, a + ".jsonl");
  const user = (uuid: string) =>
    JSON.stringify({ type: "user", uuid, message: { content: uuid } });
  const answer = (uuid: string) =>
    JSON.stringify({
      type: "assistant",
      uuid,
      message: { content: [{ type: "text", text: uuid }] },
    });
  const lines = [
    user("w1"),
    user("w2"),
    user("prompt"),
    "{",
    answer("answer"),
    "{",
  ];
  fs.writeFileSync(transcript, lines.join("\n") + "\n");
  const source = { ...segment(a), provider: "claude" as const };
  writeHandoff(chatId, { segments: [source], deliveries: [] });
  await table.putChat({ ...chat(), provider: "claude" });
  retractTranscriptLine(key, "w1");
  retractTranscriptLine(key, "w2");
  const first = await open("codex", b);
  assert.match(first.context ?? "", /prompt[\s\S]*answer/);
  assert.doesNotMatch(first.context ?? "", /w1|w2/);
  first.finish(true);
  fs.writeFileSync(path.join(dir, b + ".jsonl"), "");
  hiddenOf(key).clear();
  await open("claude", a);
  fs.appendFileSync(transcript, answer("fresh") + "\n");
  const returned = await open("codex", b);
  assert.match(returned.context ?? "", /delta[\s\S]*fresh/);
  assert.doesNotMatch(returned.context ?? "", /answer|prompt|w1|w2/);
  returned.finish(true);
  assert.equal(readHandoff(chatId).segments[1].lastDelivered?.[a], "answer:0");
});

test("a missing return file gets full history on a new id and an abandoned claim stays unknown", async () => {
  const returning = {
    ...chat(),
    provider: "claude",
    claudeSessionId: randomUUID(),
    handoffSegments: 2,
  };
  const state = readHandoff(chatId);
  state.segments.push(segment(b));
  state.deliveries.push({ nativeId: b, status: "pending" });
  writeHandoff(chatId, state);
  const prepared = await prepareHandoff(returning, "codex", "send", "model");
  assert.equal(prepared.resumeId, undefined);
  assert.deepEqual(readHandoff(chatId), state);
  const delivery = prepared.record(randomUUID());
  assert.match(delivery.context ?? "", /full[\s\S]*past work/);
  delivery.finish(false);
  assert.deepEqual(
    readHandoff(chatId).deliveries.map((d) => d.status),
    ["unknown", "unknown"],
  );
});

test("a clear discards an uncommitted replacement and its delivery claim", () => {
  writeHandoff(chatId, {
    segments: [segment(a), segment(b)],
    deliveries: [{ nativeId: b, status: "pending" }],
  });
  recordHandoffSegment(chatId, { provider: "claude", nativeId: c, start: 0 });
  assert.deepEqual(readHandoff(chatId), {
    segments: [segment(a), { ...segment(c), provider: "claude" }],
    deliveries: [],
  });
});
