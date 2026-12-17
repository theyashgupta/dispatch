import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import {
  installFakeTmux,
  BUSY_PANE,
  IDLE_PANE,
} from "../../test-support/fake-tmux.js";
import { holdTestQuestion } from "../../test-support/held-question.js";
import {
  fakeStreamArgv,
  writeFakeClaudeStream,
} from "../../test-support/fake-claude-stream.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Card } from "../../../shared/types.js";
import type { LaunchClaudeInput } from "./steps.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const stream = await import("./stream-session.js");
const { continueInTerminal, streamTerminalTools } =
  await import("./stream-terminal.js");
const {
  chatMoveCandidates,
  moveCardsToChat,
  moveToChat,
  runQueuedChatMove,
  staticRefusal,
} = await import("./move-to-chat.js");
const { forgetTurnState, recordTurnEvent } = await import("./session-turn.js");
const { upsertAccount, accountDir } = await import("./claude-accounts.js");
const { moveOrQueue } = await import("./session-account-apply.js");
const { applyHookEvent } = await import("./hook-events.js");
await store.load();

const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

async function addAccountB(): Promise<void> {
  await upsertAccount({
    id: ACCOUNT_B,
    email: "b@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(ACCOUNT_B), { recursive: true });
}

const script = writeFakeClaudeStream(env.binDir);
after(async () => {
  await stream.stopAllStreams();
  env.cleanup();
});

beforeEach(() => {
  fake.reset();
  setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });
});

const tmuxCalls = () => {
  const log = path.join(fake.state, "calls.log");
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n") : [];
};

/** A card whose active session runs Claude in tmux pane `dsp-<title>`. */
async function terminalCard(title: string, claudeId: string | null = "conv") {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  recordTurnEvent(created.id, sessionId, "Stop", undefined);
  if (claudeId !== null) {
    await store.setClaudeSessionId(
      created.id,
      sessionId,
      `${claudeId}-${title}`,
    );
  }
  return {
    id: created.id,
    sessionId,
    card: () => store.getCard(created.id)!,
    session: () =>
      store.getCard(created.id)!.sessions!.find((s) => s.id === sessionId)!,
  };
}

const pane = (title: string, text: string) =>
  fs.writeFileSync(path.join(fake.state, `pane.dsp-${title}`), text);

void test("a move flips the runtime, kills the pane without typing, moves to Needs Input and keeps transcript, cost and account", async () => {
  const c = await terminalCard("move");
  await store.setTranscriptPath(c.id, c.sessionId, "/tmp/t.jsonl");
  await store.addSessionCost(c.id, c.sessionId, 2);
  const before = { column: c.card().column, session: c.session() };

  assert.equal(await moveToChat(c.id), "moved");

  const after = c.session();
  assert.equal(after.runtime, "stream");
  assert.equal(after.tmuxSession, undefined);
  assert.equal(c.card().tmuxSession, undefined);
  assert.equal(after.state, "idle");
  assert.notEqual(c.card().sessionLost, true);
  assert.equal(c.card().column, "needs_input");
  assert.equal(after.transcriptPath, "/tmp/t.jsonl");
  assert.equal(after.cost, 2);
  assert.equal(after.claudeAccountId, before.session.claudeAccountId);
  assert.equal(after.claudeSessionId, "conv-move");
  const calls = tmuxCalls();
  assert.ok(
    calls.some((l) => l.startsWith("kill-") && l.includes("=dsp-move")),
  );
  assert.ok(
    !calls.some(
      (l) => l.startsWith("send-keys") || l.startsWith("paste-buffer"),
    ),
  );
});

