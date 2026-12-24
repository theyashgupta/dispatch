import assert from "node:assert/strict";
import fs from "node:fs";
import test, { after, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import type { StreamExit } from "../modules/providers/index.js";
import { isolateEnv } from "../test-support/fixtures.js";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";

const env = isolateEnv();
const { root } = env;
after(() => env.cleanup());
const { store } = await import("../store/board.store.js");
const { setBoardRepository } = await import("../store/board-repository.js");
const moves =
  await import("../services/orchestration/session-account-apply.js");
const stream = await import("../services/orchestration/stream-session.js");
const { getProvider } = await import("../modules/providers/index.js");
const source = "11111111-1111-4111-8111-111111111111";
const target = "22222222-2222-4222-8222-222222222222";
const { upsertAccount, accountDir } =
  await import("../services/orchestration/claude-accounts.js");
const { streamTools } = await import("../services/orchestration/cleanup.js");
await store.load();
for (const id of [source, target]) {
  await upsertAccount({
    id,
    email:
      id === source ? "willow-quartz@example.com" : "amber-orbit@example.com",
    orgId: "org",
    orgName: "Cloud Garden",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(id), { recursive: true });
}

async function limitedTurn(t: TestContext, race = false) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, t.name, "");
  await store.completeStart(id, undefined, {
    workspacePath: root,
    branch: "limit",
    tmuxSession: undefined,
    claudeAccountId: source,
  });
  const card = () => store.getCard(id)!;
  const sid = card().activeSessionId!;
  await store.setSessionRuntime(id, sid, "stream");
  const session = () => card().sessions!.find((s) => s.id === sid)!;
  const stops: unknown[] = [];
  const accounts: string[] = [];
  const prompts: string[] = [];
  let receive!: (line: string) => void;
  const adapter = getProvider("claude");
  const original = adapter.spawnStream;
  adapter.spawnStream = (_args, _options, line) => {
    receive = line;
    let exit!: (value: StreamExit) => void;
    const exited = new Promise<StreamExit>((resolve) => {
      exit = resolve;
    });
    return {
      exited,
      write(value) {
        const frame = JSON.parse(value) as {
          type: string;
          message: { content: string };
        };
        if (frame.type === "user") prompts.push(frame.message.content);
      },
      stop() {
        stops.push([
          session().claudeAccountId,
          session().state,
          session().cost,
        ]);
        exit({ code: 0, signal: null });
        return exited;
      },
    };
  };
  t.after(async () => {
    await stream.stopStream(sid);
    adapter.spawnStream = original;
    setBoardRepository(store);
  });
  const result = async (subtype = "error_during_execution", cost = 0.25) => {
    receive(JSON.stringify({ type: "result", subtype, total_cost_usd: cost }));
    await setImmediate();
  };
  let done!: () => void;
  const cleared = new Promise<void>((resolve) => {
    done = resolve;
  });
  setBoardRepository(
    fakeBoardRepository({
      getCard: store.getCard.bind(store),
      listCards: () => [card()],
      sessionsWithTmux: () => [],
      isStarting: store.isStarting.bind(store),
      setSessionStateIfSession: store.setSessionStateIfSession.bind(store),
      addSessionCost: store.addSessionCost.bind(store),
      applyMarker: store.applyMarker.bind(store),
      getBoard: store.getBoard.bind(store),
      async setSessionAccount(cardId, sessionId, account) {
        accounts.push(account);
        await store.setSessionAccount(cardId, sessionId, account);
      },
      recordAccountEvent: store.recordAccountEvent.bind(store),
      clearPendingAccountsExcept: store.clearPendingAccountsExcept.bind(store),
      async setPendingAccount(cardId, sessionId, account) {
        if (race && account === target) await result();
        await store.setPendingAccount(cardId, sessionId, account);
        if (account === undefined) done();
      },
    }),
  );
  stream.setStreamLauncher(() =>
    Promise.resolve({
      argv: [],
      env: {},
      cwd: root,
      accountId: session().claudeAccountId,
    }),
  );
  await stream.sendStream(id, sid, "start");
  const reject = async () => {
    receive(
      '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}',
    );
    await setImmediate();
    assert.equal(session().state, "usage_limit_wait");
  };
  await reject();
  const pick = () => moves.moveOrQueue(id, target, sid);
  function queued() {
    assert.equal(session().claudeAccountId, source);
    assert.equal(session().pendingClaudeAccountId, target);
    assert.deepEqual(accounts, []);
    assert.deepEqual(stops, []);
    assert.deepEqual(prompts, ["start"]);
  }
  async function moved(resume: boolean, hasResult = true) {
    assert.equal(session().claudeAccountId, target);
    assert.equal(session().pendingClaudeAccountId, undefined);
    await moves.sweepPendingMoves();
    assert.deepEqual(accounts, [target]);
    assert.deepEqual(stops, [
      [
        target,
        resume || !hasResult ? "usage_limit_wait" : "idle",
        hasResult ? 0.25 : undefined,
      ],
    ]);
    assert.deepEqual(prompts, resume ? ["start", "Continue."] : ["start"]);
    assert.equal(session().state, resume ? "working" : "idle");
  }
  function rejectDuringMove() {
    t.mock.method(
      streamTools,
      "busy",
      (sessionId: string) => {
        const busy = stream.streamBusy(sessionId);
        queueMicrotask(() => {
          receive(
            '{"type":"stream_event","event":{"type":"message_start","message":{"id":"new-turn"}}}',
          );
          receive(
            '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}',
          );
        });
        return busy;
      },
      { times: 1 },
    );
  }
  return {
    id,
    sid,
    card,
    result,
    reject,
    pick,
    queued,
    moved,
    cleared,
    rejectDuringMove,
  };
}

