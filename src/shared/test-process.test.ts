import assert from "node:assert/strict";
import test from "node:test";
import { sweepOverrideWarning, sweepScope } from "./test-process.js";

void test("only valid sweep overrides outside tests give a boot warning", () => {
  for (const [value, effect] of [
    ["none", "sweeps off"],
    ["own", "only this instance"],
    ["all", "every Dispatch ttyd and tunnel in scope"],
  ]) {
    const warning = sweepOverrideWarning(false, value);
    assert.ok(warning);
    assert.ok(warning.includes(`DISPATCH_TEST_SWEEP=${value}`));
    assert.ok(warning.includes(effect));
    assert.equal(sweepOverrideWarning(true, value), null);
  }
  for (const value of [undefined, "", "ALL", " own", "other"]) {
    assert.equal(sweepOverrideWarning(false, value), null);
  }
});

for (const testing of [true, false]) {
  void test(`sweep scope with test detection set to ${testing}`, () => {
    for (const value of ["none", "own", "all"]) {
      assert.equal(sweepScope(testing, value), value);
    }
    for (const value of ["", "ALL", " own", "other"]) {
      assert.equal(sweepScope(testing, value), testing ? "none" : "all");
    }
  });
}

void test("sweep defaults and environment overrides", () => {
  const prior = process.env.DISPATCH_TEST_SWEEP;
  try {
    delete process.env.DISPATCH_TEST_SWEEP;
    assert.equal(sweepScope(false), "all");
    assert.equal(sweepScope(), "none");
    process.env.DISPATCH_TEST_SWEEP = "own";
    assert.equal(sweepScope(), "own");
  } finally {
    if (prior === undefined) delete process.env.DISPATCH_TEST_SWEEP;
    else process.env.DISPATCH_TEST_SWEEP = prior;
  }
});
