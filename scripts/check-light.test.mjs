import assert from "node:assert/strict";
import test from "node:test";
import { checkLight } from "./check-light.mjs";

function runWith(failing) {
  const ran = [];
  const logged = [];
  const code = checkLight(
    (command, args) => {
      ran.push(args.at(-1));
      return { status: args.at(-1) === failing ? 1 : 0 };
    },
    (line) => logged.push(line),
  );
  return { code, ran, logged };
}

test("runs each step in order", () => {
  const { code, ran, logged } = runWith(null);
  assert.equal(code, 0);
  assert.deepEqual(ran, [
    "format:check",
    "lint",
    "scripts/web-layout.mjs",
    "scripts/server-layout.test.mjs",
    "invariants",
    "depcruise",
  ]);
  assert.deepEqual(logged, []);
});

test("stops at the first failed step and names it", () => {
  const { code, ran, logged } = runWith("scripts/web-layout.mjs");
  assert.equal(code, 1);
  assert.equal(ran.length, 3);
  assert.deepEqual(logged, ["check:light failed at the step web-layout."]);
});
