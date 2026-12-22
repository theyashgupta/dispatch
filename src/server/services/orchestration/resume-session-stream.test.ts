import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { transcriptRunning } from "../../../shared/chat-activity.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");
const { store } = await import("../../store/board.store.js");
const { reconnectTerminal, resumeSession } =
  await import("./resume-session.js");
await store.load();
after(() => env.cleanup());

async function streamCard(title: string, fork?: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: fork,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  return { id: created.id, sessionId };
}

const tmuxCalls = () => {
  const log = path.join(fake.state, "calls.log");
  return fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
};

void test("resume of a lost stream session clears lost and stopped without starting anything", async () => {
  const { id, sessionId } = await streamCard("lostchat");
  const createdAt = new Date().toISOString();
  await store.setSessionStateIfSession(id, sessionId, "stopped");
  await store.markSessionLost(id, sessionId);
  assert.equal(store.getCard(id)!.sessionLost, true);

  await resumeSession(id);

  const card = store.getCard(id)!;
  const session = card.sessions!.find((s) => s.id === sessionId)!;
  assert.equal(card.sessionLost, false);
  assert.equal(session.tmuxSession, undefined);
  assert.equal(card.tmuxSession, undefined);
  assert.equal(session.state, "idle");
  assert.equal(session.runtime, "stream");
  assert.ok(session.turnEndedAt);
  assert.equal(
    transcriptRunning(
      [
        {
          id: "old",
          seq: 1,
          at: createdAt,
          type: "tool",
          name: "Read",
          summary: "Read a",
          detail: { kind: "read", path: "a" },
        },
      ],
      session.turnEndedAt,
    ),
    false,
  );
  assert.ok(!tmuxCalls().includes("new-session"));
});

void test("resume of a healthy stream session writes nothing", async () => {
  const { id, sessionId } = await streamCard("healthychat");
  await store.setSessionStateIfSession(id, sessionId, "working");
  const before = JSON.stringify(store.getCard(id));
  await resumeSession(id);
  assert.equal(JSON.stringify(store.getCard(id)), before);
});

void test("reconnect of a stream session whose fork died detaches the fork and keeps the session live", async () => {
  const { id, sessionId } = await streamCard("deadfork", "dsp-deadfork");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-deadfork"), "");

  await reconnectTerminal(id);

  const card = store.getCard(id)!;
  assert.equal(card.tmuxSession, undefined);
  assert.notEqual(card.sessionLost, true);
  assert.equal(
    card.sessions!.find((s) => s.id === sessionId)!.tmuxSession,
    undefined,
  );
});

void test("a manual resume of a lost stream card starts nothing and takes the card out of In progress", async () => {
  const { id, sessionId } = await streamCard("ruleresume");
  await store.markSessionLost(id, sessionId);
  assert.equal(columnOf(id), "in_progress", "setup");
  await resumeSession(id);
  assert.equal(store.getCard(id)?.sessionLost, false);
  assertRule(id, false);
});

void test("a lost stream does not carry its old turn or pending work into resume", async () => {
  const { turnStarted } = await import("../../modules/card-status/index.js");
  const { id, sessionId } = await streamCard("stale-stream");
  await turnStarted({ cardId: id, sessionId }, "go");
  await store.setSessionStateIfSession(id, sessionId, "working");
  await store.setPendingWork(id, sessionId, {
    description: "old",
    agents: 1,
    wakes: 0,
    since: new Date().toISOString(),
  });
  await store.markSessionLost(id, sessionId);
  await resumeSession(id);
  assert.equal(store.getCard(id)?.statusReason, "Resumed, no prompt sent");
  assert.equal(store.getCard(id)?.column, "needs_input");
});

void test("a supervisor resume stays In Progress for the continue prompt", async () => {
  const { actionTools } = await import("./supervisor-actions.js");
  const { id, sessionId } = await streamCard("supervised");
  await store.markSessionLost(id, sessionId);
  await actionTools.resume(id);
  assert.equal(store.getCard(id)?.sessionLost, false);
  assert.equal(store.getCard(id)?.column, "in_progress");
  assert.equal(
    store
      .listEvents(DEFAULT_BOARD_KEY, id, 50)
      .some((e) => e.type === "status_needs_input"),
    false,
  );
});

