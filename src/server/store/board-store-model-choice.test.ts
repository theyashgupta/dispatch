import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("./board.store.js");
await store.load();
after(() => env.cleanup());

void test("a model choice merges onto the session record and survives a reload", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "choice", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: "/tmp/ws-choice",
    tmuxSession: "dsp-choice",
    branch: "choice",
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  assert.equal(
    await store.setSessionModelChoice(card.id, sessionId, {
      model: "claude-x",
    }),
    true,
  );
  await store.setSessionModelChoice(card.id, sessionId, { effort: "high" });
  const want = { model: "claude-x", effort: "high" };
  const session = () =>
    store.getCard(card.id)!.sessions!.find((s) => s.id === sessionId)!;
  assert.deepEqual(session().modelChoice, want);
  assert.equal(
    await store.setSessionModelChoice(card.id, "no-such", { effort: "low" }),
    false,
  );
  assert.equal(
    await store.setSessionModelChoice("NO-CARD", sessionId, { effort: "low" }),
    false,
  );
  const fresh = (
    (await import(
      `./board.store.js?reload=${Date.now()}`
    )) as typeof import("./board.store.js")
  ).store;
  assert.notEqual(fresh, store, "a second store instance reads the database");
  await fresh.load();
  assert.deepEqual(
    fresh.getCard(card.id)?.sessions?.find((s) => s.id === sessionId)
      ?.modelChoice,
    want,
  );
});

void test("a launch model replaces the stored one and survives a reload", async () => {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "launch", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: "/tmp/ws-launch",
    tmuxSession: "dsp-launch",
    branch: "launch",
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  await store.setSessionLaunchModel(card.id, sessionId, {
    model: "claude-x",
    effort: "high",
  });
  assert.equal(
    await store.setSessionLaunchModel(card.id, sessionId, {
      model: "claude-y",
    }),
    true,
  );
  assert.equal(
    await store.setSessionLaunchModel(card.id, "no-such", {}),
    false,
  );
  const fresh = (
    (await import(
      `./board.store.js?reload=${Date.now()}`
    )) as typeof import("./board.store.js")
  ).store;
  await fresh.load();
  assert.deepEqual(
    fresh.getCard(card.id)?.sessions?.find((s) => s.id === sessionId)
      ?.launchModel,
    { model: "claude-y" },
  );
});
