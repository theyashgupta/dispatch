import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import {
  AUTO_BUSY_PANE,
  BUSY_PANE,
  WARMING_ROW,
  installFakeTmux,
} from "../../test-support/fake-tmux.js";
import { TOOL_INTERRUPT } from "../../test-support/claude-transcripts.js";
import {
  holdTestPermission,
  holdTestQuestion,
} from "../../test-support/held-question.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
fs.writeFileSync(path.join(fake.state, "calls.log"), "");
const { store } = await import("../../store/board.store.js");
const { setupSupervisedBoard, SBX } =
  await import("../../test-support/supervised-session.js");
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../../test-support/fake-claude-stream.js");
const { startStream, stopAllStreams, streamStatus } =
  await import("../../services/orchestration/stream-session.js");
const { sessionTools, userSendInput } =
  await import("../../services/orchestration/session-input.js");
const { setTranscriptOwner, transcriptPage } =
  await import("../../services/orchestration/session-transcript.js");
const { questionOpen } = await import("../questions/index.js");
const { recordTurnEvent, recordedTurnState } =
  await import("../../services/orchestration/session-turn.js");
const { interruptCard, interruptStreamOwner } = await import("./index.js");
const { interruptTiming, transcriptLines } =
  await import("./interrupt.service.js");

await setupSupervisedBoard();
const script = writeFakeClaudeStream(env.binDir);
sessionTools.send = () => Promise.resolve("confirmed");
after(async () => {
  await stopAllStreams();
  env.cleanup();
});

const line = (entry: object): string => JSON.stringify(entry);
const user = (uuid: string, content: unknown): string =>
  line({ type: "user", uuid, message: { role: "user", content } });
const assistant = (uuid: string, content: unknown[]): string =>
  line({ type: "assistant", uuid, message: { role: "assistant", content } });
const STOP = (uuid: string): string =>
  user(uuid, [{ type: "text", text: "[Request interrupted by user]" }]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2]);

void test("interrupt reads lines from an existing Codex chat log", async () => {
  const sessionId = "thread";
  const file = path.join(env.root, "thread.jsonl");
  const lines = [
    line({ event: { type: "turn.started", turnId: "t" } }),
    line({ event: { type: "turn.ended", turnId: "t", status: "cancelled" } }),
  ];
  fs.writeFileSync(file, lines.join("\n") + "\n");
  setTranscriptOwner("codex-chat", () => ({
    provider: "codex",
    live: true,
    locate: () => Promise.resolve({ path: file, sessionId, cwd: env.root }),
  }));
  const result = await transcriptLines({
    ownerId: "chat",
    sessionId,
    transcriptKey: "codex-chat:chat",
  });
  assert.deepEqual(result.filter(Boolean), lines);
});

