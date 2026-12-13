import { z } from "zod";
import { hasDispatchMarker } from "../../../../shared/marker-key.js";
import {
  THREAD_VERDICTS,
  type ThreadProof,
  type ThreadVerdict,
} from "../../../../shared/pr-re-review.js";
import {
  REVIEW_TEXT_MAX,
  type ReviewFinding,
} from "../../../../shared/pr-review.js";
import { findingsFileSchema } from "../../../services/domain/pr-review-findings.js";
import { THREADS_MAX } from "./review-threads.js";

export const NEW_FINDINGS_MAX = 20;

export const REASON_MAX = 500;

export const REPLY_MAX = 2000;

const SHA_PREFIX_MIN = 7;

const HEX_RE = /^[0-9a-f]+$/;

const PROOF_FILE_MAX = 1000;

export interface ReReviewFile {
  headSha: string;
  status: "running" | "done";
  summary?: string;
  verdicts: ThreadVerdict[];
  findings: ReviewFinding[];
}

export interface ReReviewParseContext {
  threadIds: ReadonlySet<string>;
  ranges: ReadonlyMap<string, ReadonlySet<string>>;
  changedFiles: ReadonlySet<string>;
}

const topLevelSchema = z.object({
  version: z.literal(1),
  headSha: z.string().min(1),
  status: z.enum(["running", "done"]),
  summary: z.string().optional(),
  threads: z.array(z.unknown()).optional(),
  findings: z.array(z.unknown()).optional(),
});

const verdictSchema = z.object({
  threadId: z.string().min(1),
  verdict: z.enum(THREAD_VERDICTS),
  reason: z.string().min(1),
  proof: z.unknown().optional(),
  reply: z.string().optional(),
});

const proofSchema = z.object({
  commit: z.string().optional(),
  file: z.string().min(1).max(PROOF_FILE_MAX).optional(),
  lines: z
    .tuple([z.number().int().positive(), z.number().int().positive()])
    .optional(),
});

const findingSchema = findingsFileSchema.shape.findings.element;

/**
 * The full sha of the range that a proof commit names, or undefined when it names none.
 *
 * @remarks The model often writes a short sha, so a prefix of 7 or more is accepted when it matches
 * exactly one commit of the range. The full sha is stored so the screen and the post never guess.
 */
function rangeCommit(
  commit: string,
  range: ReadonlySet<string> | undefined,
): string | undefined {
  const short = commit.trim().toLowerCase();
  if (!range || short.length < SHA_PREFIX_MIN || !HEX_RE.test(short)) {
    return undefined;
  }
  const hits = [...range].filter((sha) => sha.toLowerCase().startsWith(short));
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * The checked proof of one verdict.
 *
 * @remarks A bad proof never drops the verdict. It only makes the verdict unproven, and the Approve
 * rule counts an unproven verdict as not handled.
 */
function readProof(
  raw: unknown,
  range: ReadonlySet<string> | undefined,
): ThreadProof | undefined {
  const parsed = proofSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  const proof: ThreadProof = {};
  const commit =
    parsed.data.commit === undefined
      ? undefined
      : rangeCommit(parsed.data.commit, range);
  if (commit !== undefined) proof.commit = commit;
  if (parsed.data.file !== undefined && !hasDispatchMarker(parsed.data.file)) {
    proof.file = parsed.data.file;
  }
  if (parsed.data.lines !== undefined) proof.lines = parsed.data.lines;
  return Object.keys(proof).length > 0 ? proof : undefined;
}

/** One checked verdict, or null when a rule drops it. */
function readVerdict(
  raw: unknown,
  ctx: ReReviewParseContext,
): ThreadVerdict | null {
  const parsed = verdictSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { threadId, verdict, reason, reply } = parsed.data;
  if (!ctx.threadIds.has(threadId)) return null;
  if (hasDispatchMarker(reason)) return null;
  const proof = readProof(parsed.data.proof, ctx.ranges.get(threadId));
  const out: ThreadVerdict = {
    threadId,
    verdict,
    reason: reason.slice(0, REASON_MAX),
    proven: proof?.commit !== undefined,
  };
  if (proof) out.proof = proof;
  if (reply !== undefined && reply.trim() !== "" && !hasDispatchMarker(reply)) {
    out.reply = reply.slice(0, REPLY_MAX);
  }
  return out;
}

/** One checked new finding, or null when a rule drops it. */
function readFinding(
  raw: unknown,
  ctx: ReReviewParseContext,
): ReviewFinding | null {
  const parsed = findingSchema.safeParse(raw);
  if (!parsed.success) return null;
  const f = parsed.data;
  if (!ctx.changedFiles.has(f.file)) return null;
  if ([f.id, f.comment, f.reason].some(hasDispatchMarker)) return null;
  return f;
}

/**
 * Parse the output file of a re-review run and keep only what the rules accept.
 *
 * @remarks Each bad verdict or finding is dropped alone, so one bad entry never costs the user the
 * others; only bad JSON or a bad top level fails the parse. A new finding on a file that the new
 * commits did not change is dropped, so a re-review stays off old code.
 */
export function parseReReviewFile(
  raw: string,
  ctx: ReReviewParseContext,
): { ok: true; file: ReReviewFile } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, error: "re-review file is not valid JSON" };
  }
  const top = topLevelSchema.safeParse(json);
  if (!top.success) {
    const issue = top.error.issues[0];
    const where = issue?.path.length ? issue.path.join(".") : "file";
    return { ok: false, error: `${where}: ${issue?.message ?? "invalid"}` };
  }
  const verdicts: ThreadVerdict[] = [];
  const seenThreads = new Set<string>();
  for (const entry of top.data.threads ?? []) {
    if (verdicts.length >= THREADS_MAX) break;
    const v = readVerdict(entry, ctx);
    if (!v || seenThreads.has(v.threadId)) continue;
    seenThreads.add(v.threadId);
    verdicts.push(v);
  }
  const findings: ReviewFinding[] = [];
  const seenFindings = new Set<string>();
  for (const entry of top.data.findings ?? []) {
    if (findings.length >= NEW_FINDINGS_MAX) break;
    const f = readFinding(entry, ctx);
    if (!f || seenFindings.has(f.id)) continue;
    seenFindings.add(f.id);
    findings.push(f);
  }
  const file: ReReviewFile = {
    headSha: top.data.headSha,
    status: top.data.status,
    verdicts,
    findings,
  };
  const summary = top.data.summary;
  if (summary !== undefined && !hasDispatchMarker(summary)) {
    file.summary = summary.slice(0, REVIEW_TEXT_MAX);
  }
  return { ok: true, file };
}
