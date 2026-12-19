import type { ReviewEvent } from "./pr-review-payload.js";
import type { DiffHunk } from "./transcript-events.js";
import type {
  ReReviewThread,
  ThreadVerdict,
  ThreadVerdictKind,
} from "./pr-re-review.js";

export const FINDING_SEVERITIES = ["blocker", "should-fix", "nit"] as const;

export type FindingSeverity = (typeof FINDING_SEVERITIES)[number];

export type FindingState = "open" | "fixed";

export interface ReviewFinding {
  id: string;
  file: string;
  line: number;
  severity: FindingSeverity;
  comment: string;
  reason: string;
  state?: FindingState;
}

export interface FindingsFile {
  version: 1;
  headSha: string;
  status: "running" | "done";
  summary?: string;
  findings: ReviewFinding[];
}

export type ReviewPlaybookCase = "colleague" | "own" | "both";

export type ReviewRunStatus =
  | "starting"
  | "running"
  | "done"
  | "capped"
  | "waiting"
  | "failed"
  | "stopped";

export interface ReviewRun {
  id: string;
  headSha: string;
  previousRunId?: string;
  playbook: string;
  model: string;
  effort: string;
  capUsd: number;
  status: ReviewRunStatus;
  error?: string;
  startedAt: string;
  finishedAt?: string;
  costAtStartUsd: number;
  costUsd: number;
  findingsPath: string;
  findings: ReviewFinding[];
  findingsError?: string;
  dismissed: string[];
  kept?: string[];
  edits: Record<string, string>;
  baseRef?: string | null;
  mergeBase?: string | null;
  warnings?: string[];
  kind?: ReviewRunKind;
  threads?: ReReviewThread[];
  verdicts?: ThreadVerdict[];
  verdictEdits?: Record<string, ThreadVerdictKind>;
  skippedResolved?: number;
}

export type ReviewRunKind = "review" | "re-review";

export interface ReviewPost {
  id: string;
  runId: string;
  headSha: string;
  postedAt: string;
  reviewUrl: string;
  inlineFindingIds: string[];
  bodyFindingIds: string[];
  body: string;
  confirmId?: string;
  event?: ReviewEvent;
  reviewId?: number;
  replyThreadIds?: string[];
}

export interface ReReviewPostResult {
  post: ReviewPost | null;
  failed: string[];
  error?: string;
}

export type ReviewSessionState = "starting" | "live" | "stopped";

export interface PrReviewSession {
  agentLabel?: string;
  id: string;
  owner: string;
  repo: string;
  number: number;
  author: string;
  isMine: boolean;
  repoPath: string;
  worktreePath: string;
  extraWorktrees?: ReviewExtraWorktree[];
  tmuxSession?: string;
  runtime?: "tmux" | "stream";
  claudeSessionId?: string;
  modelChoice?: { model?: string; effort?: string };
  cost?: number;
  contextMax?: number;
  costCountedAt?: string;
  turnCostUsd?: number;
  state: ReviewSessionState;
  latestHeadSha: string;
  stoppedReason?: "user" | "merged" | "closed" | "lost";
  claudeAccountId?: string;
  pendingClaudeAccountId?: string;
  accountPinned?: boolean;
  runs: ReviewRun[];
  posts: ReviewPost[];
}

export type PrReviewStatus =
  | { kind: "not-reviewed" }
  | { kind: "running" }
  | { kind: "findings"; count: number }
  | { kind: "new-commits" }
  | { kind: "posted"; count: number }
  | { kind: "failed" };

export interface StartReviewRequest {
  owner: string;
  repo: string;
  number: number;
  playbook: string;
  model: string;
  effort: string;
  capUsd: number;
  clonePath?: string;
  extraRepos?: ReviewExtraRepo[];
  mode?: ReviewRunKind;
  accountId?: string;
}

export interface ReviewExtraRepo {
  path: string;
  base: string;
}

export interface ReviewExtraWorktree {
  repoPath: string;
  worktreePath: string;
  base: string;
  baseRef: string | null;
}

