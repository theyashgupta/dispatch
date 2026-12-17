import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { BUSY_PANE, installFakeTmux } from "../../test-support/fake-tmux.js";
import { holdTestQuestion } from "../../test-support/held-question.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { setupSupervisedBoard, SBX } =
  await import("../../test-support/supervised-session.js");
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../../test-support/fake-claude-stream.js");
const { startStream, stopAllStreams, streamStatus } =
  await import("../../services/orchestration/stream-session.js");
const { sessionTools, userSendInput } =
  await import("../../services/orchestration/session-input.js");
const { transcriptPage } =
  await import("../../services/orchestration/session-transcript.js");
const { questionOpen } = await import("../questions/index.js");
const { recordTurnEvent, recordedTurnState } =
  await import("../../services/orchestration/session-turn.js");
const { interruptCard, interruptStreamOwner } = await import("./index.js");
const { interruptTiming } = await import("./interrupt.service.js");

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

/** Write a transcript for a card's active session and store its path. */
async function transcript(cardId: string, lines: string[]): Promise<void> {
  const file = path.join(env.root, `${cardId}-${Date.now()}.jsonl`);
  fs.writeFileSync(file, lines.join("\n") + "\n");
  const card = store.getCard(cardId)!;
  await store.setTranscriptPath(cardId, card.activeSessionId!, file);
}

/** The user texts the chat view shows for a card. */
async function shown(cardId: string): Promise<string[]> {
  const page = await transcriptPage(store.getCard(cardId)!, { limit: 50 });
  return page.events.flatMap((e) =>
    e.type === "user" || e.type === "notice" ? [e.text] : [],
  );
}

/** A card on the stream runtime with a fake process that ran its first turn and is idle. */
async function streamCard(title: string, turns: unknown[][]) {
  const card = await store.createLocalCard(SBX, title, "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `fork-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  await store.setSessionRuntime(card.id, sessionId, "stream");
  await store.detachSessionTerminal(card.id, sessionId);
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

/** A tmux card whose pane shows `pane`, and the pane Claude shows after the key. */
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

/** The count of send-keys calls of one key to a session. */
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
  await userSendInput(store.getCard(c.id)!, "my question");
  await transcript(c.id, [user("u1", "my question"), STOP("m1")]);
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
  await transcript(c.id, [user("u1", "ticket prompt"), STOP("m1")]);
  const card = store.getCard(c.id)!;
  await interruptCard(card, card.sessions![0]);
  assert.equal(store.getCard(c.id)!.sessions![0].state, "idle");
  assert.equal(recordedTurnState(c.id, sessionId), "idle");
});

void test("tmux: a box with several lines gets one C-u for each line", async () => {
  const c = await tmuxCard(
    "tm-multi",
    BUSY_PANE,
    "❯ line one\n  line two\n\n  ⏵⏵ bypass permissions on\n",
  );
  await userSendInput(store.getCard(c.id)!, "line one\nline two");
  await transcript(c.id, [user("u1", "line one line two"), STOP("m1")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.equal(result.restoreText, "line one\nline two");
  assert.equal(keyCount(c.name, "C-u"), 2);
});

void test("tmux: a box that holds other text is not cleared", async () => {
  const c = await tmuxCard("tm-draft", BUSY_PANE, BOX("something else"));
  await userSendInput(store.getCard(c.id)!, "my question");
  await transcript(c.id, [user("u1", "my question"), STOP("m1")]);
  const card = store.getCard(c.id)!;
  const result = await interruptCard(card, card.sessions![0]);
  assert.equal(result.restoreText, "my question");
  assert.equal(keyCount(c.name, "C-u"), 0);
});

void test("tmux: a ticket prompt is never given back", async () => {
  const c = await tmuxCard("tm-ticket", BUSY_PANE, BOX(""));
  await transcript(c.id, [user("u1", "ticket text"), STOP("m1")]);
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

void test("tmux: a second stop at once sends no key", async () => {
  const c = await tmuxCard("tm-twice", BUSY_PANE, BOX(""));
  await transcript(c.id, [user("u1", "x"), STOP("m1")]);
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
  await transcript(c.id, [user("u1", "x"), STOP("m1")]);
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
