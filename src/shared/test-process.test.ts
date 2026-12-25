import assert from "node:assert/strict";
import test from "node:test";
import { sweepScope } from "./test-process.js";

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