void test("the next message resumes the same conversation and adds only the new turn's cost", async () => {
  const c = await terminalCard("resume");
  await store.addSessionCost(c.id, c.sessionId, 1);
  await moveToChat(c.id);
  const dir = fs.mkdtempSync(path.join(env.root, "resume-"));
  const scenario = path.join(dir, "scenario.json");
  const log = path.join(dir, "log.jsonl");
  fs.writeFileSync(
    scenario,
    JSON.stringify({ turns: [[{ type: "result", cost: 0.5 }]], startCost: 1 }),
  );
  const resumeIds: (string | undefined)[] = [];
  stream.setStreamLauncher((_cardId, _sessionId, resumeId) => {
    resumeIds.push(resumeId);
    return Promise.resolve({
      argv: fakeStreamArgv(script, resumeId ? ["--resume", resumeId] : []),
      env: {
        FAKE_CLAUDE_STREAM_SCENARIO: scenario,
        FAKE_CLAUDE_STREAM_LOG: log,
      },
      cwd: dir,
    });
  });
  await stream.sendStream(c.id, c.sessionId, "hello from chat");
  await waitFor(
    () => Promise.resolve(c.session().cost === 1.5),
    5_000,
    `cost, got ${String(c.session().cost)}`,
  );
  assert.deepEqual(resumeIds, ["conv-resume"]);
  await stream.stopStream(c.sessionId);
});

void test("a moved session continues in the terminal with the same conversation", async () => {
  const c = await terminalCard("back");
  await moveToChat(c.id);
  let launched: LaunchClaudeInput | undefined;
  const saved = { ...streamTerminalTools };
  Object.assign(streamTerminalTools, {
    account: () =>
      Promise.resolve({ id: "default", configDir: env.root, external: true }),
    launch: (input: LaunchClaudeInput) => {
      launched = input;
      return Promise.resolve(true);
    },
    ensure: () => Promise.resolve(),
  });
  try {
    await continueInTerminal(c.id);
  } finally {
    Object.assign(streamTerminalTools, saved);
  }
  assert.deepEqual(launched?.leadingArgs, ["--resume", "conv-back"]);
  assert.equal(c.session().tmuxSession, "dsp-back");
  assert.equal(c.session().runtime, "stream");
});

void test("a running turn is refused, and a queued move runs once the turn ends", async () => {
  const c = await terminalCard("busy");
  pane("busy", BUSY_PANE);
  await assert.rejects(moveToChat(c.id), { message: "move-turn-running" });
  assert.equal(await moveToChat(c.id, { whenIdle: true }), "queued");
  assert.equal(c.session().runtime, undefined);

  await runQueuedChatMove(c.id, c.sessionId);
  assert.equal(c.session().runtime, undefined);

  pane("busy", "> \n? for shortcuts\n");
  await runQueuedChatMove(c.id, c.sessionId);
  assert.equal(c.session().runtime, "stream");
  assert.equal(c.session().tmuxSession, undefined);
});

void test("a pane that shows a dialog instead of the input prompt is refused", async () => {
  const c = await terminalCard("dialog");
  pane("dialog", "Do you want to proceed?\n❯ 1. Yes\n  2. No\n");
  await assert.rejects(moveToChat(c.id), { message: "move-turn-unknown" });
  assert.equal(c.session().runtime, undefined);
  assert.equal(c.session().tmuxSession, "dsp-dialog");
});

void test("an unknown conversation id is refused", async () => {
  const c = await terminalCard("noconv", null);
  await assert.rejects(moveToChat(c.id), { message: "move-no-conversation" });
  assert.equal(c.session().tmuxSession, "dsp-noconv");
});

void test("hooks off or on the pane channel is refused", async () => {
  const c = await terminalCard("nohooks");
  setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
  await assert.rejects(moveToChat(c.id), { message: "move-hooks-off" });
  setHooksRuntime({ capable: false, port: 1, statusChannel: "hooks" });
  await assert.rejects(moveToChat(c.id), { message: "move-hooks-off" });
  assert.equal(c.session().runtime, undefined);
});

void test("loop cards, group cards and pull request review panes are refused", async () => {
  const c = await terminalCard("loop");
  const card = c.card();
  assert.equal(staticRefusal({ ...card, source: "group" }), "move-loop-card");
  assert.equal(
    staticRefusal({ ...card, launch: {} } as unknown as Card),
    "move-loop-card",
  );
  const review = await terminalCard("pr-acme-repo-1");
  await assert.rejects(moveToChat(review.id), {
    message: "move-review-session",
  });
});

