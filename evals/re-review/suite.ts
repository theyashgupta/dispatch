import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import {
  buildReReviewPrompt,
  parseReReviewFile,
  type ReReviewParseContext,
} from "../../src/server/modules/pull-requests/index.js";
import { THREAD_VERDICTS } from "../../src/shared/pr-re-review.js";
import type { CaseRun } from "../framework/runner.js";
import type { CaseScore } from "../framework/scorecard.js";

export const SUITE_NAME = "re-review";
export const GOLDEN_DIR = path.join(import.meta.dirname, "golden");
export const BASELINE_PATH = path.join(
  import.meta.dirname,
  "baseline.scorecard.json",
);

const sha = z.string().regex(/^[0-9a-f]{40}$/);

const threadSchema = z.strictObject({
  id: z.string().min(1),
  origin: z.enum(["dispatch", "user", "bot", "other"]),
  author: z.string().min(1),
  path: z.string().min(1),
  line: z.number().int().positive().nullable(),
  outdated: z.boolean(),
  diffBase: sha,
  warning: z.string().min(1).optional(),
  comments: z.string().min(1),
  previousVerdict: z.enum(THREAD_VERDICTS).optional(),
});

const caseObjectSchema = z.strictObject({
  id: z.string().regex(/^[a-z-]+\/[a-z0-9-]+$/),
  path: z.string(),
  source: z.literal("hand-written"),
  context: z.strictObject({
    repo: z.string().min(1),
    number: z.number().int().positive(),
    headSha: sha,
    newBase: sha,
    threads: z.array(threadSchema).min(1),
    diffs: z.record(z.string(), z.string()),
    newDiff: z.string(),
    changedFiles: z.array(z.string().min(1)),
    ranges: z.record(z.string(), z.array(sha)),
  }),
  expected: z.strictObject({
    verdicts: z.record(z.string(), z.enum(THREAD_VERDICTS)),
    proven: z.record(z.string(), z.boolean()).optional(),
    newFindingFiles: z.array(z.string().min(1)).optional(),
  }),
});

/**
 * Validate that each map key names a thread of the case and each expected finding file is changed.
 *
 * @remarks A typo in a key would score a case wrong with no warning, so the loader rejects it.
 */
function checkCaseKeys(
  item: z.infer<typeof caseObjectSchema>,
  ctx: z.RefinementCtx,
): void {
  const ids = new Set(item.context.threads.map((t) => t.id));
  if (ids.size !== item.context.threads.length) {
    ctx.addIssue({ code: "custom", message: "duplicate thread id" });
  }
  const keys = [
    ...Object.keys(item.context.diffs),
    ...Object.keys(item.context.ranges),
    ...Object.keys(item.expected.verdicts),
    ...Object.keys(item.expected.proven ?? {}),
  ];
  for (const key of keys.filter((k) => !ids.has(k))) {
    ctx.addIssue({ code: "custom", message: `${key} is not a thread` });
  }
  for (const file of item.expected.newFindingFiles ?? []) {
    if (!item.context.changedFiles.includes(file)) {
      ctx.addIssue({ code: "custom", message: `${file} is not changed` });
    }
  }
}

export const reReviewCaseSchema = caseObjectSchema.superRefine(checkCaseKeys);

export type ReReviewCase = z.infer<typeof reReviewCaseSchema>;

/** The inline prompt of one case, as the one tool-less model call gets it on stdin. */
export function reReviewPrompt(item: ReReviewCase): string {
  const c = item.context;
  return buildReReviewPrompt(
    {
      repo: c.repo,
      number: c.number,
      headSha: c.headSha,
      newBase: c.newBase,
      contextPath: "",
      outputPath: "",
      threadCount: c.threads.length,
      changedFiles: c.changedFiles,
      threads: c.threads,
      diffs: c.diffs,
      newDiff: c.newDiff,
    },
    { inline: true },
  );
}

/** The parser context of a case: its thread ids, the commit range of each thread and the changed files. */
function parseContext(item: ReReviewCase): ReReviewParseContext {
  const c = item.context;
  return {
    threadIds: new Set(c.threads.map((t) => t.id)),
    ranges: new Map(
      c.threads.map((t) => [t.id, new Set(c.ranges[t.id] ?? [])]),
    ),
    changedFiles: new Set(c.changedFiles),
  };
}

/** The entries of one array field of the raw output, or an empty list. */
function rawEntries(json: unknown, key: "threads" | "findings"): unknown[] {
  if (typeof json !== "object" || json === null) return [];
  const value = (json as Record<string, unknown>)[key];
  return Array.isArray(value) ? value : [];
}