async function transcript(cardId: string, lines: string[]): Promise<void> {
  const file = path.join(env.root, `${cardId}-${Date.now()}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const card = store.getCard(cardId)!;
  await store.setTranscriptPath(cardId, card.activeSessionId!, file);
}

/** The CLI writes the interrupt marker only after tmux delivers Escape. */
async function interruptTranscript(
  card: { id: string; name: string },
  before: string[],
  after = [STOP("m1")],
): Promise<void> {
  const file = path.join(fake.state, `transcript.${card.name}`);
  fs.writeFileSync(file, before.join("\n") + "\n");
  fs.writeFileSync(
    path.join(fake.state, `interrupt.${card.name}`),
    after.join("\n") + "\n",
  );
  await store.setTranscriptPath(
    card.id,
    store.getCard(card.id)!.activeSessionId!,
    file,
  );
}

async function shown(cardId: string): Promise<string[]> {
  const page = await transcriptPage(store.getCard(cardId)!, { limit: 50 });
  return page.events.flatMap((e) =>
    e.type === "user" || e.type === "notice" ? [e.text] : [],
  );
}

async function createStreamCard(title: string) {
  const card = await store.createLocalCard(SBX, title, "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `fork-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  await store.setSessionRuntime(card.id, sessionId, "stream");
  await store.detachSessionTerminal(card.id, sessionId);
  return { id: card.id, sessionId };
}

async function streamCard(title: string, turns: unknown[][]) {
  const card = await createStreamCard(title);
  const { sessionId } = card;
  const dir = fs.mkdtempSync(path.join(env.root, `${title}-`));
  const scenario = path.join(dir, "scenario.json");
  fs.writeFileSync(scenario, JSON.stringify({ turns }));
  await startStream(
    card.id,
    sessionId,
    {
      argv: fakeStreamArgv(script),
      env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
      cwd: dir,
    },
    "ticket prompt",
  );
  await waitFor(
    () => Promise.resolve(streamStatus(card.id, sessionId).turn === "idle"),
    5_000,
    "first turn done",
  );
  return { id: card.id, sessionId };
}

/** Let the fake process start the turn it was sent, so the interrupt reaches a running turn. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 200));

const WAIT = [{ type: "text", text: "first" }];

void test("stream: a stop before the first output gives the text back and hides the line", async () => {
  const c = await streamCard("stop-early", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "my question");
  await settle();
  await transcript(c.id, [
    user("u1", "ticket prompt"),
    assistant("a1", [{ type: "text", text: "first" }]),
    user("u2", "my question"),
    STOP("m2"),
  ]);
  assert.deepEqual(await shown(c.id), [
    "ticket prompt",
    "my question",
    "Stopped by you",
  ]);
  const result = await interruptCard(
    store.getCard(c.id)!,
    store.getCard(c.id)!.sessions![0],
  );
  assert.deepEqual(result, { stopped: true, restoreText: "my question" });
  assert.deepEqual(await shown(c.id), ["ticket prompt"]);
  assert.equal(streamStatus(c.id, c.sessionId).unsent, null);
});

void test("stream: Stop restores the original turn when another session becomes active", async () => {
  const c = await streamCard("stop-switch", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  const sibling = await store.reserveNewSession(c.id, card.identifier);
  assert.ok(sibling);
  await userSendInput(store.getCard(c.id)!, "keep this");
  await transcript(c.id, [user("u1", "keep this"), STOP("m1")]);

  const stopping = interruptStreamOwner({
    ownerId: c.id,
    sessionId: c.sessionId,
    transcriptKey: c.id,
  });
  await store.switchActiveSession(c.id, sibling.sessionId);
  assert.equal(store.getCard(c.id)!.activeSessionId, sibling.sessionId);
  assert.deepEqual(await stopping, { stopped: true, restoreText: "keep this" });
});

void test("stream: Stop reads the replacement transcript when the path changes during the wait", async () => {
  const c = await streamCard("stop-new-path", [WAIT, [{ type: "wait" }]]);
  const old = path.join(env.root, "before-clear.jsonl");
  fs.writeFileSync(old, user("old", "previous turn") + "\n");
  await store.setTranscriptPath(c.id, c.sessionId, old);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "new turn");
  const stopping = interruptCard(card, card.sessions![0]);
  await transcript(c.id, [user("new", "new turn"), STOP("m1")]);
  assert.deepEqual(await stopping, { stopped: true, restoreText: "new turn" });
});

void test("stream: Stop without a transcript cannot take a matching line from a sibling", async () => {
  const c = await streamCard("stop-no-path", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  const sibling = await store.reserveNewSession(c.id, card.identifier);
  assert.ok(sibling);
  const file = path.join(env.root, "sibling.jsonl");
  fs.writeFileSync(
    file,
    [user("other", "same text"), STOP("m2")].join("\n") + "\n",
  );
  await store.setTranscriptPath(c.id, sibling.sessionId, file);
  await userSendInput(card, "same text");
  const stopping = interruptStreamOwner({
    ownerId: c.id,
    sessionId: c.sessionId,
    transcriptKey: c.id,
  });
  await store.switchActiveSession(c.id, sibling.sessionId);
  assert.deepEqual(await stopping, { stopped: true, restoreText: null });
});

void test("stream: a stop during a tool keeps the line and the stopped row, and gives nothing back", async () => {
  const c = await streamCard("stop-tool", [WAIT, [{ type: "wait" }]]);
  await userSendInput(store.getCard(c.id)!, "run it");
  await settle();
  await transcript(c.id, [
    user("u1", "run it"),
    assistant("a1", [{ type: "tool_use", id: "t1", name: "Bash", input: {} }]),
    user("u2", [{ type: "tool_result", tool_use_id: "t1", content: "x" }]),
    STOP("m1"),
  ]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.deepEqual(result, { stopped: true, restoreText: null });
  assert.deepEqual(await shown(c.id), ["run it", "Stopped by you"]);
});

void test("stream: a second stop at once writes nothing and stops nothing", async () => {
  const c = await streamCard("stop-twice", [WAIT, [{ type: "wait" }]]);
  await userSendInput(store.getCard(c.id)!, "twice");
  await settle();
  await transcript(c.id, [user("u1", "twice"), STOP("m1")]);
  const card = store.getCard(c.id)!;
  const [a, b] = await Promise.all([
    interruptCard(card, card.sessions![0]),
    interruptCard(card, card.sessions![0]),
  ]);
  assert.deepEqual(a, { stopped: true, restoreText: "twice" });
  assert.deepEqual(b, { stopped: false, restoreText: null });
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: false,
    restoreText: null,
  });
});

void test("stream: the delivered text comes back before the dropped queued text", async () => {
  const c = await streamCard("stop-queued", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "A");
  await settle();
  assert.equal(await userSendInput(card, "B"), "queued");
  await transcript(c.id, [user("u1", "A"), STOP("m1")]);
  const result = await interruptCard(card, card.sessions![0]);
  assert.deepEqual(result, { stopped: true, restoreText: "A\nB" });
  const status = streamStatus(c.id, c.sessionId);
  assert.equal(status.unsent, null);
  assert.equal(status.queued, 0);
  assert.deepEqual(await shown(c.id), []);
});

void test("stream: when Claude worked, only the queued text comes back", async () => {
  const c = await streamCard("stop-queued-work", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "A");
  await settle();
  await userSendInput(card, "B");
  await transcript(c.id, [
    user("u1", "A"),
    assistant("a1", [{ type: "text", text: "on it" }]),
    STOP("m1"),
  ]);
  const result = await interruptCard(card, card.sessions![0]);
  assert.deepEqual(result, { stopped: true, restoreText: "B" });
  assert.deepEqual(await shown(c.id), ["A", "Stopped by you"]);
});

void test("stream: an attachment message gives its text only", async () => {
  const c = await streamCard("stop-attach", [WAIT, [{ type: "wait" }]]);
  await userSendInput(store.getCard(c.id)!, "look at this", [
    { name: "a.png", data: PNG.toString("base64") },
  ]);
  await settle();
  await transcript(c.id, [
    user("u1", [
      { type: "text", text: "look at this" },
      { type: "image", source: { type: "base64", data: "AAAA" } },
    ]),
    STOP("m1"),
  ]);
  const card = store.getCard(c.id)!;
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: true,
    restoreText: "look at this",
  });
});

void test("stream: an open question is settled by the stop", async () => {
  const c = await streamCard("stop-question", [
    WAIT,
    [{ type: "ask", tool: "Bash", input: { command: "ls" } }],
  ]);
  await userSendInput(store.getCard(c.id)!, "ask me");
  await waitFor(
    () => Promise.resolve(streamStatus(c.id, c.sessionId).requests.length > 0),
    5_000,
    "request open",
  );
  await transcript(c.id, [user("u1", "ask me"), STOP("m1")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.equal(result.stopped, true);
  assert.deepEqual(streamStatus(c.id, c.sessionId).requests, []);
});

void test("stream: no process, or no running turn, is not stopped", async () => {
  assert.deepEqual(
    await interruptStreamOwner({
      ownerId: "gone",
      sessionId: "gone",
      transcriptKey: "gone",
    }),
    { stopped: false, restoreText: null },
  );
  const c = await streamCard("stop-idle", [WAIT]);
  const card = store.getCard(c.id)!;
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: false,
    restoreText: null,
  });
});

async function tmuxCard(title: string, pane: string, after?: string) {
  const card = await store.createLocalCard(SBX, title, "");
  const name = `dsp-${title}`;
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: name,
    branch: title,
  });
  fs.writeFileSync(path.join(fake.state, `pane.${name}`), pane);
  if (after !== undefined)
    fs.writeFileSync(path.join(fake.state, `next.${name}.1`), after);
  return { id: card.id, name };
}

function keyCount(name: string, key: string): number {
  const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  return log
    .split("\n")
    .filter((l) => l.startsWith("send-keys\t") && l.includes(`=${name}:`))
    .filter((l) => l.split("\t").at(-1) === key).length;
}

const BOX = (text: string): string =>
  `❯ ${text}\n\n  ⏵⏵ bypass permissions on\n`;

void test("tmux: Escape on a busy pane, the box cleared when it holds the given back text", async () => {
  const c = await tmuxCard("tm-box", BUSY_PANE, BOX("my question"));
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), BOX(""));
  await userSendInput(store.getCard(c.id)!, "my question");
  await interruptTranscript(c, [user("u1", "my question")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.deepEqual(result, { stopped: true, restoreText: "my question" });
  assert.equal(keyCount(c.name, "Escape"), 1);
  assert.equal(keyCount(c.name, "C-u"), 1);
  assert.deepEqual(await shown(c.id), []);
});

void test("tmux: after the stop the card state and the turn state leave working", async () => {
  const c = await tmuxCard("tm-state", BUSY_PANE, BOX(""));
  const sessionId = store.getCard(c.id)!.activeSessionId!;
  await store.setSessionStateIfSession(c.id, sessionId, "working");
  recordTurnEvent(c.id, sessionId, "UserPromptSubmit", undefined);
  await interruptTranscript(c, [user("u1", "ticket prompt")]);
  const card = store.getCard(c.id)!;
  await interruptCard(card, card.sessions![0]);
  assert.equal(store.getCard(c.id)!.sessions![0].state, "idle");
  assert.equal(recordedTurnState(c.id, sessionId), "idle");
});

void test("tmux: clearing continues when a second capture still shows text", async () => {
  const c = await tmuxCard(
    "tm-multi",
    BUSY_PANE,
    "❯ line one\n  line two\n\n  ⏵⏵ bypass permissions on\n",
  );
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), BOX("line one"));
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.3`), BOX(""));
  await userSendInput(store.getCard(c.id)!, "line one\nline two");
  await interruptTranscript(c, [user("u1", "line one line two")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.equal(result.restoreText, "line one\nline two");
  assert.equal(keyCount(c.name, "C-u"), 2);
});

void test("tmux: a terminal draft comes back and is cleared", async () => {
  const c = await tmuxCard("tm-draft", BUSY_PANE, BOX("something else"));
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), BOX(""));
  await userSendInput(store.getCard(c.id)!, "my question");
  await interruptTranscript(c, [user("u1", "my question")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.equal(result.restoreText, "something else");
  assert.deepEqual(await shown(c.id), ["my question", "Stopped by you"]);
  assert.equal(keyCount(c.name, "C-u"), 1);
});

void test("tmux: a ticket prompt with no refill gives nothing back", async () => {
  const c = await tmuxCard("tm-ticket", BUSY_PANE, BOX(""));
  await interruptTranscript(c, [user("u1", "ticket text")]);
  const card = store.getCard(c.id)!;
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: true,
    restoreText: null,
  });
  assert.equal(keyCount(c.name, "C-u"), 0);
  assert.deepEqual(await shown(c.id), ["ticket text", "Stopped by you"]);
});

void test("tmux: an idle pane gets no key", async () => {
  const c = await tmuxCard("tm-idle", BOX(""));
  const card = store.getCard(c.id)!;
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: false,
    restoreText: null,
  });
  assert.equal(keyCount(c.name, "Escape"), 0);
});

for (const phase of ["waiting", "recovering", "available"] as const) {
  void test(`tmux: stop while a terminal move is ${phase}`, async () => {
    const c = await tmuxCard(`tm-${phase}`, BUSY_PANE, BOX(""));
    const card = store.getCard(c.id)!;
    await interruptTranscript(c, [user("u1", "question")]);
    const session = card.sessions![0];
    await store.setTerminalMove(card.id, session.id, {
      accountId: "other",
      phase,
    });
    const result = await interruptCard(card, session);
    assert.equal(result.stopped, phase === "available");
    assert.equal(keyCount(c.name, "Escape"), phase === "available" ? 1 : 0);
    assert.equal(keyCount(c.name, "C-u"), 0);
  });
}

void test("tmux: a second stop at once sends no key", async () => {
  const c = await tmuxCard("tm-twice", BUSY_PANE, BOX(""));
  await interruptTranscript(c, [user("u1", "x")]);
  const card = store.getCard(c.id)!;
  const [a, b] = await Promise.all([
    interruptCard(card, card.sessions![0]),
    interruptCard(card, card.sessions![0]),
  ]);
  assert.equal(a.stopped, true);
  assert.equal(b.stopped, false);
  assert.equal(keyCount(c.name, "Escape"), 1);
});

void test("tmux: a held question is settled and the stop goes through", async (t) => {
  const c = await tmuxCard("tm-question", BUSY_PANE, BOX(""));
  const sessionId = store.getCard(c.id)!.activeSessionId!;
  const held = await holdTestQuestion(t, c.id, sessionId);
  assert.equal(questionOpen(sessionId), true);
  await interruptTranscript(c, [user("u1", "x")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.equal(result.stopped, true);
  assert.equal(questionOpen(sessionId), false);
  assert.equal(keyCount(c.name, "Escape"), 1);
  await held.reply;
});

void test("tmux: a session that is gone is not stopped and gets no key", async () => {
  const c = await tmuxCard("tm-gone", "");
  fs.writeFileSync(path.join(fake.state, `dead.${c.name}`), "");
  await transcript(c.id, [user("u1", "x"), STOP("m1")]);
  const card = store.getCard(c.id)!;
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: false,
    restoreText: null,
  });
  assert.equal(keyCount(c.name, "Escape"), 0);
  assert.equal(keyCount(c.name, "C-u"), 0);
});

const TEXT_FILE = Buffer.from("notes for the model").toString("base64");

void test("stream: a send during the stop wait is refused with session-busy", async () => {
  const c = await streamCard("stop-busy", [
    WAIT,
    [{ type: "wait", silent: true }],
  ]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "A");
  await settle();
  const wait = interruptTiming.waitMs;
  interruptTiming.waitMs = 700;
  try {
    const stop = interruptCard(card, card.sessions![0]);
    await new Promise((r) => setTimeout(r, 100));
    await assert.rejects(
      userSendInput(card, "during"),
      (e: { code?: string }) => e.code === "session-busy",
    );
    await stop;
  } finally {
    interruptTiming.waitMs = wait;
  }
});

void test("stream: a turn that does not end in time answers stopped with no text and hides nothing", async () => {
  const c = await streamCard("stop-slow", [
    WAIT,
    [{ type: "wait", silent: true }],
  ]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "slow one");
  await settle();
  await transcript(c.id, [user("u1", "slow one"), STOP("m1")]);
  const wait = interruptTiming.waitMs;
  interruptTiming.waitMs = 200;
  try {
    assert.deepEqual(await interruptCard(card, card.sessions![0]), {
      stopped: true,
      restoreText: null,
    });
  } finally {
    interruptTiming.waitMs = wait;
  }
  assert.deepEqual(await shown(c.id), ["slow one", "Stopped by you"]);
});

void test("stream: a queued message with a file gives its typed text, never the file paths", async () => {
  const c = await streamCard("stop-queued-file", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "A");
  await settle();
  await userSendInput(card, "B", [{ name: "n.txt", data: TEXT_FILE }]);
  await transcript(c.id, [user("u1", "A"), STOP("m1")]);
  const result = await interruptCard(card, card.sessions![0]);
  assert.deepEqual(result, { stopped: true, restoreText: "A\nB" });
});

void test("stream: a message that a system send started is not given back", async () => {
  const c = await streamCard("stop-system", [WAIT, [{ type: "wait" }]]);
  const card = store.getCard(c.id)!;
  const { sendStream } =
    await import("../../services/orchestration/stream-session.js");
  await sendStream(c.id, c.sessionId, "Continue", true);
  await settle();
  await transcript(c.id, [user("u1", "Continue"), STOP("m1")]);
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: true,
    restoreText: null,
  });
});

void test("tmux: a refused key keeps the held question", async (t) => {
  const c = await tmuxCard("tm-paused", BUSY_PANE, BOX(""));
  const sessionId = store.getCard(c.id)!.activeSessionId!;
  const held = await holdTestQuestion(t, c.id, sessionId);
  const card = store.getCard(c.id)!;
  const paused = { ...card, paused: { at: "now" } } as unknown as typeof card;
  await assert.rejects(
    interruptCard(paused, card.sessions![0]),
    (e: { code?: string }) => e.code === "session-state-refused",
  );
  assert.equal(questionOpen(sessionId), true);
  assert.equal(keyCount(c.name, "Escape"), 0);
  await held.end();
});

const ruled = (text: string) =>
  `──────\n❯\u00a0${text}\n──────\n${WARMING_ROW}\n`;

void test("tmux: a refill without a transcript restores wrapped text and clears until empty", async () => {
  const word = "界".repeat(100);
  const sent = word + "abc\n\n───\nend";
  const c = await tmuxCard(
    "tm-wrap",
    BUSY_PANE,
    ruled(word + "\n  abc\n\n  ───\n  end"),
  );
  fs.writeFileSync(
    path.join(fake.state, `next.${c.name}.2`),
    ruled("remaining"),
  );
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.3`), ruled(""));
  const card = store.getCard(c.id)!;
  await userSendInput(card, sent);
  recordTurnEvent(c.id, card.activeSessionId!, "UserPromptSubmit", undefined);
  assert.equal(
    (await interruptCard(card, card.sessions![0])).restoreText,
    sent,
  );
  assert.equal(recordedTurnState(c.id, card.activeSessionId!), "idle");
  assert.equal(keyCount(c.name, "C-u"), 2);
  assert.equal((await interruptCard(card, card.sessions![0])).stopped, false);
  assert.equal(keyCount(c.name, "Escape"), 1);
});

void test("tmux: an identical earlier interrupted message remains visible", async () => {
  const c = await tmuxCard("tm-old", BUSY_PANE, ruled("again"));
  await transcript(c.id, [user("old", "again"), STOP("old-stop")]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "again");
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), ruled(""));
  assert.equal(
    (await interruptCard(card, card.sessions![0])).restoreText,
    "again",
  );
  assert.deepEqual(await shown(c.id), ["again", "Stopped by you"]);
});

void test("tmux: an idle warming pane ignores a stale busy hook", async () => {
  const c = await tmuxCard("tm-warm", ruled(""));
  const card = store.getCard(c.id)!;
  recordTurnEvent(c.id, card.activeSessionId!, "UserPromptSubmit", undefined);
  assert.equal((await interruptCard(card, card.sessions![0])).stopped, false);
  assert.equal(keyCount(c.name, "Escape"), 0);
});

void test("tmux: an empty pane can refill after several idle captures", async () => {
  const c = await tmuxCard("tm-late", BUSY_PANE, ruled(""));
  const card = store.getCard(c.id)!;
  await userSendInput(card, "late");
  for (const [i, text] of ["", "", "late"].entries())
    fs.writeFileSync(path.join(fake.state, `poll.${c.name}.${i}`), ruled(text));
  fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), ruled(""));
  assert.equal(
    (await interruptCard(card, card.sessions![0])).restoreText,
    "late",
  );
  assert.equal(keyCount(c.name, "C-u"), 1);
});

void test("tmux: tool interruption keeps the message and clears working without a refill", async () => {
  const c = await tmuxCard(
    "tm-tool",
    AUTO_BUSY_PANE,
    ruled("Press up to edit queued messages"),
  );
  const card = store.getCard(c.id)!;
  await userSendInput(card, "run it");
  await interruptTranscript(
    c,
    TOOL_INTERRUPT.slice(0, 2),
    TOOL_INTERRUPT.slice(2),
  );
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: true,
    restoreText: null,
  });
  assert.equal(recordedTurnState(c.id, card.activeSessionId!), "idle");
  assert.deepEqual(await shown(c.id), ["run it", "Stopped by you"]);
  assert.equal(keyCount(c.name, "C-u"), 0);
});

void test("tmux: an empty box keeps text from the current transcript", async () => {
  const c = await tmuxCard("tm-empty", BUSY_PANE, ruled(""));
  const card = store.getCard(c.id)!;
  await userSendInput(card, "again");
  await interruptTranscript(c, [user("new", "again")]);
  assert.equal(
    (await interruptCard(card, card.sessions![0])).restoreText,
    "again",
  );
  assert.deepEqual(await shown(c.id), []);
});

void test("tmux: clearing a stuck terminal draft is bounded", async () => {
  const c = await tmuxCard("tm-stuck", BUSY_PANE, ruled("/help"));
  const card = store.getCard(c.id)!;
  assert.equal(
    (await interruptCard(card, card.sessions![0])).restoreText,
    "/help",
  );
  assert.equal(keyCount(c.name, "C-u"), 32);
  assert.equal(
    fs.readFileSync(path.join(fake.state, `pane.${c.name}`), "utf8"),
    ruled("/help"),
  );
});

for (const typed of ["look\nhere", ""]) {
  void test(`tmux: an attachment refill gives only the typed text ${JSON.stringify(typed)}`, async (t) => {
    const c = await tmuxCard(
      typed ? "tm-files" : "tm-file-only",
      AUTO_BUSY_PANE,
    );
    const card = store.getCard(c.id)!;
    const delivery = t.mock.method(sessionTools, "send");
    await userSendInput(card, typed, [{ name: "note.txt", data: TEXT_FILE }]);
    const line = delivery.mock.calls[0].arguments[2];
    assert.match(line, /Attached files: .*\.dispatch-uploads/);
    fs.writeFileSync(
      path.join(fake.state, `next.${c.name}.1`),
      ruled(line.replace("uploads", "up\n  loads")),
    );
    fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), ruled(""));
    assert.equal(
      (await interruptCard(card, card.sessions![0])).restoreText,
      typed,
    );
    assert.equal(keyCount(c.name, "C-u"), 1);
  });
}

for (const state of ["permission_prompt", "usage_limit_dialog"] as const) {
  void test(`tmux: ${state} refuses Escape with 409 even without a busy footer`, async () => {
    const c = await tmuxCard("tm-" + state, "❯ 1. Yes\n  2. No\nEsc to cancel");
    const card = store.getCard(c.id)!;
    await assert.rejects(interruptCard(card, { ...card.sessions![0], state }), {
      status: 409,
      code: "session-state-refused",
    });
    assert.equal(keyCount(c.name, "Escape"), 0);
  });
}

for (const [name, row, text] of [
  ["blank", "❯ one\n\n  two", "one\n\ntwo"],
  ["rule", "❯ one\n───\n  two", "one\n───\ntwo"],
  ["bash", "!\u00a0echo hi", "!echo hi"],
  ["slash", "❯ /help", "/help"],
  ["memory", "# remember", "#remember"],
  ["wide", '❯ 界「好」│"字"', '界「好」│"字"'],
  ["ticket", "❯ ticket prompt", "ticket prompt"],
  ["supervisor", "❯ Continue.", "Continue."],
]) {
  void test(`tmux: a ${name} refill without a chat send returns the box and clears it`, async () => {
    const c = await tmuxCard(
      "tm-refill-" + name,
      AUTO_BUSY_PANE,
      `──────\n${row}\n──────\n${WARMING_ROW}`,
    );
    const card = store.getCard(c.id)!;
    const multi = text.includes("\n");
    if (multi)
      fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), ruled("one"));
    fs.writeFileSync(
      path.join(fake.state, `next.${c.name}.${multi ? 3 : 2}`),
      ruled(""),
    );
    assert.equal(
      (await interruptCard(card, card.sessions![0])).restoreText,
      text,
    );
    assert.equal(keyCount(c.name, "C-u"), multi ? 2 : 1);
    assert.equal(
      fs.readFileSync(path.join(fake.state, `pane.${c.name}`), "utf8"),
      ruled(""),
    );
  });
}

void test("tmux: Rewind receives no Escape", async () => {
  const c = await tmuxCard(
    "tm-rewind",
    "──────\n  Rewind\n  ❯ (current)\n  ↑/↓ to navigate · enter to continue · esc to cancel",
  );
  const card = store.getCard(c.id)!;
  assert.equal((await interruptCard(card, card.sessions![0])).stopped, false);
  assert.equal(keyCount(c.name, "Escape"), 0);
});

void test("stream: a stop timeout returns the dropped queue but leaves the active line visible", async () => {
  const c = await streamCard("stop-slow-queue", [
    WAIT,
    [{ type: "wait", silent: true }],
  ]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "active");
  await settle();
  assert.equal(await userSendInput(card, "second"), "queued");
  assert.equal(await userSendInput(card, "third"), "queued");
  await transcript(c.id, [user("u1", "active"), STOP("m1")]);
  const wait = interruptTiming.waitMs;
  interruptTiming.waitMs = 200;
  try {
    assert.deepEqual(await interruptCard(card, card.sessions![0]), {
      stopped: true,
      restoreText: "second\nthird",
    });
    assert.deepEqual(await shown(c.id), ["active", "Stopped by you"]);
  } finally {
    interruptTiming.waitMs = wait;
  }
});

for (const chat of [true, false]) {
  void test(`tmux: an earlier ${chat ? "chat" : "terminal"} end cannot finish a later ticket stop`, async () => {
    const c = await tmuxCard(
      chat ? "tm-chat-end" : "tm-terminal-end",
      AUTO_BUSY_PANE,
      ruled(""),
    );
    await transcript(c.id, []);
    const card = store.getCard(c.id)!;
    const session = card.sessions![0];
    if (chat) await userSendInput(card, "old");
    fs.appendFileSync(
      session.transcriptPath!,
      [
        user("first", "old"),
        line({
          type: "assistant",
          uuid: "done",
          message: {
            role: "assistant",
            stop_reason: "end_turn",
            content: [{ type: "text", text: "finished" }],
          },
        }),
        "",
      ].join("\n"),
    );
    recordTurnEvent(c.id, session.id, "Stop", undefined);
    recordTurnEvent(c.id, session.id, "UserPromptSubmit", undefined);
    const rule = "─".repeat(13);
    fs.writeFileSync(
      path.join(fake.state, `poll.${c.name}.0`),
      `${rule}\n❯ please run\n  tests now\n${rule}`,
    );
    fs.writeFileSync(path.join(fake.state, `next.${c.name}.2`), ruled(""));
    assert.deepEqual(await interruptCard(card, session), {
      stopped: true,
      restoreText: "please run tests now",
    });
    assert.equal(keyCount(c.name, "C-u"), 1);
    assert.deepEqual(await shown(c.id), ["old"]);
  });
}

for (const scenario of [
  "image",
  "large",
  "file",
  "queue",
  "worked",
  "different",
  "unrelated",
  "missing",
]) {
  void test(`stream: attachment-only stop with ${scenario}`, async (t) => {
    const c = await streamCard(`files-${scenario}`, [WAIT, [{ type: "wait" }]]);
    const card = store.getCard(c.id)!;
    const delivery = t.mock.method(sessionTools, "sendStream");
    const image =
      scenario === "large" ? Buffer.concat([PNG, Buffer.alloc(300_000)]) : PNG;
    await userSendInput(card, "", [
      scenario === "file"
        ? { name: "note.txt", data: TEXT_FILE }
        : { name: "a.png", data: image.toString("base64") },
    ]);
    await settle();
    const sent = delivery.mock.calls[0].arguments[2];
    const lines = [user("first", "older"), user("photo", sent)];
    if (scenario === "queue") {
      await userSendInput(card, "next");
      await userSendInput(card, "last");
    }
    if (scenario === "worked")
      lines.push(assistant("a", [{ type: "text", text: "done" }]));
    if (scenario === "unrelated") lines.push(user("other", "something else"));
    if (scenario === "different")
      lines.push(
        user("other", [
          { type: "image", source: { type: "base64", data: "AAAA" } },
        ]),
      );
    if (scenario === "missing") lines.pop();
    await transcript(c.id, [...lines, STOP("stop")]);
    const before = await shown(c.id);
    const restore = ["image", "large", "file"].includes(scenario);
    assert.deepEqual(await interruptCard(card, card.sessions![0]), {
      stopped: true,
      restoreText: scenario === "queue" ? "next\nlast" : restore ? "" : null,
    });
    assert.deepEqual(await shown(c.id), restore ? ["older"] : before);
  });
}

void test("stream: a previous identical upload stays visible when the stopped turn wrote no user line", async (t) => {
  const { getProvider } = await import("../providers/index.js");
  const adapter = getProvider("claude");
  const c = await createStreamCard("files-older");
  let finish!: () => void;
  const exited = new Promise<{ code: number; signal: null }>((resolve) => {
    finish = () => resolve({ code: 0, signal: null });
  });
  let complete!: () => void;
  const spawn: typeof adapter.spawnStream = (_argv, _options, receive) => {
    complete = () => receive(line({ type: "result", subtype: "success" }));
    return {
      exited,
      stop() {
        finish();
        return exited;
      },
      write(frame) {
        if (frame.includes('"interrupt"')) queueMicrotask(complete);
      },
    };
  };
  t.mock.method(adapter, "spawnStream", spawn);
  await startStream(
    c.id,
    c.sessionId,
    { argv: [], env: {}, cwd: env.root },
    "ticket prompt",
  );
  complete();
  assert.equal(streamStatus(c.id, c.sessionId).turn, "idle");
  const data = PNG.toString("base64");
  await transcript(c.id, [
    user("old", [
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data },
      },
    ]),
    STOP("old-stop"),
  ]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "", [{ name: "again.png", data }]);
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: true,
    restoreText: null,
  });
  const { events } = await transcriptPage(card, { limit: 50 });
  assert.equal(events.length, 2);
  const [previous, stop] = events;
  assert.equal(previous.type, "user");
  assert.equal(previous.id, "old:0");
  assert.equal(previous.text, "");
  assert.deepEqual(
    previous.attachments?.map(({ name, kind, mime, size }) => ({
      name,
      kind,
      mime,
      size,
    })),
    [{ name: "again.png", kind: "image", mime: "image/png", size: PNG.length }],
  );
  assert.equal(stop.type, "notice");
  assert.equal(stop.text, "Stopped by you");
});

for (const worked of [false, true]) {
  void test(`stream: queued uploads after a turn ${worked ? "with" : "without"} output`, async () => {
    const c = await streamCard(worked ? "upload-worked" : "upload-active", [
      WAIT,
      [{ type: "wait" }],
    ]);
    const card = store.getCard(c.id)!;
    await userSendInput(card, "active");
    await settle();
    for (const name of ["first.png", "last.png"]) {
      assert.equal(
        await userSendInput(card, "", [{ name, data: PNG.toString("base64") }]),
        "queued",
      );
    }
    const lines = [user("active", "active")];
    if (worked) lines.push(assistant("a", [{ type: "text", text: "done" }]));
    await transcript(c.id, [...lines, STOP("stop")]);
    assert.deepEqual(await interruptCard(card, card.sessions![0]), {
      stopped: true,
      restoreText: worked ? "" : "active",
    });
    assert.deepEqual(
      await shown(c.id),
      worked ? ["active", "Stopped by you"] : [],
    );
    assert.equal(
      streamStatus(c.id, c.sessionId).notice,
      worked
        ? "1 queued message was not sent: the turn was stopped."
        : "2 queued messages were not sent: the turn was stopped.",
    );
  });
}

for (const dialog of [true, false]) {
  void test(
    "tmux Stop releases a permission without approval " +
      (dialog ? "in the dialog" : "before the dialog"),
    async (t) => {
      const pane = dialog
        ? fs.readFileSync(
            new URL(
              "../../test-support/fixtures/panes/permission-d-held.txt",
              import.meta.url,
            ),
            "utf8",
          )
        : BUSY_PANE;
      const c = await tmuxCard("tm-perm-" + String(dialog), pane, BOX(""));
      const { openPermissionWait } = await import("../card-status/index.js");
      await openPermissionWait(
        c.id,
        store.getCard(c.id)!.activeSessionId!,
        "Bash",
      );
      const card = store.getCard(c.id)!;
      const session = card.sessions![0];
      const held = await holdTestPermission(t, c.id, session.id);
      await assert.rejects(userSendInput(card, "yes"), {
        code: "session-state-refused",
      });
      await interruptTranscript(c, [user("u1", "x")]);
      const result = await interruptCard(
        card,
        dialog ? { ...session, state: "permission_prompt" } : session,
      );
      assert.equal(result.stopped, true);
      assert.deepEqual(held.replies, [null]);
      assert.equal(keyCount(c.name, "Escape"), 1);
      assert.equal(keyCount(c.name, "Enter"), 0);
      assert.equal(store.getCard(c.id)?.sessions?.[0].state, "idle");
      assert.equal(store.getCard(c.id)?.column, "needs_input");
    },
  );
}

void test("a permission held during send blocks both the line and Enter", async (t) => {
  const c = await tmuxCard("tm-late-perm", BOX(""));
  const card = store.getCard(c.id)!;
  const session = card.sessions![0];
  const { sendLine } =
    await import("../../services/orchestration/supervisor-send.js");
  const { permissionHeld } = await import("../questions/index.js");
  const result = await sendLine(
    card,
    session,
    "yes",
    "user_input",
    { readyMs: 200, settleMs: 0, confirmMs: 0, pollMs: 5 },
    async () => {
      if (!permissionHeld(session.id))
        await holdTestPermission(t, card.id, session.id);
      return null;
    },
  );
  assert.equal(result.reason, "question open");
  assert.equal(keyCount(c.name, "yes"), 0);
  assert.equal(keyCount(c.name, "C-u"), 0);
  assert.equal(keyCount(c.name, "Enter"), 0);
  assert.equal(permissionHeld(session.id), true);
});

void test("an empty capture after C-u blocks typing but leaves the stop mark cleared", async () => {
  const c = await tmuxCard("tm-empty-clear", BOX("draft"), "");
  const card = store.getCard(c.id)!;
  const session = card.sessions![0];
  const { recordTurnStopped, turnStopped } =
    await import("../../services/orchestration/session-turn.js");
  const { sendLine } =
    await import("../../services/orchestration/supervisor-send.js");
  await recordTurnStopped(card.id, session.id);
  const result = await sendLine(card, session, "yes", "user_input");
  assert.equal(result.reason, "capture failed");
  assert.equal(keyCount(c.name, "C-u"), 1);
  assert.equal(keyCount(c.name, "yes"), 0);
  assert.equal(keyCount(c.name, "Enter"), 0);
  assert.equal(turnStopped(card.id, session.id), false);
});

void test("tmux: a command that changes transcripts restores only from the new file", async () => {
  const c = await tmuxCard("tm-clear", BUSY_PANE, ruled(""));
  await transcript(c.id, [user("old", "x".repeat(500))]);
  const card = store.getCard(c.id)!;
  await userSendInput(card, "/clear");
  await interruptTranscript(c, [user("new", "/clear")]);
  assert.deepEqual(await interruptCard(card, card.sessions![0]), {
    stopped: true,
    restoreText: "/clear",
  });
  assert.deepEqual(await shown(c.id), []);
});

void test("force closes the matching stream and reports queued messages", async () => {
  const c = await createStreamCard("stream-force");
  const scenario = path.join(env.root, "force.json");
  fs.writeFileSync(
    scenario,
    JSON.stringify({ turns: [[{ type: "ask", tool: "Read", input: {} }]] }),
  );
  await startStream(
    c.id,
    c.sessionId,
    {
      argv: fakeStreamArgv(script),
      cwd: env.root,
      env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
    },
    "first",
  );
  const { sendStream } =
    await import("../../services/orchestration/stream-session.js");
  const status = () => streamStatus(c.id, c.sessionId);
  const runId = status().runId;
  assert.ok(runId);
  const target = { ownerId: c.id, sessionId: c.sessionId, transcriptKey: c.id };
  const force = (id: string) => interruptStreamOwner(target, undefined, id);
  assert.equal((await force("old")).stopped, false);
  assert.equal(status().runId, runId);
  assert.equal(
    await sendStream(c.id, c.sessionId, "next", false, "next"),
    "queued",
  );
  assert.equal((await force(runId)).stopped, true);
  assert.equal(status().turn, "idle");
  assert.equal(status().alive, false);
  assert.ok(status().notice || status().unsent);
  assert.equal((await force(runId)).stopped, false);
});

void test("when does tmux Force stop kill", async (t) => {
  const { forceTools } = await import("./interrupt.service.js");
  const { getHooksRuntime, setHooksRuntime } =
    await import("../../shared/config/index.js");
  const previous = getHooksRuntime();
  if (previous) t.after(() => setHooksRuntime(previous));
  const kill = t.mock.method(forceTools, "kill", () => Promise.resolve());
  const oldRun = "2026-01-01T00:00:00.000Z";
  const runId = "2026-01-01T00:01:00.000Z";
  const rows = [
    ["hooks", undefined, "busy", true],
    ["hooks", "idle", "busy", true],
    ["hooks", "working", "busy", true],
    ["hooks", "permission_prompt", "dialog", true],
    ["hooks", "working", "old-run", false],
    ["hooks", "working", "idle-pane", false],
    ["hooks", "idle", "after-stop", false],
    ["hooks", "idle", "next-prompt", true],
    ["pane", undefined, "busy", true],
    ["pane", "idle", "busy", true],
    ["pane", "working", "busy", true],
    ["pane", "permission_prompt", "dialog", true],
    ["pane", "working", "old-run", false],
    ["pane", "working", "idle-pane", false],
    ["pane", "idle", "after-stop", true],
  ] as const;
  const dialog = fs.readFileSync(
    new URL(
      "../../test-support/fixtures/panes/permission-d-held.txt",
      import.meta.url,
    ),
    "utf8",
  );
  for (const [statusChannel, state, scenario, shouldKill] of rows) {
    setHooksRuntime({ capable: true, port: 1, statusChannel });
    const label = `tm-force-${statusChannel}-${state ?? "unset"}-${scenario}`;
    const pane =
      scenario === "idle-pane"
        ? BOX("")
        : scenario === "dialog"
          ? dialog
          : BUSY_PANE;
    const stopFirst = scenario === "after-stop" || scenario === "next-prompt";
    const c = await tmuxCard(label, pane, stopFirst ? BOX("") : undefined);
    const sessionId = store.getCard(c.id)?.activeSessionId;
    assert.ok(sessionId);
    await store.setClaudeSessionId(c.id, sessionId, "saved");
    if (stopFirst) {
      await store.setTurnStarted(c.id, sessionId, oldRun);
      await interruptTranscript(c, [user("u1", "first turn")]);
      const first = store.getCard(c.id);
      const active = first?.sessions?.[0];
      assert.ok(first && active);
      assert.equal((await interruptCard(first, active)).stopped, true, label);
      assert.equal(recordedTurnState(c.id, sessionId), "idle", label);
      fs.writeFileSync(path.join(fake.state, `pane.${c.name}`), BUSY_PANE);
      if (scenario === "next-prompt")
        recordTurnEvent(c.id, sessionId, "UserPromptSubmit", undefined);
    } else if (state)
      await store.setSessionStateIfSession(c.id, sessionId, state);
    await store.setTurnStarted(c.id, sessionId, runId);
    const card = store.getCard(c.id);
    const session = card?.sessions?.[0];
    assert.ok(card && session);
    assert.equal(session.state, state, label);
    const force = (id: string) => interruptCard(card, session, undefined, id);
    kill.mock.resetCalls();
    const result = await force(scenario === "old-run" ? oldRun : runId);
    assert.equal(result.stopped, shouldKill, label);
    assert.deepEqual(
      kill.mock.calls.map((call) => call.arguments),
      shouldKill ? [[c.name]] : [],
      label,
    );
    if (!shouldKill) continue;
    const parked = store.getCard(c.id)?.sessions?.[0];
    assert.equal(parked?.state, "released");
    assert.equal(parked?.turnStartedAt, undefined);
    assert.equal(parked?.tmuxSession, undefined);
    assert.equal(parked?.claudeSessionId, "saved");
    assert.equal((await force(runId)).stopped, false, label);
    assert.equal(kill.mock.callCount(), 1, label);
  }
});
