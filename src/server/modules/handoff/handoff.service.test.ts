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
const {
  deliverHandoff,
  readChatHistory,
  HandoffUnsupported,
  recordHandoffSegment,
  HandoffTranscriptMissing,
} = await import("./index.js");
const { writeHandoff, readHandoff } = await import("./data/index.js");
const chatId = randomUUID();
const a = randomUUID();
const b = randomUUID();
const c = randomUUID();
const input = {
  chatId,
  nativeId: b,
  fromModel: "one",
  toModel: "two",
  message: "now",
};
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
  fs.rmSync(file, { force: true });
  fs.rmSync(path.join(dir, b + ".jsonl"), { force: true });
  fs.writeFileSync(
    file,
    record("past") +
      JSON.stringify({ chat: { op: "append", id: "1", text: " work" } }) +
      "\n",
  );
  writeHandoff(chatId, { segments: [segment(a), segment(b)], deliveries: [] });
});
test("claims before concurrent reads, persists before sending, skips retries and sends only missed history on return", async () => {
  const sent: string[] = [];
  const send = ({ context }: { context: string }) => {
    sent.push(context);
    assert.equal(readHandoff(chatId).deliveries.at(-1)?.status, "pending");
    return Promise.resolve();
  };
  const results = await Promise.all([
    deliverHandoff(input, send),
    deliverHandoff(input, send),
  ]);
  assert.ok(results.includes("delivered"));
  assert.equal(readHandoff(chatId).deliveries[0].status, "delivered");
  await deliverHandoff(input, send);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /full[\s\S]*past work/);
  fs.writeFileSync(path.join(dir, b + ".jsonl"), record("own"));
  fs.appendFileSync(file, record("missed", "2"));
  const state = readHandoff(chatId);
  state.segments.push(segment(a, 1), segment(b, 1));
  writeHandoff(chatId, state);
  await deliverHandoff(input, send);
  assert.equal(sent.length, 2);
  assert.match(sent[1], /delta[\s\S]*missed/);
  assert.doesNotMatch(sent[1], /past|own/);
});
test("pending and thrown sends stay unknown, a fresh native id gets full context", async () => {
  let calls = 0;
  const fail = () => {
    calls++;
    throw new Error("lost");
  };
  assert.equal(await deliverHandoff(input, fail), "unknown");
  assert.equal(readHandoff(chatId).deliveries[0].status, "unknown");
  assert.equal(await deliverHandoff(input, fail), "unknown");
  const state = readHandoff(chatId);
  state.deliveries[0].status = "pending";
  writeHandoff(chatId, state);
  assert.equal(await deliverHandoff(input, fail), "unknown");
  assert.equal(readHandoff(chatId).deliveries[0].status, "unknown");
  assert.equal(calls, 1);
  fs.writeFileSync(path.join(dir, b + ".jsonl"), "");
  state.segments.push(segment(c));
  writeHandoff(chatId, state);
  let text = "";
  await deliverHandoff({ ...input, nativeId: c }, (packet) => {
    text = packet.context;
    return Promise.resolve();
  });
  assert.match(text, /full[\s\S]*past work/);
});
test("unsupported, secret and empty history leave no pending mark", async () => {
  await assert.rejects(deliverHandoff(input), HandoffUnsupported);
  let calls = 0;
  const send = () => {
    calls++;
    return Promise.resolve();
  };
  await assert.rejects(
    deliverHandoff({ ...input, message: "npm_" + "x".repeat(40) }, send),
    /Secret in message/,
  );
  fs.writeFileSync(file, "");
  assert.equal(await deliverHandoff(input, send), "empty");
  assert.equal(calls, 0);
  assert.deepEqual(readHandoff(chatId).deliveries, []);
});
test("rejects unknown owners, unregistered targets and transcript paths outside the root", async (t) => {
  const send = () => Promise.resolve();
  await assert.rejects(deliverHandoff({ ...input, chatId: c }, send), /chat/);
  await assert.rejects(
    deliverHandoff({ ...input, nativeId: c }, send),
    /native/,
  );
  const { getHistory } = await import("../providers/index.js");
  t.mock.method(getHistory("codex"), "isInsideRoot", () =>
    Promise.resolve(false),
  );
  await assert.rejects(deliverHandoff(input, send), /transcript/);
});

test("Claude clear boundaries reset a returning native thread without replaying images", async () => {
  const { CLAUDE_HOME_DIR } = await import("../../shared/config/index.js");
  const { projectsDirOf } = await import("../providers/index.js");
  const project = projectsDirOf(CLAUDE_HOME_DIR, fs.realpathSync(env.root));
  fs.mkdirSync(project, { recursive: true });
  const { retractTranscriptLine } =
    await import("../../services/orchestration/session-transcript.js");
  const { chatKey } = await import("../chats/index.js");
  retractTranscriptLine(chatKey(chatId), "withdrawn");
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
      segment(b, 0),
    ],
    deliveries: [{ nativeId: b, status: "delivered" }],
  });
  let text = "";
  await deliverHandoff(input, (packet) => {
    text = packet.context;
    return Promise.resolve();
  });
  assert.match(text, /full[\s\S]*fresh/);
  assert.doesNotMatch(text, /past|image|retracted/);
});

