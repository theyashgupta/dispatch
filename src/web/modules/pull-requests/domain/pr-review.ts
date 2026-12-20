import { sessionAgentLabel } from "../../../../shared/server-version.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import {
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
  type StartReviewRequest,
} from "../../../../shared/pr-review.js";
import { isWebUrl } from "../../../../shared/web-url.js";
import { ORCHESTRATOR_MODELS } from "../../../../shared/orchestrator-models.js";
import type { Card } from "../../../../shared/types.js";
import type { PrTone } from "./pr-detail-state.js";

export type ReviewScreen = "main" | "running" | "findings";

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
] as const;

export const DEFAULT_CAP_TEXT = "$3.00";

export const REVIEW_GUIDE_URL =
  "https://github.com/theyashgupta/dispatch/blob/main/docs/review-playbook-guide.md";

export const SEVERITY_LABEL: Record<FindingSeverity, string> = {
  blocker: "Blocker",
  "should-fix": "Should fix",
  nit: "Nit",
};

/** The latest run of a session, or undefined when it has none. */
export function lastRun(
  session: Pick<PrReviewSession, "runs"> | null | undefined,
): ReviewRun | undefined {
  return session?.runs[session.runs.length - 1];
}

/** True when the run is starting or running. */
export function isRunActive(run: ReviewRun | undefined): boolean {
  return run?.status === "starting" || run?.status === "running";
}

/**
 * The reason a start from the dialog is refused, or null when it can go on.
 *
 * @remarks A start replaces the session, so a dialog left open while another tab started a run would
 * stop that run with no warning.
 */
export function startRefusal(run: ReviewRun | undefined): string | null {
  return isRunActive(run)
    ? "A review is running now. Stop it before you start a new one."
    : null;
}

/**
 * True when the screen must poll a run: it is starting, running or waiting.
 *
 * @remarks
 * A chat message turns a waiting run back to running on the server, and only a poll shows it.
 */
export function pollsRun(run: ReviewRun | undefined): boolean {
  return isRunActive(run) || run?.status === "waiting";
}

/** True when a session list holds a run that `pollsRun` keeps polling. */
export function anyRunActive(
  sessions: readonly PrReviewSession[] | null | undefined,
): boolean {
  return sessions?.some((s) => pollsRun(lastRun(s))) ?? false;
}

/** The first 7 characters of a commit sha. */
export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

/** True when the author is the connected GitHub login, ignoring case. */
export function isMine(author: string, login: string | null): boolean {
  return (
    login !== null &&
    author !== "" &&
    author.toLowerCase() === login.toLowerCase()
  );
}

/** The finding ids that a post for this run already sent, inline or in the body. */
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
 * @remarks
 * The checks run in this order: no run, active run, failed run, a head that moved since the run,
 * a post for the run, then the open findings that are not dismissed.
 */
export function prReviewStatus(
  session: PrReviewSession | undefined,
): PrReviewStatus {
  const run = lastRun(session);
  if (!session || !run) return { kind: "not-reviewed" };
  if (isRunActive(run)) return { kind: "running" };
  if (run.status === "failed") return { kind: "failed" };
  if (session.latestHeadSha !== run.headSha) return { kind: "new-commits" };
  const post = session.posts.filter((p) => p.runId === run.id).at(-1);
  if (post) {
    return {
      kind: "posted",
      count: post.inlineFindingIds.length + post.bodyFindingIds.length,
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

/** The label and tone of the row chip for a review status. */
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

/**
 * The title of a run that is active, stopped at its spend cap, or waiting for the person.
 *
 * @remarks A waiting run with an error is one where Claude crashed, so it does not read as waiting for the person.
 */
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
  return `Reviewing at ${shortSha(run.headSha)}`;
}

/**
 * Name the stage of a review and its title for the sticky summary bar.
 *
 * @remarks
 * The stage follows `prReviewStatus` so the bar matches the row chip, except that a capped run
 * reads as capped first, since the chip has no capped kind.
 */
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
      return run.findings.length === 0
        ? { kind: "no-findings", title: `No findings at ${sha}` }
        : { kind: "reviewed", title: `Reviewed at ${sha}` };
  }
}

/**
 * Pick the screen of the detail pane for a review session.
 *
 * @remarks A capped or waiting run stays on the running screen, so the user can raise the cap or
 * answer there.
 */