/** The string field of a raw entry, or undefined. */
function field(entry: unknown, key: string): string | undefined {
  if (typeof entry !== "object" || entry === null) return undefined;
  const value = (entry as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}

/**
 * True when each raw proof commit resolves in the range of its thread and each expected `proven` holds.
 *
 * @remarks Each entry goes alone through the real parser, so the commit rule is the product rule and
 * a duplicate entry cannot hide a bad sha. An entry that the parser drops for another reason is not
 * a proof fault.
 */
function proofInRange(
  item: ReReviewCase,
  raw: unknown,
  ctx: ReReviewParseContext,
  proven: ReadonlyMap<string, boolean>,
): boolean {
  const rawOk = rawEntries(raw, "threads").every((entry) => {
    const proof: unknown =
      typeof entry === "object" && entry !== null
        ? (entry as Record<string, unknown>).proof
        : undefined;
    if (field(proof, "commit") === undefined) return true;
    const single = parseReReviewFile(
      JSON.stringify({
        version: 1,
        headSha: item.context.headSha,
        status: "done",
        threads: [entry],
      }),
      ctx,
    );
    const v = single.ok ? single.file.verdicts[0] : undefined;
    return v === undefined || v.proven;
  });
  return (
    rawOk &&
    Object.entries(item.expected.proven ?? {}).every(
      ([id, want]) => proven.get(id) === want,
    )
  );
}

/**
 * Score one case with exact checks only: parse, verdict, proofInRange, noUnknownThread and newOnChangedFiles.
 *
 * @remarks The parser drops unknown threads, bad proof commits and findings on unchanged files, so
 * those checks read the raw JSON. The output is the raw model text, which keeps a rescore exact.
 */
export function scoreCase(item: ReReviewCase, run: CaseRun<string>): CaseScore {
  const base = { id: item.id, path: item.path, latencyMs: run.latencyMs };
  const failed = {
    parse: false,
    verdict: false,
    proofInRange: false,
    noUnknownThread: false,
    newOnChangedFiles: false,
  };
  if (run.error !== undefined || run.output === undefined) {
    return {
      ...base,
      pass: false,
      checks: failed,
      error: run.error ?? "no output",
    };
  }
  const ctx = parseContext(item);
  const parsed = parseReReviewFile(run.output, ctx);
  if (!parsed.ok) {
    return {
      ...base,
      pass: false,
      checks: failed,
      output: run.output,
      error: parsed.error,
    };
  }
  const raw: unknown = JSON.parse(run.output);
  const verdicts = new Map(parsed.file.verdicts.map((v) => [v.threadId, v]));
  const proven = new Map(
    parsed.file.verdicts.map((v) => [v.threadId, v.proven]),
  );
  const findingFiles = rawEntries(raw, "findings").map((f) => field(f, "file"));
  const keptFiles = new Set(parsed.file.findings.map((f) => f.file));
  const checks = {
    parse: true,
    verdict: Object.entries(item.expected.verdicts).every(
      ([id, want]) => verdicts.get(id)?.verdict === want,
    ),
    proofInRange: proofInRange(item, raw, ctx, proven),
    noUnknownThread: rawEntries(raw, "threads").every((entry) => {
      const id = field(entry, "threadId");
      return id !== undefined && ctx.threadIds.has(id);
    }),
    newOnChangedFiles:
      findingFiles.every((f) => f !== undefined && ctx.changedFiles.has(f)) &&
      (item.expected.newFindingFiles ?? []).every((f) => keptFiles.has(f)),
  };
  return {
    ...base,
    pass: Object.values(checks).every(Boolean),
    checks,
    output: run.output,
  };
}

/**
 * Answer the expected verdicts of a case as the output JSON, as a deterministic stand-in for the model.
 *
 * @remarks It proves the plumbing of a run and a rescore with no model call. It is never a model
 * baseline, because it reads the answers from the case.
 */
export function stubAnswer(item: ReReviewCase): Promise<string> {
  const c = item.context;
  const threads = c.threads
    .filter((t) => item.expected.verdicts[t.id] !== undefined)
    .map((t) => {
      const commit = c.ranges[t.id]?.[0];
      const wantProof = item.expected.proven?.[t.id] !== false;
      const line = t.line ?? 1;
      return {
        threadId: t.id,
        verdict: item.expected.verdicts[t.id],
        reason: "Stub answer from the golden case.",
        ...(wantProof && commit !== undefined
          ? { proof: { commit, file: t.path, lines: [line, line] } }
          : {}),
      };
    });
  const findings = (item.expected.newFindingFiles ?? []).map((file, i) => ({
    id: `stub-${i + 1}`,
    file,
    line: 1,
    severity: "should-fix",
    comment: "Stub finding from the golden case.",
    reason: "Stub reason.",
    state: "open",
  }));
  return Promise.resolve(
    JSON.stringify({
      version: 1,
      headSha: c.headSha,
      status: "done",
      summary: "Stub run.",
      threads,
      findings,
    }),
  );
}

/**
 * Short hash of the inline prompt template, built from one fixed placeholder context.
 */
export function promptHash(): string {
  const prompt = buildReReviewPrompt(
    {
      repo: "<repo>",
      number: 1,
      headSha: "<head>",
      newBase: "<base>",
      contextPath: "",
      outputPath: "",
      threadCount: 1,
      changedFiles: ["<file>"],
      threads: [
        {
          id: "<thread>",
          origin: "user",
          author: "<author>",
          path: "<file>",
          line: 1,
          outdated: false,
          diffBase: "<base>",
          comments: "<comments>",
        },
      ],
      diffs: { "<thread>": "<diff>" },
      newDiff: "<new diff>",
    },
    { inline: true },
  );
  return createHash("sha256").update(prompt).digest("hex").slice(0, 12);
}