void test("a rejection during account lookup keeps the child until its result", async (t) => {
  const c = await limitedTurn(t);
  await c.result("success", 0);
  c.rejectDuringMove();
  assert.equal(await c.pick(), "queued");
  c.queued();
  await c.result();
  await c.cleared;
  await c.moved(true);
});

for (const route of ["manual", "failover", "all", "idle"] as const) {
  for (const race of [false, true]) {
    const timing = race ? "before the queue write" : "after the queue write";
    void test(`${route} moves once when the error result arrives ${timing}`, async (t) => {
      const c = await limitedTurn(t, race);
      if (route === "manual") assert.equal(await c.pick(), "queued");
      else {
        const outcome =
          route === "failover"
            ? await moves.applyAutomaticMove(source, target)
            : await moves.applyAccountChoice(route, target);
        assert.deepEqual(outcome.queued, [{ cardId: c.id, sessionId: c.sid }]);
      }
      if (!race) {
        c.queued();
        await c.result();
      }
      await c.cleared;
      await c.moved(true);
    });
  }
}

void test("another rejection does not extend the first minute", async (t) => {
  const c = await limitedTurn(t);
  await c.pick();
  t.mock.timers.tick(59_999);
  await c.reject();
  await moves.sweepPendingMoves();
  c.queued();
  t.mock.timers.tick(1);
  await moves.sweepPendingMoves();
  await c.moved(true, false);
});

void test("success clears the limit before moving", async (t) => {
  const c = await limitedTurn(t);
  assert.equal(await c.pick(), "queued");
  await c.result("success");
  await c.cleared;
  await c.moved(false);
});

void test("a limited session with a closed turn moves immediately", async (t) => {
  const c = await limitedTurn(t);
  await c.result();
  assert.equal(await c.pick(), "moved");
  await c.moved(true);
});

for (const end of ["result", "sweep"]) {
  void test(`Stop keeps the move without continuing at the ${end}`, async (t) => {
    const c = await limitedTurn(t);
    assert.equal(await c.pick(), "queued");
    assert.ok(await stream.interruptStreamTurn(c.id, c.sid));
    await moves.continueStreamsAtLimit(source);
    assert.equal(stream.streamStatus(c.id, c.sid).queued, 0);
    c.queued();
    if (end === "result") {
      await c.result();
      await c.cleared;
    } else {
      t.mock.timers.tick(60_000);
      await moves.sweepPendingMoves();
    }
    await moves.continueStreamsAtLimit(target);
    await c.moved(false, end === "result");
    assert.equal(c.card().statusReason, "Turn interrupted");
  });
}
