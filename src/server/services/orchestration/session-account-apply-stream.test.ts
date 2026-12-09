import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { SupervisorState } from "../../../shared/types.js";

const env = isolateEnv();
installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { upsertAccount, accountDir } = await import("./claude-accounts.js");
const { applyAutomaticMove, continueStreamsAtLimit, sweepPendingMoves } =
  await import("./session-account-apply.js");
const { streamTools } = await import("./cleanup.js");
await store.load();
after(() => env.cleanup());

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
for (const id of [ACCOUNT_A, ACCOUNT_B]) {
  await upsertAccount({
    id,
    email: `${id.slice(0, 4)}@example.com`,
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(id), { recursive: true });
}

const calls: string[] = [];
const busy = new Set<string>();
streamTools.busy = (id) => busy.has(id);
streamTools.stop = (id) => {
  calls.push(`stop ${id}`);
  return Promise.resolve();
};
streamTools.send = (_cardId, id, text) => {
  calls.push(
    `send ${id} ${typeof text === "string" ? text : JSON.stringify(text)}`,
  );
  return Promise.resolve("sent");
};

beforeEach(() => {
  calls.length = 0;
  busy.clear();
});

/** A chat card on account A whose stream session sits in `state`. */
async function chatCard(title: string, state: SupervisorState) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: undefined,
    branch: title,
    claudeAccountId: ACCOUNT_A,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  await store.setSessionStateIfSession(created.id, sessionId, state);
  return {
    ref: { cardId: created.id, sessionId },
    session: () =>
      store.getCard(created.id)!.sessions!.find((s) => s.id === sessionId)!,
  };
}

void test("failover moves a limited chat session, stops it, and sends the continue prompt", async () => {
  const limited = await chatCard("limited", "usage_limit_wait");
  const idle = await chatCard("idle", "idle");
  const include = (r: { cardId: string }) =>
    r.cardId === limited.ref.cardId || r.cardId === idle.ref.cardId;

  const result = await applyAutomaticMove(ACCOUNT_A, ACCOUNT_B, include);

  assert.deepEqual(
    new Set(result.moved.map((r) => r.sessionId)),
    new Set([limited.ref.sessionId, idle.ref.sessionId]),
  );
  assert.equal(limited.session().claudeAccountId, ACCOUNT_B);
  assert.equal(idle.session().claudeAccountId, ACCOUNT_B);
  const limitedCalls = calls.filter((c) => c.includes(limited.ref.sessionId));
  assert.deepEqual(limitedCalls, [
    `stop ${limited.ref.sessionId}`,
    `send ${limited.ref.sessionId} Continue.`,
  ]);
  assert.deepEqual(
    calls.filter((c) => c.includes(idle.ref.sessionId)),
    [`stop ${idle.ref.sessionId}`],
  );
});

void test("failover queues a chat session mid-turn and the sweep runs the move once the turn ends", async () => {
  const running = await chatCard("running", "working");
  busy.add(running.ref.sessionId);

  const result = await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === running.ref.cardId,
  );

  assert.deepEqual(result.queued, [running.ref]);
  assert.deepEqual(calls, []);
  assert.equal(running.session().claudeAccountId, ACCOUNT_A);
  assert.equal(running.session().pendingClaudeAccountId, ACCOUNT_B);

  await sweepPendingMoves();
  assert.equal(running.session().pendingClaudeAccountId, ACCOUNT_B);
  assert.deepEqual(calls, []);

  busy.clear();
  await store.setSessionStateIfSession(
    running.ref.cardId,
    running.ref.sessionId,
    "idle",
  );
  await sweepPendingMoves();

  assert.equal(running.session().claudeAccountId, ACCOUNT_B);
  assert.equal(running.session().pendingClaudeAccountId, undefined);
  assert.deepEqual(calls, [`stop ${running.ref.sessionId}`]);
});

void test("failover skips a pinned chat session and one on another account", async () => {
  const pinned = await chatCard("pinned", "usage_limit_wait");
  await store.setAccountPinned(pinned.ref.cardId, pinned.ref.sessionId, true);
  const result = await applyAutomaticMove(
    ACCOUNT_B,
    ACCOUNT_A,
    (r) => r.cardId === pinned.ref.cardId,
  );
  assert.deepEqual(result, { moved: [], queued: [], skipped: [] });
  const pinnedResult = await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === pinned.ref.cardId,
  );
  assert.deepEqual(pinnedResult.skipped, [{ ...pinned.ref, reason: "pinned" }]);
  assert.deepEqual(calls, []);
});

void test("a limit reset on the same account continues only the limited chat sessions on it", async () => {
  const limited = await chatCard("reset-limited", "usage_limit_wait");
  const idle = await chatCard("reset-idle", "idle");
  const mine = () =>
    calls.filter(
      (c) =>
        c.includes(limited.ref.sessionId) || c.includes(idle.ref.sessionId),
    );
  await continueStreamsAtLimit(ACCOUNT_B);
  assert.deepEqual(mine(), []);
  await continueStreamsAtLimit(ACCOUNT_A);
  assert.equal(mine().length, 1);
  assert.ok(mine()[0]?.startsWith(`send ${limited.ref.sessionId} `));
});
