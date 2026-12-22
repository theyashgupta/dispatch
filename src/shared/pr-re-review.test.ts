import assert from "node:assert/strict";
import test from "node:test";
import {
  isBodyItem,
  effectiveVerdict,
  reReviewApproveBlock,
  type ThreadVerdict,
} from "./pr-re-review.js";

const verdict = (
  threadId: string,
  v: ThreadVerdict["verdict"],
  proven = true,
): ThreadVerdict => ({ threadId, verdict: v, reason: "r", proven });

test("the verdict of the user wins and counts as proven", () => {
  const verdicts = [verdict("t1", "not-handled")];
  assert.deepEqual(effectiveVerdict("t1", verdicts, { t1: "handled" }), {
    verdict: "handled",
    proven: true,
    byUser: true,
  });
  assert.deepEqual(effectiveVerdict("t1", verdicts, {}), {
    verdict: "not-handled",
    proven: true,
    byUser: false,
  });
  assert.deepEqual(effectiveVerdict("t9", verdicts, {}), {
    verdict: null,
    proven: false,
    byUser: false,
  });
});

test("Approve is open when each Dispatch and user thread is handled with proof or not correct", () => {
  const threads = [
    { id: "t1", origin: "dispatch" as const },
    { id: "t2", origin: "user" as const },
    { id: "t3", origin: "bot" as const },
  ];
  const block = reReviewApproveBlock({
    threads,
    verdicts: [verdict("t1", "handled"), verdict("t2", "not-correct")],
    edits: {},
    keptNewSeverities: ["nit"],
  });
  assert.equal(block, null);
});

test("a thread of the user with no proof, no verdict or a partial fix blocks Approve", () => {
  const threads = [
    { id: "t1", origin: "dispatch" as const },
    { id: "t2", origin: "user" as const },
    { id: "body:f1", origin: "dispatch" as const },
  ];
  assert.equal(
    reReviewApproveBlock({
      threads,
      verdicts: [verdict("t1", "handled", false), verdict("t2", "partly")],
      edits: {},
      keptNewSeverities: [],
    }),
    "3 of your threads are not handled.",
  );
  assert.equal(
    reReviewApproveBlock({
      threads,
      verdicts: [verdict("t1", "handled"), verdict("t2", "handled")],
      edits: {},
      keptNewSeverities: [],
    }),
    "1 of your threads is not handled.",
  );
});

test("a verdict that the user sets can open Approve", () => {
  assert.equal(
    reReviewApproveBlock({
      threads: [{ id: "t1", origin: "user" }],
      verdicts: [verdict("t1", "not-handled")],
      edits: { t1: "handled" },
      keptNewSeverities: [],
    }),
    null,
  );
});

test("a kept new blocker blocks Approve and threads of others never do", () => {
  assert.equal(
    reReviewApproveBlock({
      threads: [{ id: "t1", origin: "other" }],
      verdicts: [],
      edits: {},
      keptNewSeverities: ["blocker", "should-fix"],
    }),
    "1 new blocker needs a fix.",
  );
});

test("only the body prefix marks a review body item", () => {
  assert.equal(isBodyItem("body:f1"), true);
  assert.equal(isBodyItem("thread:body:f1"), false);
});
