import assert from "node:assert/strict";
import { test } from "node:test";
import { canFind, findCount, stepMatch, occurrences } from "./thread-find.js";
test("find wraps in both directions and clamps after a shorter streamed reply", () => {
  assert.equal(stepMatch(0, 3, -1), 2);
  assert.equal(stepMatch(2, 3, 1), 0);
  assert.equal(stepMatch(9, 2, 0), 1);
  assert.equal(stepMatch(1, 0, -1), 0);
});
test("find counts literal, case insensitive, non-overlapping matches with DOM offsets", () => {
  assert.deepEqual(occurrences("🍏A.b a.B", "a.b"), [2, 6]);
  assert.deepEqual(occurrences("aaa", "aa"), [0]);
  assert.deepEqual(occurrences("abc", ""), []);
});

test("multiple spaces and punctuation typed on a phone match the rendered phrase", () => {
  const lengths: number[] = [];
  assert.deepEqual(occurrences("Let’s\n  go", "let's go", lengths), [0]);
  assert.deepEqual(lengths, [10]);
});

test("the count stays blank before a query and reports empty results", () => {
  assert.equal(findCount("", 0, 0), "");
  assert.equal(findCount("x", 0, 0), "0 of 0");
  assert.equal(findCount("x", 1, 3), "2 of 3");
});

test("only a full page chat can claim find from a sibling pane", () => {
  assert.ok(!canFind(false, false, false));
  assert.ok(canFind(true, false, false));
  assert.ok(canFind(false, true, false));
  assert.ok(canFind(false, false, true));
});
