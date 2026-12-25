import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const stream = await import("../../services/orchestration/stream-session.js");
const { getProvider } = await import("../providers/index.js");
const { store } = await import("../../store/board.store.js");
await store.load();
after(() => env.cleanup());

/** A stream session on a child that exists only in memory, so the test sets the order of each line. */
async function resultStream(t: TestContext, capUsd = Infinity) {
  const adapter = getProvider("claude");
  const cardId = "card";
  const key = "result:effort";
  const calls: unknown[] = [];
  const record = (...args: unknown[]) => Promise.resolve(calls.push(args));
  let receive!: (line: string) => void;
  let exit!: (value: { code: number; signal: null }) => void;
  const exited = new Promise<{ code: number; signal: null }>((resolve) => {
    exit = resolve;
  });
  t.mock.method(adapter, "spawnStream", ((_, __, line) => {
    receive = line;
    return {
      exited,
      stop() {
        exit({ code: 0, signal: null });
        return exited;
      },
      write(value) {
        const frame = JSON.parse(value) as {
          type: string;
          message?: { content: string };
        };
        if (frame.type === "user" && frame.message)
          calls.push(["send", frame.message.content]);
      },
    };
  }) satisfies typeof adapter.spawnStream);
  stream.setStreamOwner("result", {
    find: () => ({ provider: "claude", terminal: false, turnLost: false }),
    isStarting: () => false,
    launch: () => Promise.resolve({ argv: [], env: {}, cwd: env.root }),
    setModelChoice: () => Promise.resolve(),
    setState: (_, __, state) => record("state", state),
    addCost: (_, __, delta, ___, total) => {
      const written = record("cost", delta);
      return (total ?? 0) >= capUsd
        ? stream.stopStream(key, "the spend cap was reached")
        : written;
    },
    setContextMax: () => Promise.resolve(),
    budgetEnded: () => record("budget"),
    exited: (_, __, midTurn) => record("exit", midTurn),
  });
  t.after(() => stream.stopStream(key));
  await stream.startStream(
    cardId,
    key,
    { argv: [], env: {}, cwd: env.root },
    "first",
  );
  const line = (frame: object) => receive(JSON.stringify(frame));
  return {
    calls,
    line,
    status: () => stream.streamStatus(cardId, key),
    send: (text: string) => stream.sendStream(cardId, key, text),
    choose: (choice: { effort: "low" }) =>
      stream.setStreamModel(cardId, key, choice),
    cancel: () => stream.interruptStream(cardId, key),
    result: (fields: object = {}) =>
      line({ type: "result", subtype: "success", ...fields }),
    crash: () => {
      exit({ code: 3, signal: null });
      return exited;
    },
  };
}

/** The lines of an automatic turn that are in flight when `/effort` goes out, in the order a real CLI sent them. */
async function effortInAutomaticTurn(t: TestContext, capUsd?: number) {
  const s = await resultStream(t, capUsd);
  s.result({ total_cost_usd: 1 });
  s.line({ type: "system", subtype: "task_updated" });
  s.line({ type: "system", subtype: "task_notification" });
  s.line({ type: "system", subtype: "background_tasks_changed" });
  s.line({ type: "system", subtype: "init" });
  await s.choose({ effort: "low" });
  s.line({ type: "system", subtype: "status" });
  s.line({
    type: "stream_event",
    parent_tool_use_id: null,
    event: { type: "message_start", message: { id: "automatic" } },
  });
  s.calls.length = 0;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const automaticResult = (fields: object = {}) =>
    s.result({
      origin: { kind: "task-notification" },
      num_turns: 1,
      queued_turn_count: 0,
      result_index: 1,
      total_cost_usd: 2,
      ...fields,
    });
  const effortResult = () => {
    s.line({ type: "system", subtype: "init" });
    s.line({ type: "assistant", message: { role: "assistant", content: [] } });
    s.result({
      num_turns: 0,
      queued_turn_count: 0,
      result_index: 2,
      local_command: "effort",
      total_cost_usd: 2,
    });
  };
  const sent = () =>
    s.calls.flatMap((call) => {
      const [kind, text] = call as string[];
      return kind === "send" ? [text] : [];
    });
  return { ...s, automaticResult, effortResult, sent };
}

void test("the automatic result before the /effort result keeps the turn open, then sends the held message", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.send("held"), "queued");
  s.automaticResult();
  assert.deepEqual(s.calls, [["cost", 1]], "the cost does not wait");
  s.line({ type: "system", subtype: "init" });
  t.mock.timers.tick(5_000);
  assert.equal(s.status().turn, "running");
  assert.deepEqual(s.sent(), []);
  s.effortResult();
  assert.deepEqual(s.calls, [
    ["cost", 1],
    ["cost", 0],
    ["state", "working"],
    ["send", "held"],
  ]);
  s.result({ total_cost_usd: 3 });
  assert.equal(s.status().turn, "idle");
  assert.equal(s.status().queued, 0);
});

void test("one result for the automatic turn and /effort ends the turn after the limit and sends the held message 1 time", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.send("held"), "queued");
  s.automaticResult();
  t.mock.timers.tick(4_999);
  assert.deepEqual(s.sent(), []);
  t.mock.timers.tick(1);
  assert.deepEqual(s.sent(), ["held"]);
  t.mock.timers.tick(5_000);
  assert.deepEqual(s.sent(), ["held"]);
  s.result({ total_cost_usd: 3 });
  assert.equal(s.status().turn, "idle");
});

