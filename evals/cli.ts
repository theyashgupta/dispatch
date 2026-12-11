import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadGoldenSet } from "./framework/golden-set.js";
import { runCases, type CaseRun } from "./framework/runner.js";
import { buildScorecard, type Scorecard } from "./framework/scorecard.js";
import { compareScorecards } from "./framework/swap-gate.js";
import {
  BASELINE_PATH,
  GOLDEN_DIR,
  SUITE_NAME,
  meetingCaseSchema,
  promptHash,
  scoreCase,
  type DraftOutput,
  type MeetingCase,
} from "./meeting-actions/suite.js";

const RUNS_DIR = path.join(import.meta.dirname, ".runs");
const MODEL_ID_RE = /^claude-[a-z0-9-]+$/;
const PARENT_SESSION_VARS = [
  "CLAUDE_PROJECT_DIR",
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_PID",
  "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS",
  "CLAUDE_CODE_SESSION_ATTENDED",
];
const USAGE = `usage:
  tsx evals/cli.ts run --model <claude-model-id> [--path a,b] [--concurrency n] [--out file]
  tsx evals/cli.ts rescore <scorecard.json> [--out file]
  tsx evals/cli.ts gate <candidate.json> [--baseline file]`;

/**
 * Stop the CLI with a message and an exit code.
 */
function fail(message: string, code = 2): never {
  console.error(message);
  process.exit(code);
}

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
 * Run the golden set through the real `generateMeetingDrafts` with the model pinned.
 *
 * @remarks The managed account env is empty outside the server, so the run refuses to start
 * without `CLAUDE_CONFIG_DIR`. Without it the call would load the personal config and hooks. The
 * first case runs alone, so an auth or config error costs one call.
 */
async function runModel(values: Record<string, unknown>): Promise<void> {
  const model = String(values.model ?? "");
  if (!MODEL_ID_RE.test(model)) fail("--model must be a full claude model id");
  const configDir = process.env.CLAUDE_CONFIG_DIR ?? "";
  if (configDir === "" || !fs.existsSync(configDir)) {
    fail("set CLAUDE_CONFIG_DIR to an existing config folder for the run");
  }
  for (const name of PARENT_SESSION_VARS) delete process.env[name];
  process.env.ANTHROPIC_MODEL = model;
  const { generateMeetingDrafts } =
    await import("../src/server/services/orchestration/meeting-draft.js");
  const golden = loadGoldenSet(GOLDEN_DIR, meetingCaseSchema);
  const paths =
    typeof values.path === "string" ? values.path.split(",") : undefined;
  const cases = golden.cases.filter((c) => paths?.includes(c.path) ?? true);
  if (cases.length === 0) fail("no case matches --path");
  const execute = (c: MeetingCase): Promise<DraftOutput[]> =>
    generateMeetingDrafts({ meeting: c.meeting, notes: c.notes, me: c.me });
  const first = await runCases(cases.slice(0, 1), execute, 1);
  if (first[0].error !== undefined) {
    fail(`first case failed, run stopped: ${first[0].error}`, 1);
  }
  const rest = await runCases(
    cases.slice(1),
    execute,
    Number(values.concurrency ?? 2),
  );
  const runs: CaseRun<DraftOutput[]>[] = [...first, ...rest];
  const date = new Date().toISOString();
  const card = buildScorecard(
    {
      suite: SUITE_NAME,
      goldenVersion: golden.version,
      model,
      promptHash: promptHash(),
      date,
      runId: `${date.replace(/[:.]/g, "-")}-${Math.random().toString(36).slice(2, 7)}`,
      goldenCaseCount: golden.cases.length,
    },
    cases.map((c, i) => scoreCase(c, runs[i])),
  );
  save(card, values.out as string | undefined);
}

/**
 * Score the stored outputs of a run again with the current checks. Makes no model call.
 */
function rescore(file: string, out: string | undefined): void {
  const old = readCard(file);
  const golden = loadGoldenSet(GOLDEN_DIR, meetingCaseSchema);
  if (old.goldenVersion !== golden.version) {
    fail(`run is golden ${old.goldenVersion}, the set is ${golden.version}`);
  }
  const byId = new Map(golden.cases.map((c) => [c.id, c]));
  const scores = old.cases.map((c) => {
    const item = byId.get(c.id);
    if (item === undefined) fail(`case ${c.id} is not in the golden set`);
    return scoreCase(item, {
      id: c.id,
      output: c.output as DraftOutput[] | undefined,
      error: c.error,
      latencyMs: c.latencyMs,
    });
  });
  save(buildScorecard(old, scores), out ?? file);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    model: { type: "string" },
    path: { type: "string" },
    concurrency: { type: "string" },
    out: { type: "string" },
    baseline: { type: "string" },
  },
});
const [command, file] = positionals;
if (command === "run") {
  await runModel(values);
} else if (command === "rescore" && file !== undefined) {
  rescore(file, values.out);
} else if (command === "gate" && file !== undefined) {
  const result = compareScorecards(
    readCard(values.baseline ?? BASELINE_PATH),
    readCard(file),
  );
  for (const line of result.lines) console.log(line);
  console.log(`VERDICT: ${result.verdict}`);
  process.exit(result.verdict === "PASS" ? 0 : 1);
} else {
  fail(USAGE);
}
