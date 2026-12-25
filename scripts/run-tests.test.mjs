import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import {
  cancellation,
  createRunner,
  nodeTest,
  shard,
  timing,
} from "./run-tests.mjs";

test("nodeTest removes DISPATCH_DIR only from the child", (t) => {
  const previous = process.env.DISPATCH_DIR;
  t.after(() => {
    if (previous === undefined) delete process.env.DISPATCH_DIR;
    else process.env.DISPATCH_DIR = previous;
  });
  process.env.DISPATCH_DIR = "inherited";
  const run = (_args, options) => options.env;
  const env = nodeTest(run, ["example.test.ts"]);
  assert.equal(Object.hasOwn(env, "DISPATCH_DIR"), false);
  assert.equal(process.env.DISPATCH_DIR, "inherited");
});

test("nodeTest replaces inherited production and preserves development", (t) => {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  const run = (_args, options) => options.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  assert.equal(nodeTest(run, []), "test");
  process.env.NODE_ENV = "development";
  assert.equal(nodeTest(run, []), "development");
});

test("timing reports two paths in one argument on one line", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const code = await timing(
    () => assert.fail("unexpected run"),
    ["a.test.ts b.test.ts"],
  );
  assert.equal(code, 2);
  assert.deepEqual(
    error.mock.calls.map((call) => call.arguments),
    [
      [
        '✖ 0 tests ran, no test file matches: "a.test.ts b.test.ts" One argument holds several paths. zsh does not split a variable by default. Use ${=VAR}.',
      ],
    ],
  );
});

test("shards cover each file once and reject a bad spec", () => {
  const files = ["a", "b", "c", "d", "e"];
  assert.deepEqual(shard(files, undefined), files);
  assert.deepEqual(shard(files, "1/2"), ["a", "c", "e"]);
  assert.deepEqual(shard(files, "2/2"), ["b", "d"]);
  for (const spec of ["0/2", "3/2", "1", "a/b", "1.5/2"]) {
    assert.equal(shard(files, spec), null, spec);
  }
});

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
