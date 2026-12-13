import assert from "node:assert/strict";
import { test } from "node:test";
import { loadGoldenSet } from "../framework/golden-set.js";
import { runCases } from "../framework/runner.js";
import { buildScorecard, type Scorecard } from "../framework/scorecard.js";
import {
  GOLDEN_DIR,
  promptHash,
  reReviewCaseSchema,
  reReviewPrompt,
  scoreCase,
  stubAnswer,
  type ReReviewCase,
} from "./suite.js";

const BASE = "1111111111111111111111111111111111111111";
const FIX = "2222222222222222222222222222222222222222";
const OUTSIDE = "3333333333333333333333333333333333333333";

const item: ReReviewCase = {
  id: "handled/stub",
  path: "handled",
  source: "hand-written",
  context: {
    repo: "stub-org/stub-repo",
    number: 7,
    headSha: FIX,
    newBase: BASE,
    threads: [
      {
        id: "T1",
        origin: "dispatch",
        author: "quill-ash",
        path: "src/a.ts",
        line: 3,
        outdated: false,
        diffBase: BASE,
        comments: "quill-ash: Guard the empty list before items[0].",
      },
    ],
    diffs: { T1: `commit ${FIX}\n+  if (items.length === 0) return 0;` },
    newDiff: `commit ${FIX}\n+  if (items.length === 0) return 0;`,
    changedFiles: ["src/a.ts"],
    ranges: { T1: [FIX] },
  },
  expected: {
    verdicts: { T1: "handled" },
    proven: { T1: true },
    newFindingFiles: ["src/a.ts"],
  },
};

const FINDING = {
  id: "f1",
  file: "src/a.ts",
  line: 3,
  severity: "nit",
  comment: "text",
  reason: "why",
};

/**
 * The raw output text of a model for the stub case, with fields that a test can replace.
 */
function output(
  threads: unknown[] = [
    {
      threadId: "T1",
      verdict: "handled",
      reason: "The guard is in.",
      proof: { commit: FIX.slice(0, 7), file: "src/a.ts", lines: [3, 3] },
    },
  ],
  findings: unknown[] = [FINDING],
): string {
  return JSON.stringify({
    version: 1,
    headSha: FIX,
    status: "done",
    threads,
    findings,
  });
}

/**
 * Score one raw output for the stub case through the runner.
 */
async function scoreWith(raw: string, c: ReReviewCase = item) {
  const [run] = await runCases([c], () => Promise.resolve(raw));
  return scoreCase(c, run);
}

void test("a correct output passes each exact check", async () => {
  const score = await scoreWith(output());
  assert.deepEqual(score.checks, {
    parse: true,
    verdict: true,
    proofInRange: true,
    noUnknownThread: true,
    newOnChangedFiles: true,
  });
  assert.equal(score.pass, true);
  assert.equal(score.output, output());
});

void test("text that is not JSON fails parse and every other check", async () => {
  const score = await scoreWith("Sure! Here is the JSON.");
  assert.equal(score.pass, false);
  assert.ok(Object.values(score.checks).every((ok) => !ok));
  assert.match(score.error ?? "", /not valid JSON/);
});

void test("a run error fails each check and keeps the error", async () => {
  const [run] = await runCases([item], () => Promise.reject(new Error("cap")));
  const score = scoreCase(item, run);
  assert.equal(score.pass, false);
  assert.equal(score.checks.parse, false);
  assert.match(score.error ?? "", /cap/);
});

void test("a wrong or missing verdict fails verdict", async () => {
  const wrong = await scoreWith(
    output([
      {
        threadId: "T1",
        verdict: "partly",
        reason: "Half.",
        proof: { commit: FIX },
      },
    ]),
  );
  assert.equal(wrong.checks.verdict, false);
  assert.equal(wrong.checks.proofInRange, true);
  const missing = await scoreWith(output([]));
  assert.equal(missing.checks.verdict, false);
  assert.equal(missing.checks.noUnknownThread, true);
});

void test("a proof commit outside the range fails proofInRange", async () => {
  const score = await scoreWith(
    output([
      {
        threadId: "T1",
        verdict: "handled",
        reason: "Done.",
        proof: { commit: OUTSIDE },
      },
    ]),
  );
  assert.equal(score.checks.proofInRange, false);
  assert.equal(score.checks.verdict, true);
});

void test("a bad sha in a second entry for the thread still fails proofInRange", async () => {
  const score = await scoreWith(
    output([
      {
        threadId: "T1",
        verdict: "handled",
        reason: "a",
        proof: { commit: FIX },
      },
      {
        threadId: "T1",
        verdict: "handled",
        reason: "b",
        proof: { commit: OUTSIDE },
      },
    ]),
  );
  assert.equal(score.checks.proofInRange, false);
});

void test("a handled verdict with no proof fails proofInRange when proven is expected", async () => {
  const score = await scoreWith(
    output([{ threadId: "T1", verdict: "handled", reason: "Done." }]),
  );
  assert.equal(score.checks.proofInRange, false);
  const noExpectation: ReReviewCase = {
    ...item,
    expected: { ...item.expected, proven: undefined },
  };
  const loose = await scoreWith(
    output([{ threadId: "T1", verdict: "handled", reason: "Done." }]),
    noExpectation,
  );
  assert.equal(loose.checks.proofInRange, true);
});

