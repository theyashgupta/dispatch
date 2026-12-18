import assert from "node:assert/strict";
import { test } from "node:test";
import { clearNeedsConfirm } from "./use-clear-context.js";

test("a stream turn asks unless the status says idle", () => {
  assert.equal(clearNeedsConfirm(true, "running", undefined), true);
  assert.equal(clearNeedsConfirm(true, undefined, undefined), true);
  assert.equal(clearNeedsConfirm(true, "idle", undefined), false);
});

test("a terminal card asks only while working", () => {
  assert.equal(clearNeedsConfirm(false, undefined, "working"), true);
  assert.equal(clearNeedsConfirm(false, undefined, "idle"), false);
});
