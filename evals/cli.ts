import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import type { z } from "zod";
import { loadGoldenSet } from "./framework/golden-set.js";
import { prepareRunEnv } from "./framework/run-env.js";
import { runCases, type CaseRun } from "./framework/runner.js";
import {
  buildScorecard,
  type CaseScore,
  type Scorecard,
} from "./framework/scorecard.js";
import { compareScorecards } from "./framework/swap-gate.js";
import * as meeting from "./meeting-actions/suite.js";
import * as reReview from "./re-review/suite.js";

const RUNS_DIR = path.join(import.meta.dirname, ".runs");
const STUB_MODEL = "stub";
const USAGE = `usage:
  tsx evals/cli.ts run [--suite meeting-actions|re-review] --model <claude-model-id> [--default-config] [--path a,b] [--concurrency n] [--out file]
  tsx evals/cli.ts run --suite re-review --stub [--path a,b] [--out file]
  tsx evals/cli.ts rescore <scorecard.json> [--out file]
  tsx evals/cli.ts gate <candidate.json> [--baseline file]`;

interface EvalSuite<TCase extends { id: string; path: string }, TOutput> {
  name: string;
  goldenDir: string;
  baselinePath: string;
  schema: z.ZodType<TCase>;
  promptHash: () => string;
  scoreCase: (item: TCase, run: CaseRun<TOutput>) => CaseScore;
  model: () => Promise<(item: TCase) => Promise<TOutput>>;
  stub?: (item: TCase) => Promise<TOutput>;
}

/**
 * Stop the CLI with a message and an exit code.
 */
function fail(message: string, code = 2): never {
  console.error(message);
  process.exit(code);
}

/**
 * Load the real `generateMeetingDrafts` only when a model run starts.
 */
async function meetingModel(): Promise<
  (item: meeting.MeetingCase) => Promise<meeting.DraftOutput[]>
> {
  const { generateMeetingDrafts } =
    await import("../src/server/modules/meetings/meeting-draft.service.js");
  return (c) =>
    generateMeetingDrafts({ meeting: c.meeting, notes: c.notes, me: c.me });
}

/**
 * Send the inline re-review prompt of a case to one tool-less `claude -p` call and answer its raw text.
 *
 * @remarks The server modules load only when a model run starts, so a stub run and a rescore never
 * load them. The flags match the one-shot call of `generateMeetingDrafts`.
 */
async function reReviewModel(): Promise<
  (item: reReview.ReReviewCase) => Promise<string>
> {
  const { run } = await import("../src/server/shared/exec/index.js");
  const { resolveBinaryPath } =
    await import("../src/server/shared/binary/index.js");
  const { DISPATCH_DIR } = await import("../src/server/shared/config/index.js");
  const { managedClaudeEnv } =
    await import("../src/server/services/orchestration/claude-accounts.js");
  const claudePath = (await resolveBinaryPath("claude")) ?? "claude";
  return async (item) => {
    const { stdout } = await run(
      claudePath,
      [
        "-p",
        "--output-format",
        "text",
        "--tools",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
      ],
      {
        cwd: DISPATCH_DIR,
        timeout: 300_000,
        maxBuffer: 10 * 1024 * 1024,
        killEscalationMs: 5_000,
        env: managedClaudeEnv(),
        input: reReview.reReviewPrompt(item),
      },
    );
    return stdout;
  };
}

const meetingSuite: EvalSuite<meeting.MeetingCase, meeting.DraftOutput[]> = {
  name: meeting.SUITE_NAME,
  goldenDir: meeting.GOLDEN_DIR,
  baselinePath: meeting.BASELINE_PATH,
  schema: meeting.meetingCaseSchema,
  promptHash: meeting.promptHash,
  scoreCase: meeting.scoreCase,
  model: meetingModel,
};

const reReviewSuite: EvalSuite<reReview.ReReviewCase, string> = {
  name: reReview.SUITE_NAME,
  goldenDir: reReview.GOLDEN_DIR,
  baselinePath: reReview.BASELINE_PATH,
  schema: reReview.reReviewCaseSchema,
  promptHash: reReview.promptHash,
  scoreCase: reReview.scoreCase,
  model: reReviewModel,
  stub: reReview.stubAnswer,
};

/**
 * Write a scorecard as JSON and print its totals.
 */
function save(card: Scorecard, out: string | undefined): void {
  const file = out ?? path.join(RUNS_DIR, `${card.runId}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(card, null, 2)}\n`);
  console.log(`${card.passCount}/${card.caseCount} cases pass`);
  for (const [name, t] of Object.entries(card.totals)) {
    console.log(`  ${name}: ${t.pass}/${t.total}`);
  }
  for (const c of card.cases.filter((x) => !x.pass)) {
    const failed = Object.keys(c.checks).filter((k) => !c.checks[k]);
    console.log(
      `  FAIL ${c.id}: ${failed.join(", ")}${c.error ? ` (${c.error})` : ""}`,
    );
  }
  console.log(`p95 latency ${card.p95LatencyMs} ms. Written: ${file}`);
}

/**
 * Read a scorecard file.
 */
