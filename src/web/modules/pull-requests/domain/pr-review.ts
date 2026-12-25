import type { QueueRow } from "../../../../shared/chat-queue.js";
import { openReviewThreadCount } from "../../../../shared/pr-re-review.js";
import { newProblemCount } from "./pr-re-review.js";
import { sessionAgentLabel } from "../../../../shared/server-version.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import {
  lastFullRun,
  FINDING_SEVERITIES,
  REVIEW_CAP_MAX_USD,
  REVIEW_TEXT_MAX,
  type FindingSeverity,
  type PrReviewSession,
  type PrReviewStatus,
  type ReviewFinding,
  type ReviewExtraRepo,
  type ReviewPost,
  type ReviewRun,
  type ReviewRunKind,
  type StartReviewRequest,
} from "../../../../shared/pr-review.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { ORCHESTRATOR_MODELS } from "../../../../shared/orchestrator-models.js";
import type { Card, PrDetail } from "../../../../shared/types.js";
import type { PrTone } from "./pr-detail-state.js";

export type ReviewScreen = "main" | "running" | "findings" | "re-review";

export interface ReviewStage {
  kind:
    | "running"
    | "capped"
    | "waiting"
    | "failed"
    | "stopped"
    | "head-moved"
    | "no-findings"
    | "posted"
    | "re-review"
    | "reviewed";
  title: string;
}

export const REVIEW_MODELS = ORCHESTRATOR_MODELS.filter(
  (m) =>
    m.id === "claude-opus-5-5" ||
    m.id === "claude-sonnet-5-5" ||
    m.id === "claude-fable-5-2",
);

export const REVIEW_EFFORTS = [
  { id: "high", label: "High" },
  { id: "medium", label: "Medium" },
  { id: "low", label: "Low" },
  { id: "xhigh", label: "Extra high" },
  { id: "max", label: "Max" },
] as const;

export const DEFAULT_CAP_TEXT = "$3.00";

export const REVIEW_GUIDE_URL =
  "https://github.com/theyashgupta/dispatch/blob/main/docs/review-playbook-guide.md";

export const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  blocker: "Blocker",
  "should-fix": "Should fix",
  nit: "Nit",
};

export function lastRun(
  session: Pick<PrReviewSession, "runs"> | null | undefined,
): ReviewRun | undefined {
  return session?.runs[session.runs.length - 1];
}

export function showsChatCapNote(
  run: Pick<ReviewRun, "status" | "capUsd">,
  costUsd: number,
  cappedAt: number | null,
  rows: readonly Pick<QueueRow, "state">[] = [],
): boolean {
  return (
    cappedAt === run.capUsd ||
    ((run.status === "capped" || costUsd >= run.capUsd) &&
      rows.some(({ state }) => state === "held" || state === "failed"))
  );
}

export function isRunActive(run: ReviewRun | undefined): boolean {
  return run?.status === "starting" || run?.status === "running";
}

/** A start replaces the session, so a dialog left open while another tab started a run would stop that run with no warning. */
export function startRefusal(run: ReviewRun | undefined): string | null {
  return isRunActive(run)
    ? "A review is running now. Stop it before you start a new one."
    : null;
}

/** A chat message turns a waiting run back to running on the server, and only a poll shows it. */
export function pollsRun(run: ReviewRun | undefined): boolean {
  return isRunActive(run) || run?.status === "waiting";
}

export function anyRunActive(
  sessions: readonly PrReviewSession[] | null | undefined,
): boolean {
  return sessions?.some((s) => pollsRun(lastRun(s))) ?? false;
}

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function isMine(author: string, login: string | null): boolean {
  return (
    login !== null &&
    author !== "" &&
    author.toLowerCase() === login.toLowerCase()
  );
}

export function postedIds(
  run: ReviewRun,
  posts: readonly ReviewPost[],
): Set<string> {
  return new Set(
    posts
      .filter((post) => post.runId === run.id)
      .flatMap((post) => [...post.inlineFindingIds, ...post.bodyFindingIds]),
  );
}

/**
 * Compute the review status chip of a pull request row from its review session.
 *
 * @remarks The checks run in this order: no run, active run, failed run, a head that moved since the run, a post for the run, then the open findings that are not dismissed.
 */
