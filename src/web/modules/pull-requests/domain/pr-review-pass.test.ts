import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ReviewFinding,
  ReviewPost,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { groupBySeverity } from "./pr-review-findings.js";
import {
  bulkDecision,
  findingDecision,
  nextAfterDecision,
  passState,
  passTally,
  stripSegments,
  type PassState,
} from "./pr-review-pass.js";

function finding(
  id: string,
  severity: ReviewFinding["severity"],
  state?: ReviewFinding["state"],
): ReviewFinding {
  return {
    id,
    file: "a.ts",
    line: 1,
    severity,
    comment: "c",
    reason: "r",
    ...(state ? { state } : {}),
  };
}

function run(over: Partial<ReviewRun> = {}): ReviewRun {
  return {
    id: "r1",
    findings: [],
    dismissed: [],
    edits: {},
    ...over,
  } as ReviewRun;
}

function state(over: Partial<Record<keyof PassState, string[]>>): PassState {
  return {
    kept: new Set(over.kept),
    dismissed: new Set(over.dismissed),
    edited: new Set(over.edited),
    posted: new Set(over.posted),
  };
}

const post = (ids: string[]): ReviewPost =>
  ({
    runId: "r1",
    inlineFindingIds: ids,
    bodyFindingIds: [],
  }) as unknown as ReviewPost;

test("a run stored before the pass has every finding undecided except the dismissed", () => {
  const s = passState(run({ dismissed: ["b"], edits: { a: "x" } }), []);
  assert.equal(findingDecision("a", s), "none");
  assert.equal(findingDecision("b", s), "dismiss");
});

test("dismiss wins over keep, and a kept finding with own text is an edit", () => {
  const s = passState(
    run({ kept: ["a", "b", "c"], dismissed: ["c"], edits: { b: "x" } }),
    [post(["a"])],
  );
  assert.deepEqual(
    ["a", "b", "c", "d"].map((id) => findingDecision(id, s)),
    ["keep", "edit", "dismiss", "none"],
  );
  assert.deepEqual([...s.posted], ["a"]);
});

test("the strip has one segment per finding and the tally counts what the post sends", () => {
  const findings = [
    finding("a", "blocker"),
    finding("b", "should-fix"),
    finding("c", "nit"),
    finding("d", "nit"),
    finding("e", "nit", "fixed"),
    finding("p", "blocker"),
  ];
  const s = state({
    kept: ["a", "b", "p"],
    edited: ["b"],
    dismissed: ["c"],
    posted: ["p"],
  });
  assert.deepEqual(
    stripSegments(findings, s, "d").map((g) => [
      g.id,
      g.decision,
      g.posted,
      g.current,
    ]),
    [
      ["a", "keep", false, false],
      ["b", "edit", false, false],
      ["c", "dismiss", false, false],
      ["d", "none", false, true],
      ["e", "none", false, false],
      ["p", "keep", true, false],
    ],
  );
  assert.deepEqual(passTally(findings, s), {
    kept: 3,
    edited: 1,
    dismissed: 1,
    undecided: 1,
    toPost: ["a", "b"],
  });
});

test("after a decision the stage moves to the next waiting finding, then back, then to none", () => {
  const findings = ["a", "b", "c", "d"].map((id) => finding(id, "blocker"));
  assert.equal(nextAfterDecision(findings, state({ kept: ["b"] }), "b"), "c");
  assert.equal(
    nextAfterDecision(findings, state({ kept: ["c", "d"] }), "d"),
    "b",
  );
  assert.equal(
    nextAfterDecision(findings, state({ kept: ["a", "b", "c", "d"] }), "d"),
    null,
  );
});

test("Keep all N acts on undecided findings only, and nits get Dismiss all", () => {
  const findings = [
    finding("a", "blocker"),
    finding("b", "blocker"),
    finding("c", "blocker"),
    finding("d", "blocker"),
    finding("e", "blocker", "fixed"),
    finding("n1", "nit"),
    finding("n2", "nit"),
  ];
  const s = state({ kept: ["a"], dismissed: ["b"], posted: ["c"] });
  const [blockers, nits] = groupBySeverity(findings);
  assert.ok(blockers && nits);
  assert.deepEqual(bulkDecision(blockers, s), {
    decision: "keep",
    ids: ["d"],
  });
  assert.deepEqual(bulkDecision(nits, s), {
    decision: "dismiss",
    ids: ["n1", "n2"],
  });
  assert.deepEqual(
    bulkDecision(blockers, state({ kept: ["a", "b", "c", "d"] })).ids,
    [],
  );
});
