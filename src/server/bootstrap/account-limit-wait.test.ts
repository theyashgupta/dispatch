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
const other = "33333333-3333-4333-8333-333333333333";
const { upsertAccount, accountDir } =
  await import("../services/orchestration/claude-accounts.js");
const { withCardLock } = await import("../services/orchestration/card-lock.js");
const { streamTools } = await import("../services/orchestration/cleanup.js");
await store.load();
for (const id of [source, target, other]) {
  await upsertAccount({
    id,
    email: `orbit-${id.slice(0, 4)}@example.com`,
    orgId: "org",
    orgName: "Cloud Garden",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(id), { recursive: true });
}

async function limitedTurn(
  t: TestContext,
  options: {
    race?: boolean;
    initialRequest?: boolean;
    requestDuringWrite?: boolean;
    deferRejection?: boolean;
  } = {},
) {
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
  const spawn: typeof adapter.spawnStream = (_args, _options, line) => {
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
  t.mock.method(adapter, "spawnStream", spawn);
  t.after(async () => {
    await stream.stopStream(sid);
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
      flipBack: store.flipBack.bind(store),
      clearLastMarker: store.clearLastMarker.bind(store),
      setStatusReason: store.setStatusReason.bind(store),
      applyMarker: store.applyMarker.bind(store),
      getBoard: store.getBoard.bind(store),
      async setSessionAccount(cardId, sessionId, account) {
        accounts.push(account);
        if (options.requestDuringWrite) await request("Bash");
        await store.setSessionAccount(cardId, sessionId, account);
      },
      recordAccountEvent: store.recordAccountEvent.bind(store),
      clearPendingAccountsExcept: store.clearPendingAccountsExcept.bind(store),
      async setPendingAccount(cardId, sessionId, account) {
        if (options.race && account === target) await result();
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
  async function request(tool: string) {
    receive(
      JSON.stringify({
        type: "control_request",
        request_id: "ask",
        request: { subtype: "can_use_tool", tool_name: tool, input: {} },
      }),
    );
    await setImmediate();
  }
  if (options.initialRequest) await request("Bash");
  if (!options.deferRejection) await reject();
  const pick = () => moves.moveOrQueue(id, target, sid);
  function queued() {
    assert.equal(session().claudeAccountId, source);
    assert.equal(session().pendingClaudeAccountId, target);
    assert.deepEqual(accounts, []);
    assert.deepEqual(stops, []);
    assert.deepEqual(prompts, ["start"]);
  }
  async function moved(
    resume: boolean,
    hasResult = true,
    stateAtStop = resume || !hasResult ? "usage_limit_wait" : "idle",
  ) {
    assert.equal(session().claudeAccountId, target);
    assert.equal(session().pendingClaudeAccountId, undefined);
    await moves.sweepPendingMoves();
    assert.deepEqual(accounts, [target]);
    assert.deepEqual(stops, [
      [target, stateAtStop, hasResult ? 0.25 : undefined],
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
    session,
    prompts,
    accounts,
    request,
    line: (value: unknown) => receive(JSON.stringify(value)),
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
      const c = await limitedTurn(t, { race });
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

void test("idle switch queues a rejected turn behind another card action", async (t) => {
  const c = await limitedTurn(t);
  await withCardLock(c.id, async () => {
    const result = await moves.applyAccountChoice("idle", target);
    assert.equal(result.queued.length, 1);
    c.queued();
  });
  await c.result();
  await c.cleared;
  await c.moved(true);
});

const block = {
  type: "stream_event",
  event: {
    type: "content_block_start",
    index: 0,
    content_block: { type: "text", text: "" },
  },
};

void test("work after permission approval keeps the move queued until the result", async (t) => {
  const c = await limitedTurn(t);
  await c.pick();
  await c.request("Bash");
  await stream.answerStream(c.id, c.sid, "ask", { choice: "allow_once" });
  c.line(block);
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  c.queued();
  await c.result();
  await c.cleared;
  await c.moved(true);
});

for (const tool of ["Bash", "AskUserQuestion"]) {
  void test(`a new ${tool} request stays open past the deadline`, async (t) => {
    const c = await limitedTurn(t);
    await c.pick();
    await c.request(tool);
    t.mock.timers.tick(60_000);
    await moves.sweepPendingMoves();
    c.queued();
    assert.equal(stream.streamStatus(c.id, c.sid).requests[0]?.id, "ask");
  });
}

void test("answering an earlier request keeps the deadline", async (t) => {
  const c = await limitedTurn(t, { initialRequest: true });
  await c.pick();
  await stream.answerStream(c.id, c.sid, "ask", { choice: "deny" });
  await setImmediate();
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  await c.moved(true, false, "working");
});

const message = {
  id: "new",
  model: "example-model",
  content: [{ type: "text", text: "Working" }],
};
for (const [name, output] of Object.entries({
  assistant: { type: "assistant", message },
  start: {
    type: "stream_event",
    event: {
      type: "message_start",
      message: { ...message, usage: { input_tokens: 1 } },
    },
  },
  subagent: {
    type: "stream_event",
    parent_tool_use_id: "child",
    event: { type: "message_start", message },
  },
  block: { ...block, parent_tool_use_id: "child" },
})) {
  void test(`new model output (${name}) disables the deadline for the rest of the turn`, async (t) => {
    const c = await limitedTurn(t);
    await c.pick();
    c.line(output);
    if (name === "start") await c.reject();
    t.mock.timers.tick(60_000);
    await moves.sweepPendingMoves();
    c.queued();
    const success = name === "block";
    await c.result(success ? "success" : "error_during_execution");
    await c.cleared;
    await c.moved(!success);
  });
}

void test("a synthetic assistant error keeps the deadline", async (t) => {
  const c = await limitedTurn(t);
  await c.pick();
  c.line({
    type: "assistant",
    message: { ...message, model: "<synthetic>", usage: { output_tokens: 0 } },
  });
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  await c.moved(true, false);
});

void test("usage and message endings keep the deadline", async (t) => {
  const c = await limitedTurn(t);
  await c.pick();
  c.line({ type: "system", subtype: "status" });
  c.line({ type: "keep_alive" });
  c.line({
    type: "stream_event",
    event: { type: "content_block_stop", index: 0 },
  });
  c.line({
    type: "stream_event",
    event: { type: "message_delta", usage: { output_tokens: 4 } },
  });
  c.line({ type: "stream_event", event: { type: "message_stop" } });
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  await c.moved(true, false);
});

for (const end of ["result", "deadline"]) {
  void test(`failover back to the original account continues once at the ${end}`, async (t) => {
    const c = await limitedTurn(t);
    await moves.applyAutomaticMove(source, target);
    c.queued();
    await moves.applyAutomaticMove(target, source);
    await moves.sweepPendingMoves();
    assert.equal(c.session().pendingClaudeAccountId, source);
    assert.deepEqual(c.prompts, ["start"]);
    if (end === "result") {
      await c.result();
      await c.cleared;
    } else {
      t.mock.timers.tick(60_000);
      await moves.sweepPendingMoves();
    }
    await moves.sweepPendingMoves();
    assert.equal(c.session().pendingClaudeAccountId, undefined);
    assert.equal(c.session().claudeAccountId, source);
    assert.deepEqual(c.accounts, []);
    assert.deepEqual(c.prompts, ["start", "Continue."]);
  });
}

void test("a second pending run between the move and Continue sends nothing", async (t) => {
  const c = await limitedTurn(t);
  await moves.applyAutomaticMove(source, target);
  const send: typeof stream.sendStream = async (...args) => {
    await moves.runPendingMove(c.id, c.sid);
    return stream.sendStream(...args);
  };
  t.mock.method(streamTools, "send", send, { times: 1 });
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  await c.moved(true, false);
  assert.equal(stream.streamStatus(c.id, c.sid).queued, 0);
});

void test("a manual pick of the current account cancels failover without Continue", async (t) => {
  const c = await limitedTurn(t);
  await moves.applyAutomaticMove(source, target);
  c.queued();
  assert.equal(await moves.moveOrQueue(c.id, source, c.sid), "same");
  await c.result();
  await moves.sweepPendingMoves();
  assert.equal(c.session().pendingClaudeAccountId, undefined);
  assert.deepEqual(c.accounts, []);
  assert.deepEqual(c.prompts, ["start"]);
});

for (const work of ["model output", "a permission request"]) {
  void test(`idle switch preserves queued failover after ${work}`, async (t) => {
    const c = await limitedTurn(t, { deferRejection: true });
    await moves.applyAutomaticMove(source, target);
    c.queued();
    await c.reject();
    if (work === "model output") c.line(block);
    else await c.request("Bash");
    const result = await moves.applyAccountChoice("idle", other);
    assert.deepEqual(result, {
      moved: [],
      queued: [],
      skipped: [{ cardId: c.id, sessionId: c.sid, reason: "busy" }],
    });
    c.queued();
    await c.result();
    await c.cleared;
    await c.moved(true);
  });
}

void test("a rejection between turns does not suppress the next deadline", async (t) => {
  const c = await limitedTurn(t);
  await c.result("success", 0);
  await c.reject();
  await stream.sendStream(c.id, c.sid, "next");
  await c.reject();
  assert.equal(await c.pick(), "queued");
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  assert.equal(c.session().claudeAccountId, target);
  assert.equal(c.session().pendingClaudeAccountId, undefined);
  assert.deepEqual(c.prompts, ["start", "next", "Continue."]);
});

void test("a request during the account write preserves Continue at the deadline", async (t) => {
  const c = await limitedTurn(t, { requestDuringWrite: true });
  await c.pick();
  t.mock.timers.tick(60_000);
  await moves.sweepPendingMoves();
  await c.moved(true, false, "permission_prompt");
});