test("missing source transcripts fail before marking pending", async () => {
  fs.rmSync(file);
  await assert.rejects(
    deliverHandoff(input, () => Promise.resolve()),
    HandoffTranscriptMissing,
  );
  assert.deepEqual(readHandoff(chatId).deliveries, []);
});
test("segment registration validates ownership and survives a pending send", async () => {
  assert.throws(() => recordHandoffSegment(c, segment(a)), /chat/);
  assert.throws(() => recordHandoffSegment(chatId, segment("../bad")));
  const result = await deliverHandoff(input, () => {
    recordHandoffSegment(chatId, segment(c));
    return Promise.resolve();
  });
  assert.equal(result, "delivered");
  const state = readHandoff(chatId);
  assert.deepEqual(state.segments.at(-1), segment(c));
  assert.equal(state.segments[1].lastDelivered?.[a], "1");
  assert.equal(state.deliveries[0].status, "delivered");
});
test("all blank history has no delivery", async () => {
  fs.writeFileSync(file, record("  ") + record("", "2"));
  assert.equal(
    await deliverHandoff(input, () => Promise.reject(new Error("unexpected"))),
    "empty",
  );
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
  let context = "";
  await deliverHandoff(input, (packet) => {
    context = packet.context;
    return Promise.resolve();
  });
  assert.match(context, /status=stopped\]\nunfinished/);
});

test("restart restores a withdrawn row without resending the answer", async () => {
  const { hiddenOf, retractTranscriptLine } =
    await import("../../services/orchestration/session-transcript.js");
  const { chatKey } = await import("../chats/index.js");
  const key = chatKey(chatId);
  const withdrawn =
    JSON.stringify({
      chat: { op: "new", id: "w", type: "user", text: "withdrawn" },
    }) + "\n";
  fs.writeFileSync(file, withdrawn + record("answer", "x"));
  retractTranscriptLine(key, "w");
  const sent: string[] = [];
  const send = ({ context }: { context: string }) => {
    sent.push(context);
    return Promise.resolve();
  };
  assert.equal(await deliverHandoff(input, send), "delivered");
  assert.match(sent[0], /answer/);
  assert.doesNotMatch(sent[0], /withdrawn/);
  hiddenOf(key).clear();
  recordHandoffSegment(chatId, segment(a, 1));
  recordHandoffSegment(chatId, segment(b));
  fs.appendFileSync(file, record("fresh", "y"));
  assert.equal(await deliverHandoff(input, send), "delivered");
  assert.match(sent[1], /fresh/);
  assert.doesNotMatch(sent[1], /answer|withdrawn/);
});

test("Claude restart cannot move an invalid JSON row cursor before a delivered answer", async () => {
  const { CLAUDE_HOME_DIR } = await import("../../shared/config/index.js");
  const { projectsDirOf } = await import("../providers/index.js");
  const { hiddenOf, retractTranscriptLine } =
    await import("../../services/orchestration/session-transcript.js");
  const { chatKey } = await import("../chats/index.js");
  const key = chatKey(chatId);
  const project = projectsDirOf(CLAUDE_HOME_DIR, fs.realpathSync(env.root));
  fs.mkdirSync(project, { recursive: true });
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
  writeHandoff(chatId, { segments: [source, segment(b)], deliveries: [] });
  retractTranscriptLine(key, "w1");
  retractTranscriptLine(key, "w2");
  const sent: string[] = [];
  const send = ({ context }: { context: string }) => {
    sent.push(context);
    return Promise.resolve();
  };
  assert.equal(await deliverHandoff(input, send), "delivered");
  assert.match(sent[0], /prompt[\s\S]*answer/);
  assert.doesNotMatch(sent[0], /w1|w2/);
  hiddenOf(key).clear();
  recordHandoffSegment(chatId, { ...source, start: 4 });
  recordHandoffSegment(chatId, segment(b));
  fs.appendFileSync(transcript, answer("fresh") + "\n");
  assert.equal(await deliverHandoff(input, send), "delivered");
  assert.match(sent[1], /delta[\s\S]*fresh/);
  assert.doesNotMatch(sent[1], /answer|prompt|w1|w2/);
  assert.equal(readHandoff(chatId).segments[1].lastDelivered?.[a], "answer:0");
});

test("history includes both providers, preserves delivery state and filters secrets", async () => {
  const root = path.join(
    env.home,
    ".claude",
    "projects",
    fs.realpathSync(env.root).replace(/[^a-zA-Z0-9]/g, "-"),
  );
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(
    path.join(root, b + ".jsonl"),
    JSON.stringify({
      type: "user",
      uuid: randomUUID(),
      message: { role: "user", content: "new question" },
    }) + "\n",
  );
  const state = readHandoff(chatId);
  state.segments[1].provider = "claude";
  writeHandoff(chatId, state);
  const value = await readChatHistory(chatId);
  assert.match(value, /past work[\s\S]*new question/);
  assert.equal(await readChatHistory(chatId), value);
  assert.deepEqual(readHandoff(chatId), state);
  fs.writeFileSync(file, record("npm_" + "x".repeat(40)));
  await assert.rejects(readChatHistory(chatId), /Secret/);
});

test("empty history uses the current native id when present and refuses deleted chats", async () => {
  writeHandoff(chatId, { segments: [], deliveries: [] });
  assert.equal(await readChatHistory(chatId), "");
  const row = table.rows.get(chatId);
  assert.ok(row);
  table.rows.set(chatId, { ...row, provider: "codex", claudeSessionId: a });
  assert.match(await readChatHistory(chatId), /past work/);
  fs.writeFileSync(file, record("x".repeat(70000)) + record("recent", "2"));
  const text = await readChatHistory(chatId);
  assert.match(text, /recent/);
  assert.ok(Buffer.byteLength(text) < 64000);
  table.rows.delete(chatId);
  await assert.rejects(readChatHistory(chatId), /Unknown chat/);
});