function readCard(file: string): Scorecard {
  return JSON.parse(fs.readFileSync(file, "utf8")) as Scorecard;
}

/**
 * Run the golden set of a suite through the real model call, or through the stub of the suite.
 *
 * @remarks The first model case runs alone, so an auth or config error costs one call. A stub run
 * skips the env check and records the model `stub`, so it can never pass as a model baseline.
 */
async function runSuite<TCase extends { id: string; path: string }, TOutput>(
  suite: EvalSuite<TCase, TOutput>,
  values: Record<string, unknown>,
): Promise<void> {
  const stub = values.stub === true;
  let model = STUB_MODEL;
  let execute: (item: TCase) => Promise<TOutput>;
  if (stub) {
    if (values.model !== undefined) fail("give --stub or --model, not both");
    if (suite.stub === undefined) fail(`suite ${suite.name} has no stub`);
    execute = suite.stub;
  } else {
    const refusal = prepareRunEnv(process.env, {
      model: typeof values.model === "string" ? values.model : "",
      defaultConfig: values["default-config"] === true,
    });
    if (refusal !== undefined) fail(refusal);
    model = String(values.model);
    execute = await suite.model();
  }
  const golden = loadGoldenSet(suite.goldenDir, suite.schema);
  const paths =
    typeof values.path === "string" ? values.path.split(",") : undefined;
  const cases = golden.cases.filter((c) => paths?.includes(c.path) ?? true);
  if (cases.length === 0) fail("no case matches --path");
  const first = await runCases(cases.slice(0, 1), execute, 1);
  if (first[0].error !== undefined) {
    fail(`first case failed, run stopped: ${first[0].error}`, 1);
  }
  const rest = await runCases(
    cases.slice(1),
    execute,
    Number(values.concurrency ?? 2),
  );
  const runs: CaseRun<TOutput>[] = [...first, ...rest];
  const date = new Date().toISOString();
  const card = buildScorecard(
    {
      suite: suite.name,
      goldenVersion: golden.version,
      model,
      promptHash: suite.promptHash(),
      date,
      runId: `${date.replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 7)}`,
      goldenCaseCount: golden.cases.length,
    },
    cases.map((c, i) => suite.scoreCase(c, runs[i])),
  );
  save(card, values.out as string | undefined);
}

/**
 * Score the stored outputs of a run again with the current checks. Makes no model call.
 */
function rescore<TCase extends { id: string; path: string }, TOutput>(
  suite: EvalSuite<TCase, TOutput>,
  old: Scorecard,
  out: string,
): void {
  const golden = loadGoldenSet(suite.goldenDir, suite.schema);
  if (old.goldenVersion !== golden.version) {
    fail(`run is golden ${old.goldenVersion}, the set is ${golden.version}`);
  }
  const byId = new Map(golden.cases.map((c) => [c.id, c]));
  const scores = old.cases.map((c) => {
    const item = byId.get(c.id);
    if (item === undefined) fail(`case ${c.id} is not in the golden set`);
    return suite.scoreCase(item, {
      id: c.id,
      output: c.output as TOutput | undefined,
      error: c.error,
      latencyMs: c.latencyMs,
    });
  });
  save(buildScorecard(old, scores), out);
}

/**
 * The suite of a name, or a stop with the usage.
 */
function suiteOf(name: string): typeof meetingSuite | typeof reReviewSuite {
  if (name === meetingSuite.name) return meetingSuite;
  if (name === reReviewSuite.name) return reReviewSuite;
  return fail(`unknown suite ${name}\n${USAGE}`);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    suite: { type: "string", default: meeting.SUITE_NAME },
    model: { type: "string" },
    "default-config": { type: "boolean" },
    stub: { type: "boolean" },
    path: { type: "string" },
    concurrency: { type: "string" },
    out: { type: "string" },
    baseline: { type: "string" },
  },
});
const [command, file] = positionals;
if (command === "run") {
  const suite = suiteOf(values.suite);
  if (suite === reReviewSuite) await runSuite(reReviewSuite, values);
  else await runSuite(meetingSuite, values);
} else if (command === "rescore" && file !== undefined) {
  const old = readCard(file);
  const suite = suiteOf(old.suite);
  const out = values.out ?? file;
  if (suite === reReviewSuite) rescore(reReviewSuite, old, out);
  else rescore(meetingSuite, old, out);
} else if (command === "gate" && file !== undefined) {
  const candidate = readCard(file);
  const baselineFile = values.baseline ?? suiteOf(candidate.suite).baselinePath;
  if (!fs.existsSync(baselineFile)) {
    fail(
      `no baseline at ${baselineFile}. The baseline needs one paid model run.`,
    );
  }
  const baseline = readCard(baselineFile);
  if (baseline.model === STUB_MODEL) {
    fail(`${baselineFile} is a stub run, not a model baseline`);
  }
  const result = compareScorecards(baseline, candidate);
  for (const line of result.lines) console.log(line);
  console.log(`VERDICT: ${result.verdict}`);
  process.exit(result.verdict === "PASS" ? 0 : 1);
} else {
  fail(USAGE);
}