void test("a chat session or a card without a terminal is refused", async () => {
  const c = await terminalCard("already");
  await moveToChat(c.id);
  await assert.rejects(moveToChat(c.id), { message: "move-not-terminal" });
});

void test("the board list holds only idle movable sessions, and a board move moves only the listed cards", async () => {
  const idle = await terminalCard("listidle");
  const busy = await terminalCard("listbusy");
  const noconv = await terminalCard("listnoconv", null);
  pane("listbusy", BUSY_PANE);
  const listed = (await chatMoveCandidates(DEFAULT_BOARD_KEY)).map(
    (s) => s.cardId,
  );
  assert.ok(listed.includes(idle.id));
  assert.ok(!listed.includes(busy.id));
  assert.ok(!listed.includes(noconv.id));

  const result = await moveCardsToChat(DEFAULT_BOARD_KEY, [idle.id, busy.id]);
  assert.deepEqual(result.moved, [idle.id]);
  assert.deepEqual(result.refused, [
    { cardId: busy.id, error: "move-turn-running" },
  ]);
  assert.equal(noconv.session().runtime, undefined);
});

void test("a failed pane kill leaves the terminal session as it was", async () => {
  const c = await terminalCard("killfail");
  const saved = streamTerminalTools.kill;
  streamTerminalTools.kill = () => Promise.reject(new Error("kill failed"));
  try {
    await assert.rejects(moveToChat(c.id), /kill failed/);
  } finally {
    streamTerminalTools.kill = saved;
  }
  assert.equal(c.session().runtime, undefined);
  assert.equal(c.session().tmuxSession, "dsp-killfail");
  assert.equal(c.card().tmuxSession, "dsp-killfail");
});

