import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { doneStopTools, stopDoneCardsOnUpgrade } =
  await import("./done-stop.js");
await store.load();
after(() => env.cleanup());

const killed: string[] = [];
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: (tmuxSession: string | undefined) => {
    killed.push(tmuxSession ?? "");
    return Promise.resolve();
  },
  terminate: () => Promise.resolve(),
});

async function liveCard(title: string, column: "done" | "in_progress") {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `${env.root}/${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  if (column === "done") await store.moveCardManual(created.id, "done");
  return created.id;
}

void test("the first upgrade stops every live Done session and sets the flag, and the second does nothing", async () => {
  const oldDone = await liveCard("old-done", "done");
  const running = await liveCard("running", "in_progress");
  const bare = await store.createLocalCard(DEFAULT_BOARD_KEY, "bare", "");
  await store.moveCardManual(bare.id, "done");
  assert.equal(store.getDoneStopApplied(), false);

  await stopDoneCardsOnUpgrade();

  assert.deepEqual(killed, ["dsp-old-done"]);
  assert.equal(store.getCard(oldDone)?.sessions?.[0].state, "stopped");
  assert.equal(store.getCard(running)?.tmuxSession, "dsp-running");
  assert.equal(store.getDoneStopApplied(), true);

  const restarted = store.getCard(oldDone)!.activeSessionId!;
  await store.resumeSession(oldDone, { session: "dsp-old-done" }, restarted);
  killed.length = 0;
  await stopDoneCardsOnUpgrade();
  assert.deepEqual(killed, []);
  assert.equal(store.getCard(oldDone)?.tmuxSession, "dsp-old-done");
});

void test("the flag is written to the board database", async () => {
  await store.load();
  assert.equal(store.getDoneStopApplied(), true);
});