export interface ReviewClone {
  path: string;
  boardKey: string;
}

export interface ReviewClones {
  clones: ReviewClone[];
  selected: string | null;
}

export interface PostPreviewItem {
  findingId: string;
  file: string;
  line: number;
  comment: string;
  inDiff: boolean;
}

export interface PostPreview {
  headSha: string;
  headMatches: boolean;
  prOpen: boolean;
  inline: PostPreviewItem[];
  body: PostPreviewItem[];
}

export interface PostReviewRequest {
  runId: string;
  findingIds: string[];
  event?: ReviewEvent;
  summary?: string;
  confirmId?: string;
}

export type FindingDecision = "keep" | "dismiss" | "none";

export interface DecideFindingsRequest {
  findingIds: string[];
  decision: FindingDecision;
}

export type FindingCode =
  | {
      kind: "hunk";
      path: string;
      line: number;
      hunk: DiffHunk;
      truncated: boolean;
    }
  | { kind: "outside-diff" }
  | { kind: "unknown" };

export interface FindingCodes {
  headSha: string;
  headMatches: boolean;
  codes: Record<string, FindingCode>;
}

export const REVIEW_TEXT_MAX = 4000;

export const REVIEW_CAP_MAX_USD = 1000;

export const CONFIRM_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

/**
 * The lower case `<owner>-<repo>-<number>` part of a review's tmux and worktree names.
 *
 * @remarks `toFixed(0)` writes the digits of the number as new text, so the request value is not
 * carried into a name that becomes a path.
 */
function prReviewSlug(owner: string, repo: string, number: number): string {
  const slug = `${owner}-${repo}`.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return `${slug}-${number.toFixed(0)}`;
}

/** True for the tmux session name of a pull request review, which no card owns. */
export function isPrReviewTmuxName(name: string): boolean {
  return name.startsWith("dsp-pr-");
}

/** The folder name of a pull request review worktree. */
export function prReviewWorktreeName(
  owner: string,
  repo: string,
  number: number,
): string {
  return `pr-${prReviewSlug(owner, repo, number)}`;
}

/** The store id of a pull request review session. */
export function prReviewSessionId(
  owner: string,
  repo: string,
  number: number,
): string {
  return `${owner}__${repo}__${number}`;
}

/** An owner or repo name: 1 to 100 name characters that start with a letter or digit, so never `.` or `..`. */
export const REPO_PART_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const REPO_PART = REPO_PART_PATTERN.source.slice(1, -1);

/** A review session id `<owner>__<repo>__<number>` built from {@link REPO_PART_PATTERN}. */
export const SESSION_ID_PATTERN = new RegExp(
  `^${REPO_PART}__${REPO_PART}__[1-9][0-9]{0,9}$`,
);

/** A run or post id in the format `newId` of the review service makes. */
export const REVIEW_ID_PATTERN = /^[0-9a-z]{1,12}-[0-9a-f]{6}$/;

/** True for an owner or repo name a review accepts. */
export function isRepoPart(s: string): boolean {
  return REPO_PART_PATTERN.test(s);
}

/** True for a review session id. */
export function isSessionId(s: string): boolean {
  return SESSION_ID_PATTERN.test(s);
}

/** True for a run id Dispatch made. */
export function isRunId(s: string): boolean {
  return REVIEW_ID_PATTERN.test(s);
}

/** True for a post id Dispatch made. */
export function isPostId(s: string): boolean {
  return REVIEW_ID_PATTERN.test(s);
}

/** True for a pull request number a review accepts. */
export function isPrNumber(n: number): boolean {
  return Number.isSafeInteger(n) && n > 0 && n <= 9_999_999_999;
}

/** A branch name from GitHub that is safe as a git argv value: no leading dash, no `..`, ref characters only. */
export const BASE_BRANCH_PATTERN = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,255}$/;

/** True for a pull request base branch name that a review fetches. */
export function isBaseBranch(s: string): boolean {
  return (
    BASE_BRANCH_PATTERN.test(s) && !s.endsWith("/") && !s.endsWith(".lock")
  );
}
