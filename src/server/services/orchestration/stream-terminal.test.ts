import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { ConflictError } from "../../shared/errors/index.js";
import type { LaunchClaudeInput } from "./steps.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { streamTools } = await import("./cleanup.js");
const { continueInTerminal, returnToChat, streamTerminalTools } =
  await import("./stream-terminal.js");
const { ensureTerminal } = await import("./terminal.js");
const { StartStepError } = await import("./steps.js");
await store.load();
after(() => env.cleanup());

const calls: string[] = [];
let busy = false;
let launched: LaunchClaudeInput | undefined;
let launchError: Error | undefined;

streamTools.busy = () => busy;
streamTools.stop = (id) => {
  calls.push(`stop ${id}`);
  return Promise.resolve();
};
Object.assign(streamTerminalTools, {
  account: () =>
    Promise.resolve({ id: "default", configDir: env.root, external: true }),
  launch: (input: LaunchClaudeInput) => {
    launched = input;
    input.onCreated?.();
    return launchError ? Promise.reject(launchError) : Promise.resolve(true);
  },
  ensure: (_cardId: string, _sessionId: string, name: string) => {
    calls.push(`ensure ${name}`);
    return Promise.resolve();
  },
  kill: (name: string | undefined) => {
    calls.push(`kill ${name}`);
    return Promise.resolve();
  },
});

beforeEach(() => {
  calls.length = 0;
  busy = false;
  launched = undefined;
  launchError = undefined;
});

/** A card whose active session runs on the stream runtime with Claude conversation `claudeId`. */
async function chatCard(title: string, claudeId?: string, fork?: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: fork,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  if (claudeId) await store.setClaudeSessionId(created.id, sessionId, claudeId);
  return {
    id: created.id,
    sessionId,
    session: () =>
      store.getCard(created.id)!.sessions!.find((s) => s.id === sessionId)!,
  };
}

void test("continueInTerminal stops the chat, resumes the same conversation in tmux, and attaches it", async () => {
  const c = await chatCard("fork", "conv-1");
  await store.setSessionStateIfSession(c.id, c.sessionId, "api_error");
  await continueInTerminal(c.id);
  assert.deepEqual(launched?.leadingArgs, ["--resume", "conv-1"]);
  assert.equal(launched?.tmuxSession, "dsp-fork");
  assert.equal(launched?.sessionId, c.sessionId);
  assert.deepEqual(calls, [
    `stop ${c.sessionId}`,
    `stop ${c.sessionId}`,
    "ensure dsp-fork",
  ]);
  assert.equal(c.session().tmuxSession, "dsp-fork");
  assert.equal(c.session().state, "idle");
  assert.equal(store.getCard(c.id)!.statusReason ?? null, null);
  assert.equal(store.isStarting(c.id), false);
});

void test("continueInTerminal refuses a busy chat, a chat without a conversation, an open fork, and a tmux card", async () => {
  const running = await chatCard("running", "conv-2");
  busy = true;
  await assert.rejects(continueInTerminal(running.id), ConflictError);
  busy = false;
  const fresh = await chatCard("fresh");
  await assert.rejects(continueInTerminal(fresh.id), ConflictError);
  const open = await chatCard("open", "conv-3", "dsp-open");
  await assert.rejects(continueInTerminal(open.id), ConflictError);
  const tmuxCard = await store.createLocalCard(DEFAULT_BOARD_KEY, "tmux", "");
  await store.completeStart(tmuxCard.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-tmux",
    branch: "tmux",
  });
  await assert.rejects(continueInTerminal(tmuxCard.id), ConflictError);
  assert.equal(launched, undefined);
  assert.deepEqual(calls, []);
});

void test("a failed fork launch kills the partial tmux session and leaves the chat detached", async () => {
  const c = await chatCard("failfork", "conv-4");
  launchError = new Error("repl timeout");
  await assert.rejects(continueInTerminal(c.id), /repl timeout/);
  assert.ok(calls.includes("kill dsp-failfork"));
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(store.isStarting(c.id), false);
  launchError = new StartStepError("starting claude", "pane text", "generic");
  await assert.rejects(continueInTerminal(c.id), {
    name: "UpstreamError",
    message: "terminal-launch-failed",
  });
});

void test("returnToChat detaches, kills the fork, and sets the session idle", async () => {
  const c = await chatCard("back", "conv-5", "dsp-back");
  await store.setSessionStateIfSession(c.id, c.sessionId, "working");
  await returnToChat(c.id);
  assert.deepEqual(calls, ["kill dsp-back"]);
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(c.session().state, "idle");
  assert.notEqual(store.getCard(c.id)!.sessionLost, true);
  await assert.rejects(returnToChat(c.id), ConflictError);
});

void test("ensureTerminal on a dead fork detaches the stream session instead of marking it lost", async () => {
  const c = await chatCard("deadfork", "conv-6", "dsp-deadfork");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-deadfork"), "");
  await ensureTerminal(c.id, c.sessionId, "dsp-deadfork");
  assert.equal(c.session().tmuxSession, undefined);
  assert.notEqual(store.getCard(c.id)!.sessionLost, true);
});

const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");

void test(
  "an idle chat that continues in the terminal with no new prompt leaves In progress",
  { todo: "the continue in terminal action writes the session state only" },
  async () => {
    const c = await chatCard("ruleterminal", "conv-7");
    assert.equal(columnOf(c.id), "in_progress", "setup");
    await continueInTerminal(c.id);
    assert.equal(c.session().tmuxSession, "dsp-ruleterminal");
    assert.equal(c.session().state, "idle");
    assertRule(c.id, false);
  },
);

void test(
  "a return to chat that ends the terminal claude takes the card out of In progress",
  { todo: "the return to chat writes the session state only" },
  async () => {
    const c = await chatCard("rulereturn", "conv-8", "dsp-rulereturn");
    await store.setSessionStateIfSession(c.id, c.sessionId, "working");
    assert.equal(columnOf(c.id), "in_progress", "setup");
    await returnToChat(c.id);
    assert.deepEqual(calls, ["kill dsp-rulereturn"]);
    assert.equal(c.session().state, "idle");
    assertRule(c.id, false);
  },
);
