import assert from "node:assert/strict";
import { test } from "node:test";
import { buildScorecard, type CaseScore } from "./scorecard.js";
import { compareScorecards } from "./swap-gate.js";

/**
 * A case score with the given check results.
 */
function score(id: string, checks: Record<string, boolean>): CaseScore {
  return {
    id,
    path: id.split("/")[0],
    pass: Object.values(checks).every(Boolean),
    checks,
    latencyMs: 10,
  };
}

/**
 * A scorecard over the given cases.
 */
function card(cases: CaseScore[], overrides: { goldenVersion?: string } = {}) {
  return buildScorecard(
    {
      suite: "demo",
      goldenVersion: overrides.goldenVersion ?? "1.0.0",
      model: "claude-stub",
      promptHash: "abc",
      date: "2026-12-12T00:00:00.000Z",
      runId: "r",
      goldenCaseCount: 3,
    },
    cases,
  );
}

const baseline = card([
  score("p/a", { parse: true, owner: true }),
  score("p/b", { parse: true, owner: false }),
  score("q/c", { parse: true, owner: true }),
]);

void test("the gate passes when no exact check gets worse", () => {
  const candidate = card([
    score("p/a", { parse: true, owner: true }),
    score("p/b", { parse: true, owner: true }),
    score("q/c", { parse: true, owner: true }),
  ]);
  const result = compareScorecards(baseline, candidate);
  assert.equal(result.verdict, "PASS");
  assert.ok(result.lines.includes("case now passes: p/b"));
});

void test("the gate fails when one exact check passes on fewer cases", () => {
  const candidate = card([
    score("p/a", { parse: true, owner: true }),
    score("p/b", { parse: false, owner: false }),
    score("q/c", { parse: true, owner: true }),
  ]);
  const result = compareScorecards(baseline, candidate);
  assert.equal(result.verdict, "FAIL");
  assert.ok(result.lines.includes("WORSE parse: 3 -> 2"));
});

void test("the gate is INVALID on another golden version", () => {
  const candidate = card(baseline.cases, { goldenVersion: "1.1.0" });
  assert.equal(compareScorecards(baseline, candidate).verdict, "INVALID");
});

void test("a slice compares only the cases in both runs", () => {
  const slice = card([score("q/c", { parse: true, owner: true })]);
  const result = compareScorecards(baseline, slice);
  assert.equal(result.verdict, "PASS");
  assert.ok(result.lines.includes("cases compared: 1"));
});

void test("the gate is INVALID when no case is in both runs", () => {
  const other = card([score("r/z", { parse: true })]);
  assert.equal(compareScorecards(baseline, other).verdict, "INVALID");
});
