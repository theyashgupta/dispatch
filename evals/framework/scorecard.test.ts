import assert from "node:assert/strict";
import { test } from "node:test";
import { addJudgeSignal, buildScorecard, type CaseScore } from "./scorecard.js";
import { compareScorecards } from "./swap-gate.js";

const meta = {
  suite: "demo",
  goldenVersion: "1.0.0",
  model: "claude-stub",
  promptHash: "abc",
  date: "2026-12-12T00:00:00.000Z",
  runId: "r",
  goldenCaseCount: 2,
};

const cases: CaseScore[] = [
  { id: "p/a", path: "p", pass: true, checks: { parse: true }, latencyMs: 40 },
  { id: "p/b", path: "p", pass: false, checks: { parse: false }, latencyMs: 9 },
];

void test("buildScorecard tallies each check, the passes and the p95 latency", () => {
  const card = buildScorecard(meta, cases);
  assert.deepEqual(card.totals, { parse: { pass: 1, total: 2 } });
  assert.equal(card.passCount, 1);
  assert.equal(card.caseCount, 2);
  assert.equal(card.p95LatencyMs, 40);
});

void test("a judge result never changes a pass, a check or the gate verdict", async () => {
  const judged = await addJudgeSignal(cases, (item) =>
    Promise.resolve({ verdict: item.pass ? "unsupported" : "supported" }),
  );
  assert.deepEqual(
    judged.map((c) => [c.pass, c.checks]),
    cases.map((c) => [c.pass, c.checks]),
  );
  assert.deepEqual(judged[0].signal, { verdict: "unsupported" });
  const plain = buildScorecard(meta, cases);
  const withJudge = buildScorecard(meta, judged);
  assert.equal(withJudge.passCount, plain.passCount);
  assert.deepEqual(withJudge.totals, plain.totals);
  assert.equal(compareScorecards(plain, withJudge).verdict, "PASS");
});
