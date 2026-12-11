import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Config } from "../../../shared/types.js";

const env = isolateEnv();
process.env.TMUX_TMPDIR = env.root;
fs.writeFileSync(path.join(env.binDir, "tmux"), "#!/bin/sh\nexit 1\n", {
  mode: 0o755,
});
const { store } = await import("../../store/board.store.js");
const { startSession } = await import("./start-session.js");
const { streamTools } = await import("./steps.js");
const { memoryWaitTools } = await import("./memory-wait.js");
const { setHooksRuntime, setOrchestrationConfig } =
  await import("../../shared/config/index.js");

after(() => env.cleanup());

setOrchestrationConfig({
  linearApiKey: "",
  claudeArgs: "--model claude-opus-5-5 --effort high",
});
setHooksRuntime({ capable: true, port: 4711, statusChannel: "auto" });
memoryWaitTools.check = () => ({ ok: true });
const started: string[] = [];
streamTools.start = (_cardId, sessionId) => {
  started.push(sessionId);
  return Promise.resolve();
};
streamTools.stop = () => Promise.resolve();

void test("a stream start completes without a tmux name, keeps its launch model and effort, and a second start spawns nothing", async () => {
  await store.load();
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: "stream",
  });
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "stream", "");
  await store.setCardWorkspace(card.id, { folder: "", repos: [] });
  const config = { workspaceRoot: env.root } as Config;

  await startSession(card.id, "", config);
  const after1 = store.getCard(card.id);
  assert.equal(after1?.startError ?? null, null);
  assert.equal(after1?.column, "in_progress");
  assert.equal(after1?.tmuxSession, undefined);
  const session = after1?.sessions?.find(
    (s) => s.id === after1.activeSessionId,
  );
  assert.equal(session?.runtime, "stream");
  assert.equal(session?.tmuxSession, undefined);
  assert.deepEqual(started, [session?.id]);
  assert.deepEqual(
    session?.launchModel,
    { model: "claude-opus-5-5", effort: "high" },
    "the launch model and effort are kept for the model picker",
  );

  await startSession(card.id, "", config);
  assert.deepEqual(started, [session?.id], "no second process");
  assert.equal(store.getCard(card.id)?.sessions?.length, 1);
});
