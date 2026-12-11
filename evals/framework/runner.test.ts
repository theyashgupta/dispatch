import assert from "node:assert/strict";
import { test } from "node:test";
import { describeError, runCases } from "./runner.js";

const cases = [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }];

void test("runCases keeps case order when calls finish out of order", async () => {
  const delays: Record<string, number> = { a: 30, b: 5, c: 20, d: 1 };
  const runs = await runCases(
    cases,
    async (c) => {
      await new Promise((r) => setTimeout(r, delays[c.id]));
      return c.id.toUpperCase();
    },
    3,
  );
  assert.deepEqual(
    runs.map((r) => [r.id, r.output]),
    [
      ["a", "A"],
      ["b", "B"],
      ["c", "C"],
      ["d", "D"],
    ],
  );
});

void test("runCases turns an error into a failed case and runs the rest", async () => {
  const runs = await runCases(cases, (c) =>
    c.id === "b"
      ? Promise.reject(
          new Error("stub model failed", { cause: new Error("exit 1") }),
        )
      : Promise.resolve(c.id),
  );
  assert.equal(runs[1].error, "stub model failed <- exit 1");
  assert.equal(runs[1].output, undefined);
  assert.deepEqual(
    runs.filter((r) => r.error === undefined).map((r) => r.id),
    ["a", "c", "d"],
  );
});

void test("runCases never runs more calls at one time than the pool size", async () => {
  let active = 0;
  let peak = 0;
  await runCases(
    cases,
    async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
    },
    2,
  );
  assert.equal(peak, 2);
});

void test("describeError reads a value that is not an Error", () => {
  assert.equal(describeError("plain"), "plain");
});

void test("describeError keeps the exit code and the output of a CLI error", () => {
  const error = Object.assign(new Error("Command failed: claude -p"), {
    code: 1,
    stderr: "",
    stdout: "Invalid API key\n",
  });
  assert.equal(
    describeError(error),
    "Command failed: claude -p | code 1 | stdout: Invalid API key",
  );
});