void test("proven false passes with no proof, fails with a range commit, and the stub gives no proof", async () => {
  const unproven: ReReviewCase = {
    ...item,
    expected: { ...item.expected, proven: { T1: false } },
  };
  const bare = await scoreWith(
    output([{ threadId: "T1", verdict: "handled", reason: "Done." }]),
    unproven,
  );
  assert.equal(bare.checks.proofInRange, true);
  const cited = await scoreWith(output(), unproven);
  assert.equal(cited.checks.proofInRange, false);
  const stub = JSON.parse(await stubAnswer(unproven)) as {
    threads: { proof?: unknown }[];
  };
  assert.equal(stub.threads[0].proof, undefined);
});

void test("a verdict for an unknown thread fails noUnknownThread", async () => {
  const score = await scoreWith(
    output([
      {
        threadId: "T1",
        verdict: "handled",
        reason: "Done.",
        proof: { commit: FIX },
      },
      { threadId: "T9", verdict: "handled", reason: "Made up." },
    ]),
  );
  assert.equal(score.checks.noUnknownThread, false);
  assert.equal(score.checks.verdict, true);
});

void test("a finding on an unchanged file fails newOnChangedFiles", async () => {
  const score = await scoreWith(
    output(undefined, [FINDING, { ...FINDING, id: "f2", file: "src/old.ts" }]),
  );
  assert.equal(score.checks.newOnChangedFiles, false);
});

void test("a missing expected finding fails newOnChangedFiles", async () => {
  const score = await scoreWith(output(undefined, []));
  assert.equal(score.checks.newOnChangedFiles, false);
});

void test("the schema rejects an unknown field, a key that is not a thread and an unchanged finding file", () => {
  assert.equal(reReviewCaseSchema.safeParse(item).success, true);
  assert.equal(
    reReviewCaseSchema.safeParse({ ...item, extra: 1 }).success,
    false,
  );
  const badKey = {
    ...item,
    expected: { verdicts: { T2: "handled" } },
  };
  assert.equal(reReviewCaseSchema.safeParse(badKey).success, false);
  const badFile = {
    ...item,
    expected: { ...item.expected, newFindingFiles: ["src/old.ts"] },
  };
  assert.equal(reReviewCaseSchema.safeParse(badFile).success, false);
  const badSha = {
    ...item,
    context: { ...item.context, headSha: "abc" },
  };
  assert.equal(reReviewCaseSchema.safeParse(badSha).success, false);
});

void test("the inline prompt holds the comment one time and the head sha", () => {
  const prompt = reReviewPrompt(item);
  assert.equal(prompt.split("Guard the empty list").length, 2);
  assert.ok(prompt.includes(`Head commit: ${FIX}`));
});

void test("promptHash is stable and 12 hex characters", () => {
  assert.match(promptHash(), /^[0-9a-f]{12}$/);
  assert.equal(promptHash(), promptHash());
});

void test("the golden set loads with one case for each path and a 20 thread case", () => {
  const set = loadGoldenSet(GOLDEN_DIR, reReviewCaseSchema);
  assert.deepEqual([...new Set(set.cases.map((c) => c.path))].sort(), [
    "bot-thread",
    "force-push",
    "handled",
    "many-threads",
    "new-problem",
    "no-proof",
    "not-correct",
    "not-handled",
    "outdated-line-gone",
    "partly",
  ]);
  const many = set.cases.find((c) => c.path === "many-threads");
  assert.equal(many?.context.threads.length, 20);
  for (const c of set.cases) {
    assert.deepEqual(
      Object.keys(c.expected.verdicts).sort(),
      c.context.threads.map((t) => t.id).sort(),
      c.id,
    );
  }
});

void test("a stub run passes each golden case and a rescore of the stored card gives the same checks", async () => {
  const set = loadGoldenSet(GOLDEN_DIR, reReviewCaseSchema);
  const runs = await runCases(set.cases, stubAnswer, 2);
  const card = buildScorecard(
    {
      suite: "re-review",
      goldenVersion: set.version,
      model: "stub",
      promptHash: promptHash(),
      date: "2026-01-01T00:00:00.000Z",
      runId: "stub",
      goldenCaseCount: set.cases.length,
    },
    set.cases.map((c, i) => scoreCase(c, runs[i])),
  );
  assert.equal(card.passCount, set.cases.length);
  const stored = JSON.parse(JSON.stringify(card)) as Scorecard;
  const byId = new Map(set.cases.map((c) => [c.id, c]));
  const again = stored.cases.map((c) => {
    const golden = byId.get(c.id);
    assert.ok(golden);
    return scoreCase(golden, {
      id: c.id,
      output: c.output as string,
      latencyMs: c.latencyMs,
    });
  });
  assert.deepEqual(
    again.map((c) => c.checks),
    card.cases.map((c) => c.checks),
  );
});
