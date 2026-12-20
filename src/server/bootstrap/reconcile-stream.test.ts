import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import { installFakeTmux } from "../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import type { SupervisorState } from "../../shared/types.js";

const env = isolateEnv();
installFakeTmux(env);
const { store } = await import("../store/board.store.js");
const { reconcileSessions } = await import("./reconcile.js");
await store.load();
after(() => env.cleanup());

/** A card in In progress with one session in `state`, on the stream runtime unless `stream` is false. */
async function card(
  title: string,
  state: SupervisorState,
  opts: { tmuxSession?: string; stream?: boolean } = {},
) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: opts.tmuxSession,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  if (opts.stream !== false) {
    await store.setSessionRuntime(created.id, sessionId, "stream");
  }
  await store.setSessionStateIfSession(created.id, sessionId, state);
  return {
    id: created.id,
    session: () =>
      store.getCard(created.id)!.sessions!.find((s) => s.id === sessionId)!,
  };
}

void test("boot sets mid-turn stream sessions idle with turn_lost, detaches a dead fork, and leaves the rest", async () => {
  const working = await card("working", "working");
  const asking = await card("asking", "needs_input");
  const forked = await card("forked", "permission_prompt", {
    tmuxSession: "dsp-forked",
  });
  const idle = await card("idle", "idle");
  const tmux = await card("tmux", "working", {
    tmuxSession: "dsp-tmux",
    stream: false,
  });

  await reconcileSessions();

  for (const c of [working, asking, forked]) {
    assert.equal(c.session().state, "idle");
    assert.equal(c.session().stateReason, "turn_lost");
  }
  assert.equal(forked.session().tmuxSession, undefined);
  assert.notEqual(store.getCard(forked.id)!.sessionLost, true);
  assert.equal(idle.session().state, "idle");
  assert.equal(idle.session().stateReason, undefined);
  assert.equal(store.getCard(tmux.id)!.sessionLost, true);
  assert.equal(tmux.session().state, "working");
});

const { assertRule, columnOf } =
  await import("../test-support/in-progress-rule.js");

for (const state of ["working", "permission_prompt"] as const) {
  void test(
    `a restart that cuts a stream turn in state ${state} takes the card out of In progress`,
    { todo: "the lost stream turn writes the session state only" },
    async () => {
      const c = await card(`rule-${state}`, state);
      assert.equal(columnOf(c.id), "in_progress", "setup");
      await reconcileSessions();
      assert.equal(c.session().state, "idle");
      assert.equal(c.session().stateReason, "turn_lost");
      assertRule(c.id, false);
    },
  );
}

void test("boot clears a stale resume notice even without a terminal", async () => {
  const f = await card("stale-resume", "released", { stream: false });
  await store.setStatusReason(f.id, "Resuming the session");
  await reconcileSessions();
  assert.equal(store.getCard(f.id)?.statusReason, undefined);
  assert.equal(f.session().state, "released");
});