void test("manual resume suppresses the push for an idle session", async () => {
  const { id, sessionId } = await streamCard("manual");
  await store.markSessionLost(id, sessionId);
  await resumeSession(id);
  assert.equal(store.getCard(id)?.notice?.repeat, true);
});

void test("a failed supervisor resume requests input and notifies", async () => {
  const { actionTools } = await import("./supervisor-actions.js");
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, "missing", "");
  await store.completeStart(id, undefined, {
    workspacePath: path.join(env.root, "missing"),
    branch: "missing",
  });
  const sessionId = store.getCard(id)!.activeSessionId!;
  await store.setSessionRuntime(id, sessionId, "stream");
  await store.markSessionLost(id, sessionId);
  await actionTools.resume(id);
  const card = store.getCard(id)!;
  assert.ok(card.resumeError);
  assert.equal(card.column, "needs_input");
  assert.equal(card.statusReason, card.resumeError);
  assert.notEqual(card.notice?.repeat, true);
});

void test(
  "relaunch in an existing shell types every argument with and without a recorded conversation",
  { timeout: 5000 },
  async () => {
    const { runInShell } = await import("./resume-session.js");
    const { resolveBinaryPath } = await import("../../shared/binary/index.js");
    const bin = await resolveBinaryPath("claude");
    for (const resume of [false, true]) {
      const branch = resume ? "saved-shell" : "new-shell";
      const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, branch, "");
      await store.completeStart(id, undefined, {
        workspacePath: env.root,
        branch,
        tmuxSession: "dsp-" + branch,
      });
      if (resume) await store.setClaudeSessionId(id, undefined, "conv-1");
      fake.reset({ "at-prompt": "", sticky: "" });
      assert.equal(await runInShell(store.getCard(id)!, false), "launched");
      const { turnKnownEnded } = await import("./session-turn.js");
      const sid = store.getCard(id)!.activeSessionId!;
      const signal = AbortSignal.timeout(4000);
      while (!turnKnownEnded(id, sid)) {
        signal.throwIfAborted();
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      const lines = tmuxCalls()
        .split("\n")
        .filter((line) => line.startsWith("send-keys\t-l"))
        .map((line) => line.split("\t").at(-1));
      assert.deepEqual(lines, [
        "unset CLAUDE_CONFIG_DIR",
        resume
          ? "'" + bin + "' '--resume' 'conv-1' '--dangerously-skip-permissions'"
          : "'" + bin + "' '--dangerously-skip-permissions'",
      ]);
    }
  },
);

void test(
  "lost terminals launch the full resume or continue command",
  { timeout: 10000 },
  async (t) => {
    const { resolveBinaryPath } = await import("../../shared/binary/index.js");
    const { projectsDirOf } = await import("../../modules/providers/index.js");
    const { withMemoryFakes } =
      await import("../../test-support/memory-fixtures.js");
    const bin = await resolveBinaryPath("claude");
    const schedule = setTimeout;
    t.mock.method(
      globalThis,
      "setTimeout",
      (fn: () => void, ms: number, ...args: unknown[]) =>
        ms === 500 ? setImmediate(fn) : schedule(fn, ms, ...args),
    );
    for (const resume of [false, true]) {
      const branch = resume ? "saved-terminal" : "new-terminal";
      const cwd = path.join(env.root, branch);
      fs.mkdirSync(cwd);
      const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, branch, "");
      const name = "dsp-" + branch;
      await store.completeStart(id, undefined, {
        workspacePath: cwd,
        branch,
        tmuxSession: name,
      });
      const sid = store.getCard(id)!.activeSessionId!;
      if (resume) {
        const dir = projectsDirOf(path.join(env.home, ".claude"), cwd);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, "conv-1.jsonl"), "");
        await store.setClaudeSessionId(id, sid, "conv-1");
      }
      await store.markSessionLost(id, sid);
      fake.reset({ "at-prompt": "", sticky: "", ["dead." + name]: "" });
      await withMemoryFakes([16000], () => resumeSession(id));
      const lines = tmuxCalls()
        .split("\n")
        .filter((line) => line.startsWith("send-keys\t-l"))
        .map((line) => line.split("\t").at(-1));
      assert.deepEqual(lines, [
        resume
          ? "'" + bin + "' '--resume' 'conv-1' '--dangerously-skip-permissions'"
          : "'" + bin + "' '--continue' '--dangerously-skip-permissions'",
      ]);
    }
  },
);
