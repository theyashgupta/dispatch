import assert from "node:assert/strict";
import test from "node:test";
import { Delegations } from "./delegation.service.js";

function setup() {
  const timers = new Set<() => void>();
  const stops: string[] = [];
  const calls = new Delegations(
    (id) => {
      stops.push(id);
      return Promise.resolve();
    },
    (fn, ms) => {
      assert.equal(ms, 45000);
      timers.add(fn);
      return () => timers.delete(fn);
    },
  );
  const tick = () => {
    for (const fire of timers) fire();
  };
  return { calls, stops, tick, timers };
}

test("queued retries share one call and a timeout leaves the permission open", async () => {
  const { calls, stops, tick, timers } = setup();
  const secret = "Az9k".repeat(8);
  const sent: string[] = [];
  const start = ({ task }: { task: string }) => {
    sent.push(task);
    return Promise.resolve();
  };
  const send = () => calls.delegate("a", 1, secret, undefined, start);
  const first = send();
  const retry = send();
  const busy = await calls.delegate("a", 2, "other", undefined, start);
  assert.ok(typeof busy === "string");
  assert.match(busy, /open call/);
  tick();
  const result = await first;
  assert.ok(typeof result !== "string");
  const { callId } = result;
  assert.equal(result.state, "running");
  assert.deepEqual(await retry, result);
  assert.deepEqual(sent, ["[masked]"]);
  assert.equal((await calls.read("b", "cancel_call", callId)).state, "unknown");
  assert.equal(
    (await setup().calls.read("a", "wait", callId)).state,
    "unknown",
  );
  const base = { sessionId: "chat:" + callId, turnId: "t", seq: 1, at: "" };
  calls.event(callId, { ...base, type: "turn.started", source: "chat" });
  const wait = () => calls.read("a", "wait", callId);
  const timeout = wait();
  tick();
  assert.equal((await timeout).state, "running");
  assert.deepEqual(stops, []);
  const pending = [wait(), wait()];
  calls.event(callId, { ...base, type: "chat", text: secret, index: 0 });
  calls.event(callId, {
    ...base,
    type: "usage",
    from: "message",
    model: null,
    messageId: "t",
    usage: { output_tokens: 4 },
  });
  calls.event(callId, {
    ...base,
    type: "turn.ended",
    status: "completed",
    filesChanged: ["a.ts"],
  });
  calls.event(callId, {
    ...base,
    turnId: "next",
    type: "turn.started",
    source: "chat",
  });
  calls.event(callId, {
    ...base,
    turnId: "next",
    type: "turn.ended",
    status: "completed",
    lastAnswer: "later",
  });
  for (const response of [
    ...pending,
    calls.read("a", "call_status", callId),
    send(),
  ])
    assert.deepEqual(await response, {
      callId,
      state: "completed",
      text: "[masked]",
      denied: [],
      filesChanged: ["a.ts"],
      usage: { output_tokens: 4 },
    });
  assert.equal(timers.size, 0);
  assert.equal(sent.length, 1);
});

test("cancellation during startup prevents a late send", async () => {
  const { calls, stops } = setup();
  let resume = () => {};
  const gate = new Promise<void>((resolve) => {
    resume = resolve;
  });
  let sent = false;
  const pending = calls.delegate(
    "a",
    1,
    "task",
    undefined,
    async ({ signal }) => {
      await gate;
      if (!signal.aborted) sent = true;
    },
  );
  assert.ok(calls.busy("a"));
  await calls.stop("a");
  resume();
  const result = await pending;
  assert.ok(typeof result !== "string");
  assert.equal(result.state, "cancelled");
  assert.deepEqual(stops, [result.callId]);
  assert.equal(sent, false);
});
