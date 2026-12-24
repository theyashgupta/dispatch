import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { cancellation, createRunner } from "./run-tests.mjs";

test("forward once and exit immediately on the next signal", () => {
  const calls = [];
  const cancel = cancellation(
    (signal) => calls.push(signal),
    (code) => calls.push(code),
    (expire) => calls.push(expire),
  );
  cancel("SIGINT");
  assert.equal(calls[0], "SIGINT");
  assert.equal(typeof calls[1], "function");
  cancel("SIGTERM");
  assert.equal(calls[2], 143);
});

test("a child that ignores cancellation gets a bounded wait", () => {
  const calls = [];
  const cancel = cancellation(
    (signal) => calls.push(signal),
    assert.fail,
    (expire) => expire(),
  );
  cancel("SIGHUP");
  assert.deepEqual(calls, ["SIGHUP", "SIGKILL"]);
});

test("cancellation between files prevents the next spawn", async () => {
  const children = [];
  const runner = createRunner("manifest", () => {
    const child = new EventEmitter();
    children.push(child);
    return child;
  });
  const first = runner.run([], { env: {} });
  children[0].emit("exit", 0);
  assert.equal(await first, 0);
  runner.cancel("SIGINT");
  await assert.rejects(runner.run([], { env: {} }), /Test run cancelled/);
  assert.equal(children.length, 1);
  assert.equal(runner.signalCode, 130);
});