void test("a Stop while the turn is held ends it and keeps the queued message", async (t) => {
  const s = await effortInAutomaticTurn(t);
  s.automaticResult();
  assert.equal(await s.send("held"), "queued");
  assert.equal(await s.cancel(), true);
  assert.equal(s.status().turn, "idle");
  t.mock.timers.tick(5_000);
  assert.deepEqual(s.sent(), []);
  assert.equal(s.status().unsent, "held");
});

void test("a review spend cap on the held cost stops the child and sends nothing", async (t) => {
  const s = await effortInAutomaticTurn(t, 2);
  assert.equal(await s.send("held"), "queued");
  s.automaticResult();
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5_000);
  assert.equal(s.status().alive, false);
  assert.deepEqual(s.sent(), []);
  assert.equal(s.status().unsent, "held");
});

void test("a Stop in the automatic turn keeps a message the user sends after it", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.cancel(), true);
  assert.equal(await s.send("after stop"), "queued");
  s.automaticResult({ subtype: "error_during_execution", is_error: true });
  s.effortResult();
  assert.equal(s.status().turn, "idle");
  assert.ok(
    s.sent().includes("after stop") || s.status().unsent === "after stop",
  );
});

void test("a spend cap on the automatic result is counted when the child exits next", async (t) => {
  const s = await effortInAutomaticTurn(t);
  s.automaticResult({ subtype: "error_max_budget_usd", is_error: true });
  await s.crash();
  await new Promise((resolve) => setImmediate(resolve));
  const kinds = s.calls.map((call) => (call as string[])[0]);
  assert.ok(kinds.includes("budget"), "the review budget ends");
  assert.ok(kinds.includes("cost"), "the cost is written");
});

void test("2 held messages go out one at a time after the /effort result", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.send("one"), "queued");
  assert.equal(await s.send("two"), "queued");
  s.automaticResult();
  assert.deepEqual(s.sent(), []);
  s.effortResult();
  assert.deepEqual(s.sent(), ["one"]);
  assert.equal(s.status().turn, "running");
  s.result({ total_cost_usd: 3 });
  assert.deepEqual(s.sent(), ["one", "two"]);
  assert.equal(s.status().turn, "running");
  s.result({ total_cost_usd: 4 });
  assert.equal(s.status().turn, "idle");
});

void test("an automatic result with no origin ends the turn as before", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.send("held"), "queued");
  s.automaticResult({ origin: undefined });
  assert.deepEqual(s.sent(), ["held"]);
});

void test("a child that exits before the /effort result does not report the command as a lost message", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.send("held"), "queued");
  s.automaticResult();
  await s.crash();
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(5_000);
  assert.equal(s.status().alive, false);
  assert.deepEqual(s.sent(), []);
  assert.doesNotMatch(s.status().notice ?? "", /effort/);
  assert.match(s.status().notice ?? "", /1 queued message was not sent/);
});

void test("a child that exits while the turn is held does not report a lost turn", async (t) => {
  const s = await effortInAutomaticTurn(t);
  s.automaticResult();
  s.line({ type: "system", subtype: "init" });
  await s.crash();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    s.calls.filter((call) => (call as string[])[0] === "exit"),
    [["exit", false]],
  );
});

void test("a usage rejection before the automatic result leaves no limit turn for an account move", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  let receive!: (line: string) => void;
  const adapter = getProvider("claude");
  t.mock.method(adapter, "spawnStream", ((_, __, onLine) => {
    receive = onLine;
    let exit!: (value: { code: number; signal: null }) => void;
    const exited = new Promise<{ code: number; signal: null }>((resolve) => {
      exit = resolve;
    });
    return {
      exited,
      write: () => undefined,
      stop() {
        exit({ code: 0, signal: null });
        return exited;
      },
    };
  }) satisfies typeof adapter.spawnStream);
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, "limit", "");
  await store.completeStart(id, undefined, {
    workspacePath: env.root,
    branch: "limit",
    tmuxSession: undefined,
  });
  const sid = store.getCard(id)!.activeSessionId!;
  await store.setSessionRuntime(id, sid, "stream");
  stream.setStreamLauncher(() =>
    Promise.resolve({ argv: [], env: {}, cwd: env.root }),
  );
  t.after(() => stream.stopStream(sid));
  const line = (frame: object) => receive(JSON.stringify(frame));
  await stream.sendStream(id, sid, "start");
  line({ type: "result", subtype: "success" });
  await stream.setStreamModel(id, sid, { effort: "low" });
  line({ type: "rate_limit_event", rate_limit_info: { status: "rejected" } });
  line({
    type: "result",
    subtype: "success",
    origin: { kind: "task-notification" },
    num_turns: 1,
  });
  t.mock.timers.tick(61_000);
  assert.equal(stream.streamLimitTurn(sid), undefined);
});

void test("a child that exits in a model turn after the automatic result reports a lost turn", async (t) => {
  const s = await effortInAutomaticTurn(t);
  s.automaticResult();
  s.line({
    type: "stream_event",
    parent_tool_use_id: null,
    event: { type: "message_start", message: { id: "second" } },
  });
  await s.crash();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(
    s.calls.filter((call) => (call as string[])[0] === "exit"),
    [["exit", true]],
  );
});