export function prReviewStatus(
  session: PrReviewSession | undefined,
): PrReviewStatus {
  const run = lastRun(session);
  if (!session || !run) return { kind: "not-reviewed" };
  if (isRunActive(run)) return { kind: "running" };
  if (run.status === "failed") return { kind: "failed" };
  if (session.latestHeadSha !== run.headSha) return { kind: "new-commits" };
  if (
    run.kind === "re-review" &&
    !session.posts.some((p) => p.runId === run.id && p.reviewUrl)
  )
    return {
      kind: "findings",
      count:
        openReviewThreadCount({
          threads: run.threads ?? [],
          verdicts: run.verdicts ?? [],
          edits: run.verdictEdits ?? {},
        }) + newProblemCount(run),
    };
  const post = session.posts
    .filter(
      (p) => p.runId === run.id && (run.kind !== "re-review" || p.reviewUrl),
    )
    .at(-1);
  if (post) {
    return {
      kind: "posted",
      count:
        post.inlineFindingIds.length +
        post.bodyFindingIds.length +
        (post.replyThreadIds?.length ?? 0),
    };
  }
  const dismissed = new Set(run.dismissed);
  return {
    kind: "findings",
    count: run.findings.filter(
      (f) => f.state !== "fixed" && !dismissed.has(f.id),
    ).length,
  };
}

export function reviewStatusChip(status: PrReviewStatus): {
  label: string;
  tone: PrTone;
} {
  switch (status.kind) {
    case "not-reviewed":
      return { label: "Not reviewed", tone: "neutral" };
    case "running":
      return { label: "Running", tone: "accent" };
    case "failed":
      return { label: "Failed", tone: "danger" };
    case "new-commits":
      return { label: "New commits", tone: "warning" };
    case "posted":
      return { label: `Posted ${status.count}`, tone: "neutral" };
    case "findings":
      return {
        label: `${status.count} ${status.count === 1 ? "finding" : "findings"}`,
        tone: "accent",
      };
  }
}

/** A waiting run with an error is one where Claude crashed, so it does not read as waiting for the person. */
export function runningTitle(
  run: ReviewRun,
  agentLabel = DEFAULT_AGENT_LABEL,
): string {
  if (run.status === "capped")
    return `Stopped at the ${formatUsd(run.capUsd)} spend cap`;
  if (run.status === "waiting" && run.error)
    return `${agentLabel} stopped at ${shortSha(run.headSha)}`;
  if (run.status === "waiting")
    return `Waiting for you at ${shortSha(run.headSha)}`;
  if (run.kind === "re-review")
    return `Checking threads at ${shortSha(run.headSha)}`;
  return `Reviewing at ${shortSha(run.headSha)}`;
}

/** The stage follows `prReviewStatus` so the bar matches the row chip, except that a capped run reads as capped first, since the chip has no capped kind. */
export function reviewStage(
  session: PrReviewSession,
  run: ReviewRun,
): ReviewStage {
  const agentLabel = sessionAgentLabel(session.agentLabel, DEFAULT_AGENT_LABEL);
  if (run.status === "capped" || run.status === "waiting")
    return { kind: run.status, title: runningTitle(run, agentLabel) };
  const sha = shortSha(run.headSha);
  const status = prReviewStatus(session);
  switch (status.kind) {
    case "running":
      return { kind: "running", title: runningTitle(run, agentLabel) };
    case "failed":
      return { kind: "failed", title: `Review failed at ${sha}` };
    case "new-commits":
      return {
        kind: "head-moved",
        title: `Head moved to ${shortSha(session.latestHeadSha)} since the review`,
      };
    case "posted": {
      const comments = `${status.count} ${status.count === 1 ? "comment" : "comments"}`;
      if (!runApproved(session, run.id))
        return { kind: "posted", title: `Posted ${comments} to GitHub` };
      return {
        kind: "posted",
        title:
          status.count === 0
            ? "Approved"
            : `Approved and posted ${comments} to GitHub`,
      };
    }
    case "findings":
    case "not-reviewed":
      if (run.status === "stopped")
        return { kind: "stopped", title: `Review stopped at ${sha}` };
      if (run.kind === "re-review" && run.status === "done")
        return { kind: "re-review", title: `Checked threads at ${sha}` };
      return run.findings.length === 0
        ? { kind: "no-findings", title: `No findings at ${sha}` }
        : { kind: "reviewed", title: `Reviewed at ${sha}` };
  }
}