export function reviewScreen(
  session: PrReviewSession | null | undefined,
): ReviewScreen {
  const run = lastRun(session);
  if (!run) return "main";
  if (isRunActive(run) || run.status === "capped" || run.status === "waiting")
    return "running";
  return "findings";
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

/** Format a duration as seconds, minutes and seconds, or hours and minutes. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total}s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return `${minutes}m ${total % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** Format dollars with two decimals, for example "$3.00". */
export function formatUsd(value: number): string {
  return `$${value.toFixed(2)}`;
}

/**
 * The notice of a finished run that cost more than its cap, or null.
 *
 * @remarks
 * The cost gets more decimals while its two decimal text equals the cap text, so $0.012 on a $0.01
 * cap does not read as $0.01 above $0.01.
 */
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

/** The display label of a model id, or the id when the model is unknown. */
export function modelLabel(id: string): string {
  return ORCHESTRATOR_MODELS.find((m) => m.id === id)?.label ?? id;
}

function runElapsed(run: ReviewRun, now: number): string {
  const end = run.finishedAt ? Date.parse(run.finishedAt) : now;
  return formatElapsed(end - Date.parse(run.startedAt));
}

/**
 * The cost line of a running review: elapsed, cost of cap, model and effort.
 *
 * @remarks `run.costUsd` counts finished turns only, so the provisional cost of the turn in
 * progress is added to the run cost and also shown on its own.
 */
export function runningCostLine(
  run: ReviewRun,
  now: number,
  turnCostUsd = 0,
): string {
  const cost =
    turnCostUsd > 0
      ? `${formatUsd(run.costUsd + turnCostUsd)} of ${formatUsd(run.capUsd)} (this turn ${formatUsd(turnCostUsd)})`
      : `${formatUsd(run.costUsd)} of ${formatUsd(run.capUsd)}`;
  return `${runElapsed(run, now)} · ${cost} · ${modelLabel(run.model)}, ${run.effort}`;
}

/** The cost line of a finished review: duration, cost, model, effort and playbook. */
export function doneCostLine(run: ReviewRun, now: number): string {
  return `Took ${runElapsed(run, now)} · ${formatUsd(run.costUsd)} · ${modelLabel(run.model)}, ${run.effort} · ${run.playbook}`;
}

/**
 * Parse the spend cap field into dollars, or null when it is not a positive amount up to {@link REVIEW_CAP_MAX_USD}.
 *
 * @remarks A leading dollar sign and surrounding spaces are accepted, since the field shows "$3.00".
 */
export function parseCapUsd(text: string): number | null {
  const trimmed = text.trim().replace(/^\$/, "").trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value > 0 && value <= REVIEW_CAP_MAX_USD ? value : null;
}

export const CAP_RANGE_TEXT = `The spend cap must be more than $0 and at most $${String(REVIEW_CAP_MAX_USD)}.`;

/**
 * The reason a new spend cap for a run is refused, or null when the raise can be sent.
 *
 * @remarks The run cost is checked before the current cap, because a capped run can cost more than
 * its cap and the server refuses any cap at or below the cost.
 */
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
 * The reason the server would refuse a finding comment, or null when it can be saved.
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

/** The status line of the Session aside. */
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

/** The tone of the session dot, matching the status line of {@link sessionStatusText}. */
export function sessionStatusTone(session: PrReviewSession): PrTone {
  if (session.state === "stopped") return "neutral";
  if (session.state === "starting") return "accent";
  const run = lastRun(session);
  if (isRunActive(run)) return "accent";
  if (run?.status === "failed") return "neutral";
  return "warning";
}

/** The helper line under the start row of the main screen. */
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
 * @remarks The chat helpers take a card, so a review passes this projection instead of a review copy of each helper.
 * A failed last run reads as stopped between turns, since the session stays live after the failure.
 */
export function reviewChatCard(
  session: Pick<
    PrReviewSession,
    | "id"
    | "state"
    | "runs"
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
  return {
    id: session.id,
    activeSessionId: `review:${session.id}`,
    sessionRuntime: "stream",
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

/**
 * Whether the review chat shows its account control.
 *
 * @remarks A stopped review has no stream session, so a pick could only be refused; the start dialog chooses its account instead.
 */
export function showsReviewAccount(
  session: Pick<PrReviewSession, "state">,
): boolean {
  return session.state !== "stopped";
}

/**
 * The account the review start dialog preselects as the review's own, or undefined for none.
 *
 * @remarks It mirrors the server start: a queued pick that never ran wins over the stored pick.
 * An unpinned review has no account of its own, so the dialog falls back to the active account.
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

/** The GitHub link of the last post of a run, or null when it has none or the url is not a web url. */
export function postedReviewUrl(
  session: PrReviewSession,
  runId: string,
): string | null {
  const url = session.posts.filter((p) => p.runId === runId).at(-1)?.reviewUrl;
  return isWebUrl(url) ? url : null;
}

/** Say whether a run already posted an approval. */
export function runApproved(session: PrReviewSession, runId: string): boolean {
  return session.posts.some((p) => p.runId === runId && p.event === "APPROVE");
}

/**
 * The reason GitHub would refuse an approval now, or null when the user can approve.
 *
 * @remarks The checks follow the server order, so the screen names the refusal the post would get.
 * A pull request that is not open wins over an unfinished run, since no new run can start.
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

/**
 * The start request Run again sends, or null when the live session can run again itself.
 *
 * @remarks The server refuses `run-again` with `session-not-live` once the session stopped, so a
 * stopped session starts a new one with the settings of its last run.
 */
export function restartRequest(
  session: PrReviewSession,
): StartReviewRequest | null {
  const run = lastRun(session);
  if (session.state !== "stopped" || !run) return null;
  return {
    owner: session.owner,
    repo: session.repo,
    number: session.number,
    playbook: run.playbook,
    model: run.model,
    effort: run.effort,
    capUsd: run.capUsd,
    clonePath: session.repoPath,
    ...restartExtras(session),
  };
}

export interface ReviewContextLine {
  clonePath: string;
  base: string | null;
  extras: string | null;
  extraPaths: string[];
  warnings: string[];
}

/**
 * The clone, base, extra repositories and warnings line of a running or finished review.
 *
 * @remarks A session from before the base fetch has no base, extras or warnings, so each reads as absent.
 */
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

/** The context repositories that a new start of a stopped session asks for again, or none. */
export function restartExtras(session: PrReviewSession): {
  extraRepos?: ReviewExtraRepo[];
} {
  const extras = session.extraWorktrees ?? [];
  if (extras.length === 0) return {};
  return {
    extraRepos: extras.map((e) => ({ path: e.repoPath, base: e.base })),
  };
}