/** Write a transcript for a session and age it by `ageMs`. */
async function transcript(
  c: { id: string; sessionId: string },
  lines: unknown[],
  ageMs = 60_000,
) {
  const dir = path.join(env.root, "projects", "move");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${c.sessionId}.jsonl`);
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  const at = new Date(Date.now() - ageMs);
  fs.utimesSync(file, at, at);
  await store.setTranscriptPath(c.id, c.sessionId, file);
}

const ENDED = [
  { type: "user", message: { role: "user", content: "go" } },
  {
    type: "assistant",
    message: {
      role: "assistant",
      stop_reason: "end_turn",
      content: [{ type: "text", text: "done" }],
    },
  },
];

void test("with no hook report since boot, an ended and quiet transcript lets the move through", async () => {
  const c = await terminalCard("txended");
  forgetTurnState(c.id, c.sessionId);
  await transcript(c, ENDED);
  assert.equal(await moveToChat(c.id), "moved");
});

void test("with no hook report since boot, a tool_use without its result is refused", async () => {
  const c = await terminalCard("txtool");
  forgetTurnState(c.id, c.sessionId);
  await transcript(c, [
    ...ENDED,
    {
      type: "assistant",
      message: {
        role: "assistant",
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "t1", name: "Bash" }],
      },
    },
  ]);
  await assert.rejects(moveToChat(c.id), { message: "move-turn-unconfirmed" });
  assert.equal(await moveToChat(c.id, { whenIdle: true }), "queued");
  assert.equal(c.session().tmuxSession, "dsp-txtool");
});

void test("with no hook report since boot, a transcript written inside the quiet period is refused", async () => {
  const c = await terminalCard("txfresh");
  forgetTurnState(c.id, c.sessionId);
  await transcript(c, ENDED, 2_000);
  await assert.rejects(moveToChat(c.id), { message: "move-turn-unconfirmed" });
});

void test("with no hook report since boot, a missing or unreadable transcript is refused", async () => {
  const c = await terminalCard("txmissing");
  forgetTurnState(c.id, c.sessionId);
  await assert.rejects(moveToChat(c.id), { message: "move-turn-unconfirmed" });
  await store.setTranscriptPath(
    c.id,
    c.sessionId,
    path.join(env.root, "projects", "move", "gone.jsonl"),
  );
  await assert.rejects(moveToChat(c.id), { message: "move-turn-unconfirmed" });
  assert.equal(c.session().tmuxSession, "dsp-txmissing");
});

void test("a hook report of a running turn wins over a transcript that says ended", async () => {
  const c = await terminalCard("txhookbusy");
  recordTurnEvent(c.id, c.sessionId, "UserPromptSubmit", undefined);
  await transcript(c, ENDED);
  await assert.rejects(moveToChat(c.id), { message: "move-turn-running" });
  assert.equal(c.session().tmuxSession, "dsp-txhookbusy");
});

/** Drop the shell marks a typed `/exit` left, since the fake tmux keeps them after a relaunch. */
function claudeInFront(): void {
  for (const name of fs.readdirSync(fake.state)) {
    if (name.startsWith("at-prompt")) fs.rmSync(path.join(fake.state, name));
  }
}

void test("a move to chat right after an account move is accepted", async () => {
  await addAccountB();
  const c = await terminalCard("after-account");
  assert.equal(await moveOrQueue(c.id, ACCOUNT_B), "moved");
  claudeInFront();
  assert.equal(await moveToChat(c.id), "moved");
  assert.equal(c.session().claudeAccountId, ACCOUNT_B);
});

void test("an account move and a move to chat that both wait for the turn both run at its Stop hook", async () => {
  await addAccountB();
  const c = await terminalCard("both-queued");
  pane("both-queued", BUSY_PANE);
  assert.equal(await moveOrQueue(c.id, ACCOUNT_B), "queued");
  assert.equal(await moveToChat(c.id, { whenIdle: true }), "queued");
  pane("both-queued", IDLE_PANE);
  await applyHookEvent(c.id, c.sessionId, { hook_event_name: "Stop" });
  await waitFor(
    () => Promise.resolve(c.session().runtime === "stream"),
    8_000,
    "the move to chat",
  );
  assert.deepEqual(
    [c.session().claudeAccountId, c.session().pendingClaudeAccountId],
    [ACCOUNT_B, undefined],
  );
});

void test("a Stop hook lets the move through while the supervisor still guesses working", async () => {
  const c = await terminalCard("stopped");
  await store.setSessionStateIfSession(c.id, c.sessionId, "working");
  assert.equal(await moveToChat(c.id), "moved");
});

void test("a session with a held question does not move to chat and gets no key", async (t) => {
  const c = await terminalCard("held");
  const held = await holdTestQuestion(t, c.id, c.sessionId);
  const ids = async () =>
    (await chatMoveCandidates(DEFAULT_BOARD_KEY)).map((m) => m.cardId);
  await assert.rejects(moveToChat(c.id), /move-turn-running/);
  assert.equal((await ids()).includes(c.id), false);
  assert.equal(await moveToChat(c.id, { whenIdle: true }), "queued");
  await runQueuedChatMove(c.id, c.sessionId);
  assert.equal(c.session().runtime, undefined);
  assert.equal(c.session().tmuxSession, "dsp-held");
  assert.ok(!tmuxCalls().some((l) => /^(kill-|send-keys)/.test(l)));

  await held.end();
  assert.equal((await ids()).includes(c.id), true);
  await runQueuedChatMove(c.id, c.sessionId);
  assert.equal(c.session().runtime, "stream");
});

const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");

void test("a move to chat of a session whose turn ended takes the card out of In progress", async () => {
  const c = await terminalCard("rulemove");
  assert.equal(columnOf(c.id), "in_progress", "setup");
  assert.equal(await moveToChat(c.id), "moved");
  assert.equal(c.session().state, "idle");
  assert.equal(stream.streamBusy(c.sessionId), false);
  assertRule(c.id, false);
});

void test("moving a terminal to chat suppresses the push", async () => {
  const { id } = await terminalCard("silent-chat");
  await moveToChat(id);
  assert.equal(store.getCard(id)?.notice?.repeat, true);
});