/** A capped or waiting run stays on the running screen, so the user can raise the cap or answer there. */
export function reviewScreen(
  session: PrReviewSession | null | undefined,
): ReviewScreen {
  const run = lastRun(session);
  if (!run) return "main";
  if (isRunActive(run) || run.status === "capped" || run.status === "waiting")
    return "running";
  return run.kind === "re-review" && run.status === "done"
    ? "re-review"
    : "findings";
}

/** Copy the findings sorted blockers first, then should fix, then nits. */
export function sortBySeverity(
  findings: readonly ReviewFinding[],
): ReviewFinding[] {
  return [...findings].sort(
    (a, b) =>
      FINDING_SEVERITIES.indexOf(a.severity) -
      FINDING_SEVERITIES.indexOf(b.severity),
  );
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

/** The cost gets more decimals while its two decimal text equals the cap text, so $0.012 on a $0.01 cap does not read as $0.01 above $0.01. */
export function overCapNotice(run: ReviewRun): string | null {
  if (pollsRun(run) || run.costUsd <= run.capUsd) return null;
  let digits = 2;
  while (
    digits < 10 &&
    run.costUsd.toFixed(digits) === run.capUsd.toFixed(digits)
  )
    digits++;
  return `This run cost $${run.costUsd.toFixed(digits)}, above its cap of ${formatUsd(run.capUsd)}.`;
}

export function modelLabel(id: string): string {
  return ORCHESTRATOR_MODELS.find((m) => m.id === id)?.label ?? id;
}

function runElapsed(run: ReviewRun, now: number): string {
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  return formatElapsed(end - Date.parse(run.startedAt));
}

/** `run.costUsd` counts finished turns only, so the provisional cost of the turn in progress is added to the run cost and also shown on its own. */
export function runningCostLine(
  run: ReviewRun,
  now: number,
  turnCostUsd = 0,
): string {
  const cost =
    turnCostUsd > 0
      ? `${formatUsd(run.costUsd + turnCostUsd)} of ${formatUsd(run.capUsd)} (this turn ${formatUsd(turnCostUsd)})`
      : `${formatUsd(run.costUsd)} of ${formatUsd(run.capUsd)}`;
  return `${runElapsed(run, now)} · ${cost} · ${modelLabel(run.model)}, ${run.effort}${run.playbook ? ` · ${run.playbook}` : ""}`;
}

export function doneCostLine(run: ReviewRun, now: number): string {
  return `Took ${runElapsed(run, now)} · ${formatUsd(run.costUsd)} · ${modelLabel(run.model)}, ${run.effort}${run.playbook ? ` · ${run.playbook}` : ""}`;
}

/** A leading dollar sign and surrounding spaces are accepted, since the field shows "$3.00". */
export function parseCapUsd(text: string): number | null {
  const trimmed = text.trim().replace(/^\$/, "").trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value > 0 && value <= REVIEW_CAP_MAX_USD ? value : null;
}

export const CAP_RANGE_TEXT = `The spend cap must be more than $0 and at most $${String(REVIEW_CAP_MAX_USD)}.`;

/** The run cost is checked before the current cap, because a capped run can cost more than its cap and the server refuses any cap at or below the cost. */
export function capRefusal(
  text: string,
  run: Pick<ReviewRun, "capUsd" | "costUsd">,
): string | null {
  const value = parseCapUsd(text);
  if (value === null) return CAP_RANGE_TEXT;
  if (value <= run.costUsd)
    return `Set a cap above the run cost of ${formatUsd(run.costUsd)}.`;
  if (value <= run.capUsd)
    return `The new cap must be more than the current cap of ${formatUsd(run.capUsd)}.`;
  return null;
}

/**
 * The reason the server would refuse a finding comment.
 *
 * @remarks It mirrors the server check, so a zero-width-only comment also reads as empty.
 */
export function commentProblem(draft: string): string | null {
  const text = draft.trim();
  if (/^[\s\p{Cf}]*$/u.test(text)) return "The comment is empty.";
  return text.length > REVIEW_TEXT_MAX
    ? `A comment can have at most ${String(REVIEW_TEXT_MAX)} characters.`
    : null;
}

export function sessionStatusText(
  session: PrReviewSession,
  agentLabel = sessionAgentLabel(session.agentLabel, DEFAULT_AGENT_LABEL),
): string {
  if (session.state === "stopped") return "Stopped";
  if (session.state === "starting") return "Starting";
  const run = lastRun(session);
  if (isRunActive(run)) return "Working";
  if (run?.status === "capped") return "Stopped at the spend cap";
  if (run?.status === "waiting" && run.error) return `${agentLabel} stopped`;
  if (run?.status === "failed") return "Stopped";
  return "Idle, waits for you";
}

export function sessionStatusTone(session: PrReviewSession): PrTone {
  if (session.state === "stopped") return "neutral";
  if (session.state === "starting") return "accent";
  const run = lastRun(session);
  if (isRunActive(run)) return "accent";
  if (run?.status === "failed") return "neutral";
  return "warning";
}

export function showReReviewStart(
  detail: Pick<PrDetail, "reviewCommentCount"> | null,
  session: Pick<PrReviewSession, "posts"> | null | undefined,
): boolean {
  return detail?.reviewCommentCount !== 0 || (session?.posts.length ?? 0) > 0;
}

export function startHelperText(input: {
  mine: boolean;
  playbookSlug: string | undefined;
  headSha: string | null;
  closed?: boolean;
}): string {
  if (input.closed) return "The pull request is no longer open on GitHub.";
  const who = input.mine
    ? "For your own pull request."
    : "For a colleague's pull request.";
  const file = input.playbookSlug
    ? ` File: ~/.dispatch/playbooks/${input.playbookSlug}.md.`
    : "";
  const head = input.headSha ? ` of head ${shortSha(input.headSha)}` : "";
  return `${who}${file} Start opens a Claude Code chat in its own worktree${head}. The review stops at the end of the model message that passes the spend cap. No card and no board.`;
}

/**
 * The card fields the shared chat helpers read, for the chat of a review session.
 *
 * @remarks The chat helpers take a card, so a review passes this projection instead of a review copy of each helper. A failed last run reads as stopped between turns, since the session stays live after the failure.
 */
export function reviewChatCard(
  session: Pick<
    PrReviewSession,
    | "id"
    | "state"
    | "runs"
    | "runtime"
    | "tmuxSession"
    | "claudeAccountId"
    | "pendingClaudeAccountId"
    | "accountPinned"
  >,
  turn: "idle" | "running" | undefined,
): Pick<
  Card,
  | "id"
  | "state"
  | "tmuxSession"
  | "sessionRuntime"
  | "activeSessionId"
  | "sessionLost"
  | "stateReason"
  | "paused"
  | "claudeAccountId"
  | "pendingClaudeAccountId"
  | "accountPinned"
> {
  const terminal =
    session.runtime === "tmux" ||
    (session.runtime == null && session.tmuxSession != null);
  return {
    id: session.id,
    activeSessionId: `review:${session.id}`,
    sessionRuntime: terminal ? undefined : "stream",
    ...(terminal && { tmuxSession: session.tmuxSession }),
    sessionLost: session.state === "stopped",
    state:
      turn === "running"
        ? "working"
        : lastRun(session)?.status === "failed"
          ? "stopped"
          : "idle",
    ...(session.claudeAccountId !== undefined && {
      claudeAccountId: session.claudeAccountId,
    }),
    ...(session.pendingClaudeAccountId !== undefined && {
      pendingClaudeAccountId: session.pendingClaudeAccountId,
    }),
    ...(session.accountPinned === true && { accountPinned: true }),
  };
}

/** A stopped review has no stream session, so a pick could only be refused. */
export function showsReviewAccount(
  session: Pick<PrReviewSession, "state">,
): boolean {
  return session.state !== "stopped";
}

/**
 * The account the review start dialog preselects as the review's own, or undefined for none.
 *
 * @remarks It mirrors the server start: a queued pick that never ran wins over the stored pick. An unpinned review has no account of its own, so the dialog falls back to the active account.
 */
export function reviewStartAccount(
  session:
    | Pick<
        PrReviewSession,
        "claudeAccountId" | "pendingClaudeAccountId" | "accountPinned"
      >
    | null
    | undefined,
): string | undefined {
  return (
    session?.pendingClaudeAccountId ??
    (session?.accountPinned === true ? session.claudeAccountId : undefined)
  );
}

export function reviewPicksChanged(
  session: PrReviewSession,
  picked: Pick<StartReviewRequest, "clonePath" | "extraRepos" | "accountId">,
): boolean {
  if (picked.clonePath !== session.repoPath) return true;
  const extras = session.extraWorktrees ?? [];
  const repos = picked.extraRepos ?? [];
  if (repos.length !== extras.length) return true;
  const bases = new Map(extras.map((extra) => [extra.repoPath, extra.base]));
  for (const repo of repos) {
    if (bases.get(repo.path) !== repo.base) return true;
    bases.delete(repo.path);
  }
  return false;
}

export function playbookRefusal(
  mode: ReviewRunKind,
  playbook: string,
  playbooks: readonly { name: string }[] | null,
  failed: boolean,
): "playbook-needed" | null {
  if (mode === "re-review" || playbooks === null || failed) return null;
  return playbook.trim() && playbooks.some((p) => p.name === playbook)
    ? null
    : "playbook-needed";
}

/** The GitHub link of the last post of a run, or null when it has none or the url is not a web url. */
export function postedReviewUrl(
  session: PrReviewSession,
  runId: string,
): string | null {
  const url = session.posts.filter((p) => p.runId === runId).at(-1)?.reviewUrl;
  return isWebUrl(url) ? url : null;
}

export function runApproved(session: PrReviewSession, runId: string): boolean {
  return session.posts.some((p) => p.runId === runId && p.event === "APPROVE");
}

/**
 * The reason GitHub would refuse an approval now.
 *
 * @remarks The checks follow the server order, so the screen names the refusal the post would get. A pull request that is not open wins over an unfinished run, since no new run can start.
 */
export function approveBlock(input: {
  mine: boolean;
  approved: boolean;
  finished: boolean;
  prOpen: boolean;
  headMatches: boolean;
}): string | null {
  if (input.mine) return "You cannot approve your own pull request.";
  if (input.approved) return "This run already approved the pull request.";
  if (!input.prOpen) return "The pull request is not open.";
  if (!input.finished)
    return "The review did not finish. Run it again before you approve.";
  if (!input.headMatches)
    return "The head moved since this run. Run the review again.";
  return null;
}

export function reviewLookupReady(input: {
  hasDetail: boolean;
  fetching: boolean;
  settled: boolean;
}) {
  return input.hasDetail || (!input.fetching && input.settled);
}

export function reviewRefusalTarget(
  error: string,
  reviewing: boolean,
  isOpen: () => boolean,
) {
  if (!isOpen() || error === "nothing-to-re-review") return "notice";
  if (reviewing && error === "playbook-needed") return "start";
  return "dialog";
}

export function reviewDefaults(
  session: PrReviewSession,
  mode: ReviewRunKind = lastRun(session)?.kind ?? "review",
) {
  const run = lastRun(session);
  if (!run) return null;
  const full = lastFullRun(session) ?? run;
  return {
    playbook: full.playbook,
    capUsd: mode === "re-review" ? run.capUsd : full.capUsd,
    model:
      REVIEW_MODELS.find((m) => m.id === run.model)?.id ?? REVIEW_MODELS[0].id,
    effort: run.effort,
  };
}

export interface ReviewContextLine {
  clonePath: string;
  base: string | null;
  extras: string | null;
  extraPaths: string[];
  warnings: string[];
}

/** A session from before the base fetch has no base, extras or warnings, so each reads as absent. */
export function reviewContextLine(
  session: PrReviewSession,
  run: ReviewRun,
): ReviewContextLine {
  const base = [
    run.baseRef ? `base ${run.baseRef}` : null,
    run.mergeBase ? `merge base ${shortSha(run.mergeBase)}` : null,
  ]
    .filter((part) => part !== null)
    .join(", ");
  const extraPaths = (session.extraWorktrees ?? []).map((w) => w.repoPath);
  const names = extraPaths.map((path) => path.split("/").at(-1) ?? path);
  return {
    clonePath: session.repoPath,
    base: base === "" ? null : base,
    extras:
      names.length === 0
        ? null
        : `${names.length === 1 ? "1 more repository" : `${names.length} more repositories`}: ${names.join(", ")}`,
    extraPaths,
    warnings: run.warnings ?? [],
  };
}

export function restartExtras(session: PrReviewSession): {
  extraRepos?: ReviewExtraRepo[];
} {
  const extras = session.extraWorktrees ?? [];
  if (extras.length === 0) return {};
  return {
    extraRepos: extras.map((e) => ({ path: e.repoPath, base: e.base })),
  };
}
