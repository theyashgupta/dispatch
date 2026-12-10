import assert from "node:assert/strict";
import test from "node:test";
import { reviewBodyText } from "./pr-review-payload.js";

test("the review body is the summary, then one bullet per finding not in the diff", () => {
  const item = { file: "a.ts", line: 3, comment: "c" };
  assert.equal(reviewBodyText("  Sum  ", [item]), "Sum\n\n- a.ts:3: c");
  assert.equal(
    reviewBodyText("", [item, { ...item, line: 4 }]),
    "- a.ts:3: c\n- a.ts:4: c",
  );
  assert.equal(reviewBodyText(" ", []), "");
});

test("a multi-line comment stays inside its bullet", () => {
  assert.equal(
    reviewBodyText("", [{ file: "a.ts", line: 3, comment: "one\ntwo\n" }]),
    "- a.ts:3: one\n  two",
  );
});
