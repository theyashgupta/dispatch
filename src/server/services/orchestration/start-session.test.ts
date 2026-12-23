import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Config } from "../../../shared/types.js";

const env = isolateEnv();
fs.writeFileSync(path.join(env.binDir, "tmux"), "#!/bin/sh\nexit 1\n", {
  mode: 0o755,
});
const { store } = await import("../../store/board.store.js");
const { startSession } = await import("./start-session.js");
const { streamTools } = await import("./steps.js");
const { memoryWaitTools } = await import("./memory-wait.js");
const { setHooksRuntime, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");

setOrchestrationConfig({ linearApiKey: "", claudeArgs: "" });
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
memoryWaitTools.check = () => ({ ok: true });
streamTools.stop = () => Promise.resolve();
await store.load();
after(() => env.cleanup());

const config = { workspaceRoot: env.root } as Config;

async function lostCard(title: string, runtime: "tmux" | "stream") {
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: runtime,
  });
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.setCardWorkspace(id, { folder: "", repos: [] });
  await store.completeStart(id, undefined, {
    workspacePath: path.join(env.root, title),
    tmuxSession: runtime === "tmux" ? `dsp-${title}` : undefined,
    branch: title,
  });
  const sessionId = store.getCard(id)!.activeSessionId!;
  if (runtime === "stream")
    await store.setSessionRuntime(id, sessionId, "stream");
  assert.equal(columnOf(id), "in_progress", "setup");
  await store.markSessionLost(id, sessionId);
  assert.equal(store.getCard(id)?.sessionLost, true, "setup");
  return id;
}

for (const runtime of ["tmux", "stream"] as const) {
  void test(`a failed restart of a lost ${runtime} card takes the card out of In progress`, async () => {
    streamTools.start = () => Promise.reject(new Error("spawn failed"));
    const id = await lostCard(`restart-${runtime}`, runtime);
    await startSession(id, "", config);
    const card = store.getCard(id);
    assert.ok(card?.startError, "setup: the restart failed");
    assert.equal(card.sessionLost, true, "setup: no session runs");
    assert.equal(store.isStarting(id), false);
    assertRule(id, false);
  });
}

for (const state of ["idle", "working"] as const) {
  void test(
    "reattaching a live terminal respects the " + state + " session",
    async () => {
      const id = await lostCard("attach-" + state, "tmux");
      const sessionId = store.getCard(id)!.activeSessionId!;
      await store.setSessionStateIfSession(id, sessionId, state);
      await store.moveCardManual(id, "needs_input");
      const tmux = path.join(env.binDir, "tmux");
      fs.writeFileSync(tmux, "#!/bin/sh\nexit 0\n");
      try {
        await startSession(id, "", config);
      } finally {
        fs.writeFileSync(tmux, "#!/bin/sh\nexit 1\n");
      }
      assert.equal(columnOf(id), "needs_input");
      assert.equal(store.getCard(id)?.statusReason, "Attached, no turn runs");
      if (state === "idle") {
        assert.deepEqual(
          store.listEvents(DEFAULT_BOARD_KEY, id, 2).map((e) => e.type),
          ["status_needs_input", "session_start"],
        );
      }
    },
  );
}

void test("a failed restart records its reason in the move history", async () => {
  const id = await lostCard("reason", "stream");
  streamTools.start = () => Promise.reject(new Error("spawn failed"));
  await startSession(id, "", config);
  const card = store.getCard(id)!;
  assert.ok(card.startError);
  assert.equal(card.statusReason, "Start failed: " + card.startError.stderr);
  assert.equal(
    store.listEvents(DEFAULT_BOARD_KEY, id, 1)[0]?.reason,
    card.statusReason,
  );
});

void test("a stalled renewal shows the recovery sentence on a failed card start", async (t) => {
  const { ConflictError } = await import("../../shared/errors/index.js");
  const { RENEWAL_STUCK_CODE, RENEWAL_STUCK_MESSAGE } =
    await import("../../../shared/account-chain.js");
  const id = await lostCard("renewal-start", "stream");
  t.mock.method(streamTools, "start", () =>
    Promise.reject(new ConflictError(RENEWAL_STUCK_CODE)),
  );
  await startSession(id, "", config);
  assert.equal(store.getCard(id)?.startError?.stderr, RENEWAL_STUCK_MESSAGE);
  assert.equal(
    store.getCard(id)?.statusReason,
    "Start failed: " + RENEWAL_STUCK_MESSAGE,
  );
});
