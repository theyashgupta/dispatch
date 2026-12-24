import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import test, { after, afterEach, mock } from "node:test";

const childProcess = process.getBuiltinModule("child_process");
const unexpected: string[][] = [];
const probes: string[][] = [];
let target = "";
let pane: "shell" | "agent" | "failed" | "gone" = "shell";

function block(command: string, args?: unknown): never {
  unexpected.push([command, ...(Array.isArray(args) ? args.map(String) : [])]);
  throw new Error("Unexpected process request");
}

function output(cmd: string, args: string[]): string {
  if (cmd === "tmux" && args.includes("has-session")) {
    probes.push(args.slice(-3));
    if (pane === "gone" || args.at(-1) !== target)
      throw new Error("No session");
    return "";
  }
  if (cmd === "tmux" && args.includes("#{pane_pid}")) {
    probes.push(args.slice(-3));
    if (pane === "failed") throw new Error("Pane unavailable");
    return "42";
  }
  if (cmd === "ps" && args.includes("pgid=,tpgid=")) {
    return pane === "agent" ? "42 43" : "42 42";
  }
  return block(cmd, args);
}

for (const method of [
  "exec",
  "execSync",
  "execFileSync",
  "spawn",
  "fork",
] as const) {
  mock.method(childProcess, method, block);
}
mock.method(childProcess, "spawnSync", (cmd: string, args: string[]) => {
  if (cmd !== "ps") return block(cmd, args);
  return { status: 0, stdout: "", stderr: "" };
});
mock.method(
  childProcess,
  "execFile",
  (
    cmd: string,
    args: string[],
    _options: unknown,
    done: (error: null, result: { stdout: string; stderr: string }) => void,
  ) => done(null, { stdout: output(cmd, args), stderr: "" }),
);
const withoutNativePromisify = childProcess.execFile.bind(null);
childProcess.execFile = withoutNativePromisify;
syncBuiltinESMExports();

const { isolateEnv } = await import("../../test-support/fixtures.js");
const env = isolateEnv();
const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
const { store } = await import("../../store/board.store.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const { prepareCardStart, startCardFromDialog, startSession } =
  await import("./start-session.js");
const { startUnblockedCards } = await import("./blocked-start.js");
const { withSessionExit } = await import("./floor-release.js");

setOrchestrationConfig({ linearApiKey: "", workspaceRoot: env.root });
await store.load();
afterEach(() => {
  assert.deepEqual(unexpected.splice(0), []);
});
after(() => {
  env.cleanup();
  mock.restoreAll();
  syncBuiltinESMExports();
});

const saved = "12345678-1234-4234-8234-123456789abc";
const noConversation = "This session is parked. Start another session.";
const input = { extraDirection: "" };

async function parkedCard(conversation?: string) {
  const { id, identifier } = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "Parked terminal",
    "",
  );
  const branch = identifier + "-2";
  const fields = {
    workspacePath: path.join(env.root, identifier),
    branch,
    tmuxSession: "dsp-" + branch,
  };
  await store.setCardWorkspace(id, {
    folder: env.root,
    repos: [{ path: env.root, base: "main" }],
  });
  await store.completeStart(id, undefined, fields);
  const sessionId = store.getCard(id)?.activeSessionId;
  assert.ok(sessionId);
  if (conversation) await store.setClaudeSessionId(id, sessionId, conversation);
  await store.moveCardManual(id, "todo");
  assert.ok(await store.setSessionStateIfSession(id, sessionId, "released"));
  await store.markSessionLost(id, sessionId);
  const active = () =>
    store.getCard(id)?.sessions?.find((s) => s.id === sessionId);
  assert.equal(active()?.state, "released");
  assert.equal(active()?.claudeSessionId, conversation);
  assert.equal(store.getCard(id)?.claudeSessionId, conversation);
  assert.equal(active()?.tmuxSession, undefined);
  target = "=" + fields.tmuxSession;
  pane = "shell";
  probes.length = 0;
  return { id, sessionId, fields, active };
}

for (const [conversation, message] of [
  [saved, "This session is parked. Resume it or start another session."],
  [undefined, noConversation],
] as const) {
  void test(`a parked shell refuses Start with “${message}”`, async () => {
    const { id } = await parkedCard(conversation);
    await assert.rejects(startCardFromDialog(id, input), {
      status: 409,
      message,
    });
    assert.deepEqual(probes, [
      ["has-session", "-t", target],
      ["-t", target + ":", "#{pane_pid}"],
    ]);
  });
}

void test("Start refuses a parked session while its agent exits", async () => {
  const { id, sessionId } = await parkedCard(saved);
  pane = "agent";
  await withSessionExit(sessionId, async () => {
    await assert.rejects(startCardFromDialog(id, input), {
      status: 409,
      message: "This session is parked. Resume it or start another session.",
    });
  });
  assert.deepEqual(probes, [["has-session", "-t", target]]);
});

for (const mode of ["agent", "failed"] as const) {
  void test(`Start attaches when the pane probe reports ${mode}`, async () => {
    const { id, active, fields } = await parkedCard(saved);
    pane = mode;
    const config = await prepareCardStart(id, input);
    await startSession(id, "", config);
    assert.equal(active()?.tmuxSession, fields.tmuxSession);
    assert.equal(active()?.state, "released");
    assert.equal(store.getCard(id)?.startError, null);
    assert.deepEqual(probes, [
      ["has-session", "-t", target],
      ["-t", target + ":", "#{pane_pid}"],
      ["has-session", "-t", target],
    ]);
  });
}

void test("another session skips the parked terminal probe", async () => {
  const { id } = await parkedCard();
  await prepareCardStart(id, { ...input, newSession: true });
  assert.deepEqual(probes, []);
});

void test("a missing parked terminal allows Start", async () => {
  const { id } = await parkedCard();
  pane = "gone";
  await prepareCardStart(id, input);
  assert.deepEqual(probes, [["has-session", "-t", target]]);
});

void test("a released stream session skips the terminal probe", async () => {
  const { id, sessionId } = await parkedCard();
  await store.setSessionRuntime(id, sessionId, "stream");
  await prepareCardStart(id, input);
  assert.deepEqual(probes, []);
});

void test("completeStart preserves a working session", async () => {
  const { id, sessionId, active, fields } = await parkedCard();
  assert.ok(await store.setSessionStateIfSession(id, sessionId, "working"));
  await store.completeStart(id, sessionId, fields);
  assert.equal(active()?.state, "working");
});

void test("completeStart clears release on the launched session", async () => {
  const { id, active, fields } = await parkedCard(saved);
  await store.completeStart(id, undefined, fields);
  assert.equal(active()?.state, "idle");
  assert.equal(active()?.claudeSessionId, saved);
});

void test("attaching keeps the session released", async () => {
  const { id, sessionId, active, fields } = await parkedCard();
  await store.attachExistingSession(id, sessionId, fields);
  assert.equal(active()?.state, "released");
});

void test("an unblocked parked shell records one start error", async (t) => {
  const { id } = await parkedCard();
  const blocker = await store.createLocalCard(DEFAULT_BOARD_KEY, "Blocker", "");
  await store.setBlockedBy(id, [blocker.id]);
  await store.moveCardManual(blocker.id, "done");
  const writes = t.mock.method(store, "setStartError");
  await startUnblockedCards(DEFAULT_BOARD_KEY);
  assert.equal(store.getCard(id)?.startError?.stderr, noConversation);
  assert.equal(store.getCard(id)?.startError?.newSession, true);
  await startUnblockedCards(DEFAULT_BOARD_KEY);
  assert.equal(writes.mock.callCount(), 1);
});
