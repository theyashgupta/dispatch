import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const stream = await import("../../services/orchestration/stream-session.js");
const { getProvider } = await import("../providers/index.js");
after(() => env.cleanup());

/** A stream session on a child that exists only in memory, so the test sets the order of each line. */
async function resultStream(t: TestContext) {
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
    addCost: (_, __, delta) => record("cost", delta),
    setContextMax: () => Promise.resolve(),
    budgetEnded: () => record("budget"),
    exited: () => record("exit"),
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
async function effortInAutomaticTurn(t: TestContext) {
  const s = await resultStream(t);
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
  const automaticResult = (fields: object = {}) =>
    s.result({
      origin: { kind: "task-notification" },
      num_turns: 1,
      queued_turn_count: 1,
      total_cost_usd: 2,
      ...fields,
    });
  const effortResult = () => {
    s.line({ type: "system", subtype: "init" });
    s.line({ type: "assistant", message: { role: "assistant", content: [] } });
    s.result({ num_turns: 0, local_command: "effort", total_cost_usd: 2 });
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

void test("one result for the automatic turn and /effort leaves no session on working", async (t) => {
  const s = await effortInAutomaticTurn(t);
  assert.equal(await s.send("held"), "queued");
  s.automaticResult({ queued_turn_count: 0 });
  assert.deepEqual(s.sent(), ["held"]);
  s.result({ total_cost_usd: 3 });
  assert.equal(s.status().turn, "idle");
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
  s.automaticResult();
  await s.crash();
  await new Promise((resolve) => setImmediate(resolve));
  assert.doesNotMatch(s.status().notice ?? "", /effort/);
});
