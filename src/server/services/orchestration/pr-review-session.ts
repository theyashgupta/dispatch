import { admitTurn } from "../../modules/updates/index.js";
import type { CommandItem } from "../../../shared/chat-commands.js";
import {
  type KeptFile,
  keepLastFile,
  DEFAULT_PROVIDER_ID,
  getProvider,
  accountDefaultModelArgs,
  groupLaunchArgs,
  chatCommands,
} from "../../modules/providers/index.js";
import { constants as fsConstants, watch, type FSWatcher } from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  reReviewApproveBlock,
  type ReReviewPostRequest,
  type ReReviewThread,
  type ThreadVerdict,
  type ThreadVerdictKind,
} from "../../../shared/pr-re-review.js";
import {
  isBaseBranch,
  isPrNumber,
  isRepoPart,
  prReviewSessionId,
  prReviewWorktreeName,
  type DecideFindingsRequest,
  type FindingCodes,
  type PostPreview,
  type PostReviewRequest,
  type PrReviewSession,
  type ReReviewPostResult,
  type ReviewClones,
  type ReviewExtraRepo,
  type ReviewExtraWorktree,
  type ReviewFinding,
  type ReviewPost,
  type ReviewRun,
  type StartReviewRequest,
} from "../../../shared/pr-review.js";
import { prKey, reviewBranch } from "../../../shared/pr-rows.js";
import type { SessionAttachmentUpload } from "../../../shared/session-attachments.js";
import type {
  SessionModelChoice,
  SessionModelResult,
  SessionModelState,
} from "../../../shared/session-model.js";
import {
  DEFAULT_CLAUDE_ARGS,
  type AccountApplyResult,
  type ApplyChoice,
  type BoardKey,
  type SupervisorState,
} from "../../../shared/types.js";
import {
  createReviewRun,
  readReviewSession,
  insideReviews,
  readCloneChoices,
  readReviewSessions,
  reviewFile,
  reviewRunDir,
  writeReviewPost,
  writeReviewRun,
  writeCloneChoice,
  writeReviewSession,
  writeRunFile,
} from "../../store/review.store.js";
import { boardRepository } from "../../store/board-repository.js";
import {
  checkGithubToken,
  fetchPrFiles,
  fetchPrState,
  fetchReviewComments,
  fetchReviewThreads,
  postReview,
  postThreadReply,
  type RawReviewThread,
} from "../../adapters/source-gateway.js";
import {
  branchDelete,
  changedFiles,
  commitExists,
  fetchBase,
  fetchCommit,
  fetchPullHead,
  fetchPullHeadSha,
  gitCommonDir,
  headSha,
  isAncestor,
  mergeBase,
  resetHardTo,
  revList,
  revParseVerify,
  worktreeAddDetached,
  worktreeAddExistingBranch,
  worktreePrune,
  worktreeRegistered,
  worktreeRemove,
} from "../../shared/git/index.js";
import { capturePane, hasSession, sendKeys } from "../../shared/tmux/index.js";
import { permissionDialog } from "../../modules/providers/index.js";
import { killTtyd } from "../../adapters/ttyd.js";
import { resolveBinaryPath } from "../../shared/binary/index.js";
import { parseClaudeArgs } from "../domain/claude-args.js";
import { parseFindingsFile } from "../domain/pr-review-findings.js";
import { outputUsdPerToken, usageCostUsd } from "../domain/model-pricing.js";
import {
  addTurnUsage,
  newTurnUsage,
  turnUsageCost,
  type TurnUsage,
} from "../domain/turn-usage.js";
import {
  buildReviewPayload,
  findingCode,
  splitFindings,
} from "../domain/pr-review-post.js";
import {
  ConflictError,
  HttpError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import {
  getOrchestrationConfig,
  CLAUDE_HOME_DIR,
  writeLoopSettings,
} from "../../shared/config/index.js";
import { substitutePlaybookBody } from "../infra/kickoff.js";
import { loadPlaybooks } from "../../modules/playbooks/index.js";
import {
  bodyItems,
  buildReReviewPrompt,
  isDue,
  lastChecks,
  parseReReviewFile,
  toReReviewThreads,
  trimComments,
  type ThreadCheck,
} from "../../modules/pull-requests/index.js";
import {
  accountLabel,
  canonicalAccountId,
  getActiveAccountId,
  resolveLaunchAccount,
} from "./claude-accounts.js";
import {
  assertUsableAccount,
  chosenAccountRefusal,
} from "../../modules/accounts/index.js";
import { CONTINUE_PROMPT } from "../domain/limit-surface.js";
import { doneStopTools } from "./done-stop.js";
import {
  discoverBoardRepos,
  findClones,
  githubToken,
  type BoardClone,
} from "./github.js";
import { expandPath } from "./workspaces.js";
import { waitForMemory } from "./memory-wait.js";
import {
  CAP_REASON,
  interruptStream,
  setStreamOwner,
  startStream,
  sendStream,
  stopStream,
  streamAccountId,
  streamBusy,
  streamLaunching,
  streamStatus,
  type StreamLaunch,
  type StreamOwnerPort,
} from "./stream-session.js";
import { setTranscriptOwner } from "./session-transcript.js";
import { streamSendInput, type InputResult } from "./session-input.js";
import {
  modelNote,
  modelTools,
  setModelNote,
  setOwnerStreamModel,
  streamSessionModelState,
  unofferedModelNote,
} from "./session-model.js";
import {
  assertSandboxAvailable,
  reviewLoginToken,
  sandboxReviewLaunch,
} from "./pr-review-sandbox.js";

const CREDENTIAL_VARS = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_ENTERPRISE_TOKEN",
  "GITHUB_ENTERPRISE_TOKEN",
  "SSH_AUTH_SOCK",
];

/**
 * The output token limit of one review response: what the CLI budget buys, from 8192 to 32000.
 *
 * @remarks The CLI checks its USD budget only between responses, so this limit is what bounds
 * one response. The chat can switch the model of a live child with `set_model`, so the size uses
 * the dearest rate and not the launch model.
 */
function reviewMaxOutputTokens(budgetUsd: number): number {
  const tokens = Math.floor(budgetUsd / outputUsdPerToken("fable"));
  return Math.min(32_000, Math.max(8192, tokens));
}

export const ACCOUNT_DEFAULT_MODEL = "default";

/**
 * Build the claude launch of a review session with no GitHub credential.
 *
 * @remarks The `env -u` prefix drops a token that the tmux server environment carries from the
 * shell that started Dispatch. The empty `credential.helper` resets the keychain helper of the git
 * config, the empty `GH_CONFIG_DIR` holds no gh login, and `GIT_CONFIG_GLOBAL` skips the home git
 * config, which the sandbox hides and git treats as a fatal read error.
 */
export function reviewLaunch(input: {
  claudePath: string;
  claudeArgs: string[];
  model: string;
  effort: string;
  configDir?: string;
  ghConfigDir: string;
  addDirs?: readonly string[];
  budgetUsd?: number;
}): { argv: string[]; env: Record<string, string> } {
  const args =
    input.model === ACCOUNT_DEFAULT_MODEL
      ? accountDefaultModelArgs({
          effort: input.effort,
          claudeArgs: input.claudeArgs,
        })
      : groupLaunchArgs({
          loopModel: `${input.model}:${input.effort}`,
          claudeArgs: input.claudeArgs,
        });
  const base = getProvider(DEFAULT_PROVIDER_ID).tuiCommand({
    claudePath: input.claudePath,
    claudeArgs: [
      ...args.claudeArgs,
      "--setting-sources",
      "user",
      "--strict-mcp-config",
      ...(input.addDirs ?? []).flatMap((dir) => ["--add-dir", dir]),
    ],
    leadingArgs: args.leadingArgs,
    settingsPath: "",
    hooks: null,
    configDir: input.configDir,
  });
  const isolation: Record<string, string> = {
    GH_CONFIG_DIR: input.ghConfigDir,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
    ...(input.budgetUsd === undefined
      ? {}
      : {
          CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(
            reviewMaxOutputTokens(input.budgetUsd),
          ),
        }),
  };
  return {
    argv: [
      "env",
      ...CREDENTIAL_VARS.flatMap((name) => ["-u", name]),
      ...Object.entries(isolation).map(([key, value]) => `${key}=${value}`),
      ...base.argv,
    ],
    env: {
      ...base.env,
      ...Object.fromEntries(CREDENTIAL_VARS.map((name) => [name, ""])),
      ...isolation,
    },
  };
}

/**
 * Build the stream launch of a review: {@link reviewLaunch} with the stream flags, inside the
 * macOS sandbox of {@link sandboxReviewLaunch}, with the whole child env.
 *
 * @remarks The worktree is pre-trusted in the private config dir because the trust dialog would
 * block the launch. That is safe only because {@link reviewLaunch} loads user settings alone and no
 * MCP server, so the hooks of a PR's `.claude/settings.json` and the servers of its `.mcp.json`
 * never run.
 */
async function launchReviewClaude(input: {
  reviewId: string;
  cwd: string;
  model: string;
  effort: string;
  resumeId?: string;
  budgetUsd: number;
  contextDirs: readonly string[];
  accountId: string;
}): Promise<StreamLaunch> {
  assertSandboxAvailable();
  const contextDirs = (
    await Promise.all(
      input.contextDirs.map((dir) => fsp.realpath(dir).catch(() => null)),
    )
  ).filter((dir) => dir !== null);
  const account = await resolveLaunchAccount(input.accountId);
  if (account.external !== true) {
    await writeLoopSettings(account.configDir);
  }
  const token = await reviewLoginToken(account.configDir);
  const claudePath = await resolveBinaryPath("claude");
  if (claudePath === null) {
    throw new Error("The claude binary is not on this machine.");
  }
  const ghConfigDir = insideReviews(input.reviewId, "gh-config");
  await fsp.mkdir(ghConfigDir, { recursive: true, mode: 0o700 });
  const claudeConfigDir = insideReviews(input.reviewId, "claude-config");
  const base = reviewLaunch({
    claudePath,
    claudeArgs: parseClaudeArgs(
      getOrchestrationConfig()?.claudeArgs ?? DEFAULT_CLAUDE_ARGS,
    ),
    model: input.model,
    effort: input.effort,
    configDir: claudeConfigDir,
    ghConfigDir,
    addDirs: contextDirs,
    budgetUsd: input.budgetUsd,
  });
  const provider = getProvider(DEFAULT_PROVIDER_ID);
  const resume = input.resumeId ? provider.resume(input.resumeId) : [];
  const sandboxed = await sandboxReviewLaunch(
    {
      ...base,
      argv: [
        ...base.argv,
        ...provider.streamArgs,
        ...resume,
        "--max-budget-usd",
        String(input.budgetUsd),
      ],
    },
    {
      worktree: input.cwd,
      reviewDir: insideReviews(input.reviewId),
      claudeConfigDir,
      claudePath,
      sourceConfigDir: account.configDir ?? CLAUDE_HOME_DIR,
      token,
      contextWorktrees: contextDirs,
    },
  );
  return {
    argv: sandboxed.argv,
    env: provider.streamEnv(sandboxed.env),
    cwd: input.cwd,
  };
}

/**
 * Check out the pull request head in the review worktree and answer the commit it holds.
 *
 * @remarks A worktree left by an earlier session is updated in place, because git refuses to
 * fetch into the review branch while that worktree has it checked out.
 */
async function prepareWorktree(
  session: Pick<PrReviewSession, "repoPath" | "worktreePath" | "number">,
): Promise<string> {
  const { repoPath, worktreePath, number } = session;
  await worktreePrune(repoPath);
  if (await worktreeRegistered(repoPath, worktreePath)) {
    return updateWorktree(worktreePath, number);
  }
  await fetchPullHead(repoPath, number);
  await worktreeAddExistingBranch(repoPath, worktreePath, reviewBranch(number));
  return headSha(worktreePath);
}

/** Fetch the new pull request head and move the review worktree onto it. */
async function updateWorktree(
  worktreePath: string,
  number: number,
): Promise<string> {
  const sha = await fetchPullHeadSha(worktreePath, number);
  await resetHardTo(worktreePath, sha);
  return sha;
}

/**
 * Add a detached context worktree at `ref`.
 *
 * @remarks A context folder deleted by hand leaves a registration that makes git refuse the path,
 * so the stale registrations are pruned first.
 */
async function addContextWorktree(
  repoPath: string,
  worktreePath: string,
  ref: string,
): Promise<void> {
  await worktreePrune(repoPath);
  await worktreeAddDetached(repoPath, worktreePath, ref);
}

/** Remove the context worktrees of a review and their folder; each step tolerates a removed target. */
async function removeContextWorktrees(
  session: Pick<PrReviewSession, "extraWorktrees">,
): Promise<void> {
  const extras = session.extraWorktrees ?? [];
  for (const extra of extras) {
    await worktreeRemove(extra.repoPath, extra.worktreePath).catch(() => {});
  }
  for (const dir of new Set(extras.map((e) => path.dirname(e.worktreePath)))) {
    await fsp.rmdir(dir).catch(() => {});
  }
}

/** Remove the review worktree, its branch and its context worktrees; each step tolerates a removed target. */
async function removeWorktree(
  session: Pick<
    PrReviewSession,
    "repoPath" | "worktreePath" | "number" | "extraWorktrees"
  >,
): Promise<void> {
  const { repoPath, worktreePath, number } = session;
  await removeContextWorktrees(session);
  await worktreeRemove(repoPath, worktreePath).catch(() => {});
  await branchDelete(repoPath, reviewBranch(number)).catch(() => {});
}

export const prReviewTools = {
  prState: async (owner: string, repo: string, number: number) =>
    fetchPrState(await githubToken(), owner, repo, number),
  prFiles: async (owner: string, repo: string, number: number) =>
    fetchPrFiles(await githubToken(), owner, repo, number),
  reviewComments: async (owner: string, repo: string, number: number) =>
    fetchReviewComments(await githubToken(), owner, repo, number),
  reviewThreads: async (owner: string, repo: string, number: number) =>
    fetchReviewThreads(await githubToken(), owner, repo, number),
  postReview: async (
    owner: string,
    repo: string,
    number: number,
    payload: Parameters<typeof postReview>[4],
  ) => postReview(await githubToken(), owner, repo, number, payload),
  postThreadReply: async (
    owner: string,
    repo: string,
    number: number,
    commentId: number,
    body: string,
  ) =>
    postThreadReply(await githubToken(), owner, repo, number, commentId, body),
  resolvePrItem: (
    owner: string,
    repo: string,
    number: number,
    state: "merged" | "closed",
  ) => boardRepository.resolveItem(prKey(owner, repo, number), state),
  login: async () =>
    (await checkGithubToken(await githubToken()))?.account ?? "",
  findClones,
  boardRepos: (boardKey: BoardKey) =>
    discoverBoardRepos((board) => board.key === boardKey),
  gitCommonDir,
  addContextWorktree,
  removeContextWorktrees,
  fetchBase,
  revParseVerify,
  mergeBase,
  commitExists,
  fetchCommit,
  isAncestor,
  revList,
  changedFiles,
  waitForMemory,
  assertSandboxAvailable,
  loadPlaybooks,
  prepareWorktree,
  updateWorktree,
  removeWorktree,
  launch: launchReviewClaude,
  startStream,
  sendStream,
  stopStream,
  interruptStream,
  capStopWaitMs: 10_000,
  streamBusy,
  streamAlive: (key: string) =>
    streamStatus("", key).alive || streamLaunching(key),
  capturePane: (tmuxSession: string) => capturePane(`=${tmuxSession}:`),
  sendEscape: (tmuxSession: string) => sendKeys(`=${tmuxSession}:`, ["Escape"]),
  hasSession: (tmuxSession: string) => hasSession(`=${tmuxSession}`),
  killTtyd,
};

interface BaseRef {
  base: string | null;
  baseRef: string | null;
  gitRef: string | null;
  warnings: string[];
}

/**
 * Fetch the base branch of a pull request in `repoPath` and answer the ref a review compares with.
 *
 * @remarks A failed fetch never fails the run: the review compares with the last fetched
 * `origin/<base>`, else the local `<base>`, and a warning says so. A name that is not a safe branch
 * name never reaches git.
 */
async function resolveBase(
  repoPath: string,
  base: string | undefined,
): Promise<BaseRef> {
  if (base === undefined || !isBaseBranch(base)) {
    return {
      base: null,
      baseRef: null,
      gitRef: null,
      warnings: [
        "GitHub sent a base branch name that is not a valid branch name, so the review has no base to compare with.",
      ],
    };
  }
  const fetched = await prReviewTools.fetchBase(repoPath, base).then(
    () => true,
    () => false,
  );
  const remote = `origin/${base}`;
  let baseRef: string | null = null;
  let gitRef: string | null = null;
  if (await prReviewTools.revParseVerify(repoPath, `refs/remotes/${remote}`)) {
    baseRef = remote;
    gitRef = `refs/remotes/${remote}`;
  } else if (
    await prReviewTools.revParseVerify(repoPath, `refs/heads/${base}`)
  ) {
    baseRef = base;
    gitRef = `refs/heads/${base}`;
  }
  const warnings: string[] = [];
  if (baseRef === null) {
    warnings.push(
      `${fetched ? `git fetch origin ${base} gave no ${remote}` : `git fetch origin ${base} failed`} and no local ${base} exists, so the review has no base to compare with.`,
    );
  } else if (!fetched) {
    warnings.push(
      `git fetch origin ${base} failed, the review compares with the local ${baseRef}.`,
    );
  } else if (baseRef !== remote) {
    warnings.push(
      `git fetch origin ${base} gave no ${remote}, the review compares with the local ${baseRef}.`,
    );
  }
  return { base, baseRef, gitRef, warnings };
}

/** The merge base of the base ref and the checked out head of a worktree, with a warning when git finds none. */
async function reviewMergeBase(
  worktreePath: string,
  base: BaseRef,
): Promise<Pick<ReviewRun, "baseRef" | "mergeBase" | "warnings">> {
  const found =
    base.gitRef === null
      ? null
      : await prReviewTools.mergeBase(worktreePath, base.gitRef);
  const warnings = [...base.warnings];
  if (base.baseRef !== null && found === null) {
    warnings.push(
      `git merge-base ${base.baseRef} HEAD found no common commit, so the review has no merge base.`,
    );
  }
  return { baseRef: base.baseRef, mergeBase: found, warnings };
}

const chains = new Map<string, Promise<unknown>>();

/** Run `fn` after every earlier write of the same review session has settled. */
function serial<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const next = (chains.get(id) ?? Promise.resolve()).then(fn, fn);
  chains.set(
    id,
    next.catch(() => {}),
  );
  return next;
}

const known = new Map<string, PrReviewSession>();

/**
 * Keep the last read or written record of a session and answer it.
 *
 * @remarks The stream port reads records synchronously, and review records live in files, so the
 * port answers from this map, which each read and write of a session refreshes.
 */
function remember(session: PrReviewSession): PrReviewSession {
  known.set(session.id, session);
  return session;
}

/** Read a review session or throw the typed 404. */
export async function getReview(id: string): Promise<PrReviewSession> {
  const session = await readReviewSession(id);
  if (!session) throw new NotFoundError("not-found");
  return remember(session);
}

/** Every review session. */
export async function listReviews(): Promise<PrReviewSession[]> {
  return (await readReviewSessions()).map(remember);
}

/**
 * Change the session record under the session lock and answer the session.
 *
 * @remarks `change` edits the record in place or answers a new one; a field that the session
 * projection invariant fences is written only through a new object.
 */
function updateSession(
  id: string,
  change: (session: PrReviewSession) => PrReviewSession | void,
): Promise<PrReviewSession> {
  return serial(id, async () => {
    const session = await getReview(id);
    const next = change(session) ?? session;
    await writeReviewSession(next);
    return remember(next);
  });
}

/** Change one run under the session lock and answer the session. */
function updateRun(
  id: string,
  runId: string,
  change: (run: ReviewRun) => void,
): Promise<PrReviewSession> {
  return serial(id, async () => {
    const session = await getReview(id);
    const run = findRun(session, runId);
    change(run);
    await writeReviewRun(id, run);
    return session;
  });
}

function findRun(session: PrReviewSession, runId: string): ReviewRun {
  const run = session.runs.find((r) => r.id === runId);
  if (!run) throw new NotFoundError("unknown-run");
  return run;
}

function lastRun(session: PrReviewSession): ReviewRun | undefined {
  return session.runs.at(-1);
}

function newId(): string {
  return `${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

const ACTIVE_RUN = ["starting", "running"] as const;

const ACTIVE = new Set<string>(ACTIVE_RUN);

const OPEN_RUN = new Set<string>([...ACTIVE_RUN, "waiting"]);

const inFlight = new Set<string>();

/**
 * Run `fn` while it holds the start and Run again locks of a review, so no run starts during it.
 *
 * @remarks `once` refuses a second caller instead of waiting, so a start, Run again, Recheck or chat
 * send during `fn` answers 409, and this call answers 409 `review-busy` while one of them runs.
 */
export function holdReviewLocks<T>(
  id: string,
  fn: () => Promise<T>,
): Promise<T> {
  const message =
    "Another review action on this pull request is running. Try again.";
  return once(`start:${id}`, "review-busy", message, () =>
    once(`run:${id}`, "review-busy", message, fn),
  );
}

/** Run `fn` unless the same action already runs for this key, which answers 409 `code`. */
async function once<T>(
  key: string,
  code: string,
  message: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (code === "review-running" || code === "run-in-progress") admitTurn();
  if (inFlight.has(key)) throw new ConflictError(code, { message });
  inFlight.add(key);
  try {
    return await fn();
  } finally {
    inFlight.delete(key);
  }
}

/** The session cost the claude status line shows now, or null when the pane has none. */
async function paneCost(tmuxSession: string): Promise<number | null> {
  const pane = await prReviewTools.capturePane(tmuxSession).catch(() => "");
  if (permissionDialog(pane)) return null;
  return (
    getProvider(DEFAULT_PROVIDER_ID).pane.parseStatusLine(pane)?.cost ?? null
  );
}

/** The stream session id and transcript key of a review. */
function reviewKey(id: string): string {
  return `review:${id}`;
}

interface LiveTurn {
  runId: string;
  usage: TurnUsage;
  committing: number;
  capStop?: NodeJS.Timeout;
}

const liveTurns = new Map<string, LiveTurn>();

/** Forget the provisional cost and the cap stop timer of a review. */
function clearLiveTurn(id: string): void {
  clearTimeout(liveTurns.get(id)?.capStop);
  liveTurns.delete(id);
}

/** A review session with the provisional cost of its last run's running turn, 0 when none runs. */
export function withTurnCost(session: PrReviewSession): PrReviewSession {
  const turn = liveTurns.get(session.id);
  const live =
    turn?.runId === lastRun(session)?.id &&
    prReviewTools.streamBusy(reviewKey(session.id));
  return {
    ...session,
    turnCostUsd: turn && live ? turnUsageCost(turn.usage) : 0,
  };
}

/**
 * Price one usage frame of the running turn, and interrupt the turn once the run reaches its cap.
 *
 * @remarks The provisional cost stays in memory and belongs to one run, so the result line is the
 * only writer of the record and the boot recount of a lost turn reads the transcript as before.
 * `committing` holds a result cost that the run in `known` does not hold yet.
 */
function onReviewUsage(
  id: string,
  frame: Parameters<NonNullable<StreamOwnerPort["usage"]>>[2],
): void {
  const session = known.get(id);
  const run = session && lastRun(session);
  if (!run) return;
  let turn = liveTurns.get(id);
  if (turn?.runId !== run.id) {
    clearLiveTurn(id);
    turn = { runId: run.id, usage: newTurnUsage(), committing: 0 };
    liveTurns.set(id, turn);
  }
  addTurnUsage(turn.usage, frame);
  if (turn.capStop || !OPEN_RUN.has(run.status)) return;
  if (run.costUsd + turn.committing + turnUsageCost(turn.usage) < run.capUsd)
    return;
  const stopping = turn;
  turn.capStop = setTimeout(() => {
    void capStopTimedOut(id, stopping).catch((err: unknown) =>
      console.warn(
        `[pr-review] cap stop of ${id} failed: ${(err as Error).message}`,
      ),
    );
  }, prReviewTools.capStopWaitMs);
  turn.capStop.unref();
  void prReviewTools.interruptStream(id, reviewKey(id));
}

/**
 * Count the provisional cost and cap the run when no result follows the cap interrupt.
 *
 * @remarks The stop comes first because it drops every later line, so a late result cannot count
 * the turn a second time. The amount lowers the run's cost base, as the boot recount does, and
 * `costCountedAt` keeps that recount from adding it again.
 */
async function capStopTimedOut(id: string, turn: LiveTurn): Promise<void> {
  if (liveTurns.get(id) !== turn) return;
  liveTurns.delete(id);
  const stopped = prReviewTools.stopStream(reviewKey(id));
  const amount = turnUsageCost(turn.usage);
  try {
    const session = await updateSession(id, (s) => ({
      ...s,
      costCountedAt: new Date().toISOString(),
    }));
    if (amount > 0 && lastRun(session)?.id === turn.runId) {
      await updateRun(id, turn.runId, (r) => {
        r.costAtStartUsd -= amount;
        r.costUsd += amount;
      });
    }
  } finally {
    await stopped;
    await capReview(id);
  }
}

/** Drop the provisional cost of a turn that ended, unless a cap stop still waits for its result. */
function dropTurnUsage(id: string): void {
  const turn = liveTurns.get(id);
  if (turn && turn.capStop === undefined) turn.usage = newTurnUsage();
}

/**
 * Add the cost of one turn to the session and set the run cost of the last run.
 *
 * @remarks This is the second cap control: the CLI budget of {@link reviewStreamLaunch} stops a turn
 * inside it, and this check caps a run whose turn ended at or over the cap without that stop. A turn
 * that the cap interrupt ended counts its result cost only, because the provisional cost is an
 * upper-bound estimate; the run is capped all the same.
 */
async function addReviewCost(
  id: string,
  delta: number,
  contextMax?: number,
): Promise<void> {
  const turn = liveTurns.get(id);
  const capStop = turn?.capStop !== undefined;
  let pending = 0;
  if (turn) {
    clearTimeout(turn.capStop);
    turn.usage = newTurnUsage();
    turn.committing += delta;
    pending = delta;
  }
  const release = () => {
    if (turn) turn.committing -= pending;
    pending = 0;
  };
  let over = false;
  try {
    const session = await updateSession(id, (s) => ({
      ...s,
      cost: (s.cost ?? 0) + delta,
      contextMax: contextMax ?? s.contextMax,
      costCountedAt: new Date().toISOString(),
    }));
    const run = lastRun(session);
    if (!run) return;
    await updateRun(id, run.id, (r) => {
      r.costUsd = Math.max(0, (session.cost ?? 0) - r.costAtStartUsd);
      over = r.costUsd >= r.capUsd;
      release();
    });
  } finally {
    release();
    if (over || capStop) await capReview(id);
  }
}

/**
 * Mark the last run `capped` when it is still open, then stop the child.
 *
 * @remarks The child is stopped because its CLI budget is spent, and a later message would still
 * get one paid response. The next send relaunches with `--resume`, and the launch refuses a run
 * with no cap left.
 */
async function capReview(id: string): Promise<void> {
  clearLiveTurn(id);
  const run = lastRun(known.get(id) ?? (await getReview(id)));
  if (run) {
    await updateRun(id, run.id, (r) => {
      if (OPEN_RUN.has(r.status)) r.status = "capped";
    });
  }
  await prReviewTools.stopStream(reviewKey(id), CAP_REASON);
}

const TURN_END = new Set<SupervisorState>([
  "idle",
  "api_error",
  "usage_limit_wait",
]);

const ASKING = new Set<SupervisorState>(["needs_input", "permission_prompt"]);

/**
 * Keep the last run's status in step with the chat turn.
 *
 * @remarks A turn that ends while the findings file is not done, or a question or permission request
 * from Claude, leaves the run `waiting`, so the person can answer in the chat or run the review again.
 * A turn that starts makes a waiting run `running`, but not a capped run, which only Raise cap
 * reopens. A rate limit event keeps the provisional cost, since the turn can still go on.
 */
async function reviewTurnState(
  id: string,
  state: SupervisorState,
): Promise<void> {
  if (state === "idle" || state === "api_error") dropTurnUsage(id);
  const session = known.get(id);
  const run = session && lastRun(session);
  if (!run) return;
  if (state === "working") {
    await updateRun(id, run.id, (r) => {
      if (r.status === "waiting") r.status = "running";
    });
    return;
  }
  if (!ACTIVE.has(run.status)) return;
  if (ASKING.has(state)) {
    await updateRun(id, run.id, (r) => {
      if (ACTIVE.has(r.status)) r.status = "waiting";
    });
    return;
  }
  if (!TURN_END.has(state)) return;
  await readFindings(id, run.id);
  await updateRun(id, run.id, (r) => {
    if (ACTIVE.has(r.status) && !prReviewTools.streamBusy(reviewKey(id))) {
      r.status = "waiting";
    }
  });
}

const LOST_RUN_ERROR =
  "Claude stopped before this run finished. Run the review again.";

/**
 * Fail the last run when its claude child exits in a turn or on an open request, after one last findings read.
 *
 * @remarks A run that waits between turns stays, because a send resumes it. The exit also reports
 * `idle`, which {@link reviewTurnState} may already have made `waiting`, so `midTurn` decides and not
 * the run status.
 */
async function failExitedRun(id: string, midTurn: boolean): Promise<void> {
  if (!midTurn) return;
  const session = known.get(id);
  const run = session && lastRun(session);
  if (!run || !OPEN_RUN.has(run.status)) return;
  await readFindings(id, run.id);
  await updateRun(id, run.id, (r) => {
    if (!OPEN_RUN.has(r.status)) return;
    r.status = "failed";
    r.error = LOST_RUN_ERROR;
    r.finishedAt = new Date().toISOString();
  });
}

const limitedReviews = new Set<string>();

/** True while a turn of the review runs, a question is open or its child is being started. */
function reviewBusy(id: string): boolean {
  return prReviewTools.streamBusy(reviewKey(id));
}

/**
 * The account a review runs on now: the launch account of its live child, else the picked account,
 * else the active account.
 *
 * @remarks The live child comes first because an unpinned review keeps the account it launched on
 * until its child stops, even when the active account changed since.
 */
function effectiveAccount(session: PrReviewSession): string {
  return (
    streamAccountId(reviewKey(session.id)) ??
    canonicalAccountId(session.claudeAccountId ?? getActiveAccountId())
  );
}

/**
 * A review session as the web reads it: the provisional turn cost, and the effective account in
 * `claudeAccountId` with `accountPinned` true when the person picked one.
 */
export function reviewView(session: PrReviewSession): PrReviewSession {
  return {
    ...withTurnCost(session),
    claudeAccountId: effectiveAccount(session),
    accountPinned: session.claudeAccountId !== undefined,
  };
}

/**
 * Pin a review to an account and clear its queued pick; `dropModel` also moves a chat or run model
 * the account does not offer to the account default and keeps the composer note.
 *
 * @remarks The default is stored as a chat choice because an empty choice falls back to the run
 * model, which the account does not offer either.
 */
async function writeAccount(
  id: string,
  accountId: string,
  dropModel: boolean,
): Promise<PrReviewSession> {
  const name = dropModel ? await accountLabel(accountId) : "";
  return updateSession(id, (s) => {
    const model = s.modelChoice?.model ?? lastRun(s)?.model;
    const note =
      dropModel && model !== ACCOUNT_DEFAULT_MODEL
        ? unofferedModelNote(
            model,
            accountId,
            name,
            modelTools.accountModelList(effectiveAccount(s)),
          )
        : undefined;
    if (dropModel) setModelNote(reviewKey(id), note);
    return {
      ...s,
      claudeAccountId: accountId,
      pendingClaudeAccountId: undefined,
      ...(note !== undefined && {
        modelChoice: { ...s.modelChoice, model: ACCOUNT_DEFAULT_MODEL },
      }),
    };
  });
}

/** Drop the queued pick of a review whose account can no longer run, so it stays where it is. */
function dropPending(id: string): Promise<PrReviewSession> {
  return updateSession(id, (s) => ({
    ...s,
    pendingClaudeAccountId: undefined,
  }));
}

/**
 * Apply a queued pick before a launch, so a pick survives a restart, a refused turn end apply and a
 * child that exited on its own.
 */
async function applyPendingAtLaunch(
  session: PrReviewSession,
): Promise<PrReviewSession> {
  const pending = session.pendingClaudeAccountId;
  if (pending === undefined) return session;
  if ((await chosenAccountRefusal(pending)) !== null) {
    return dropPending(session.id);
  }
  return writeAccount(session.id, pending, true);
}

/** Send the continue prompt to a review that a move took out of its usage limit wait. */
async function continueAfterLimit(id: string): Promise<void> {
  await prReviewTools.sendStream(id, reviewKey(id), CONTINUE_PROMPT, true);
}

/**
 * True when a move takes a live child out of its usage limit wait on a run that is still open, so
 * the move ends with the continue prompt.
 *
 * @remarks A capped or failed run gets no prompt, since a continue would start a paid turn that the
 * run does not allow.
 */
function continuesAfterMove(session: PrReviewSession): boolean {
  const status = lastRun(session)?.status;
  return (
    limitedReviews.has(session.id) &&
    prReviewTools.streamAlive(reviewKey(session.id)) &&
    status !== undefined &&
    OPEN_RUN.has(status)
  );
}

/**
 * Apply the pick queued during a turn once the turn ended, and stop the idle child.
 *
 * @remarks It takes the `run:` lock without a wait: a send, Run again or Recheck that holds it starts
 * a turn, so the pick waits for that turn end or the next launch. `stopStream` starts right after the
 * busy check with no await between them, so a send cannot write to the child that stops.
 */
async function applyQueuedAccount(id: string): Promise<void> {
  if (
    known.get(id)?.pendingClaudeAccountId === undefined ||
    inFlight.has(`run:${id}`)
  ) {
    return;
  }
  await once(`run:${id}`, "review-busy", "", async () => {
    const session = await getReview(id);
    const pending = session.pendingClaudeAccountId;
    if (pending === undefined || reviewBusy(id)) return;
    if ((await chosenAccountRefusal(pending)) !== null) {
      await dropPending(id);
      return;
    }
    if (reviewBusy(id)) return;
    const resume = continuesAfterMove(session);
    const stopped = prReviewTools.stopStream(reviewKey(id));
    await writeAccount(id, pending, true);
    await stopped;
    if (resume) await continueAfterLimit(id);
  });
}

type ReviewMoveOutcome = "moved" | "queued" | "same";

/**
 * Pin a review to the account the person picked in its chat: now when no turn runs, else at the
 * turn end.
 *
 * @remarks It holds both review locks, so a start, Run again, Recheck or merge never runs during
 * it. A review whose turn ended on a usage limit moves at once and gets the continue prompt, as a
 * card stream session does; a limit inside a running turn queues the pick like any turn.
 */
export async function moveReviewAccount(
  id: string,
  accountId: string,
): Promise<ReviewMoveOutcome> {
  return holdReviewLocks(id, async (): Promise<ReviewMoveOutcome> => {
    const session = await getReview(id);
    if (session.runtime !== "stream") {
      throw new ConflictError("no-session", {
        message: "This review has no chat session to move.",
      });
    }
    assertLive(session);
    await assertUsableAccount(accountId);
    const target = canonicalAccountId(accountId);
    if (target === effectiveAccount(session)) {
      await writeAccount(id, target, false);
      return "same";
    }
    if (reviewBusy(id)) {
      await updateSession(id, (s) => ({
        ...s,
        pendingClaudeAccountId: target,
      }));
      return "queued";
    }
    const resume = continuesAfterMove(session);
    const stopped = prReviewTools.stopStream(reviewKey(id));
    await writeAccount(id, target, true);
    await stopped;
    if (resume) await continueAfterLimit(id);
    return "moved";
  });
}

/**
 * Move one pinned review for a header switch under its locks: now when idle, queued under `all`
 * when busy, else `busy`.
 */
async function switchReview(
  id: string,
  target: string,
  choice: ApplyChoice,
): Promise<"moved" | "queued" | "busy" | "none"> {
  const session = await getReview(id);
  if (
    session.runtime !== "stream" ||
    session.state !== "live" ||
    session.claudeAccountId === undefined ||
    canonicalAccountId(session.claudeAccountId) === target
  ) {
    return "none";
  }
  if (reviewBusy(id)) {
    if (choice !== "all") return "busy";
    await updateSession(id, (s) => ({ ...s, pendingClaudeAccountId: target }));
    return "queued";
  }
  const resume = continuesAfterMove(session);
  const stopped = prReviewTools.stopStream(reviewKey(id));
  await writeAccount(id, target, true);
  await stopped;
  if (resume) await continueAfterLimit(id);
  return "moved";
}

/**
 * Apply a header account switch to the pinned reviews: move the idle ones, and queue the busy ones
 * under `all`.
 *
 * @remarks The switch is a direct command, so it moves a pinned review as it moves a pinned card
 * session; an unpinned review follows the active account at its next launch. A review whose locks
 * are held is skipped as `busy` and never waited for. A queued pick to another account is dropped
 * first, so a stale target never fires later.
 */
export async function applyReviewAccountChoice(
  choice: ApplyChoice,
  targetId: string,
): Promise<AccountApplyResult> {
  const target = canonicalAccountId(targetId);
  const result: AccountApplyResult = { moved: [], queued: [], skipped: [] };
  for (const review of await listReviews()) {
    const pending = review.pendingClaudeAccountId;
    if (pending !== undefined && canonicalAccountId(pending) !== target) {
      await dropPending(review.id);
    }
    if (
      choice === "none" ||
      review.state !== "live" ||
      review.claudeAccountId === undefined ||
      canonicalAccountId(review.claudeAccountId) === target
    ) {
      continue;
    }
    const ref = { cardId: review.id, sessionId: reviewKey(review.id) };
    if (
      inFlight.has(`start:${review.id}`) ||
      inFlight.has(`run:${review.id}`)
    ) {
      result.skipped.push({ ...ref, reason: "busy" });
      continue;
    }
    try {
      const outcome = await holdReviewLocks(review.id, () =>
        switchReview(review.id, target, choice),
      );
      if (outcome === "moved") result.moved.push(ref);
      else if (outcome === "queued") result.queued.push(ref);
      else if (outcome === "busy")
        result.skipped.push({ ...ref, reason: "busy" });
    } catch (err) {
      console.warn(
        `[pr-review] account switch of ${review.id} failed: ${(err as Error).message}`,
      );
      result.skipped.push({ ...ref, reason: "error" });
    }
  }
  const { moved, queued } = result;
  if (moved.length + queued.length > 0) {
    await boardRepository
      .recordAccountEvent(
        "account_moved",
        `${moved.length} reviews moved to ${await accountLabel(target)}, ${queued.length} queued, header switch`,
      )
      .catch(() => undefined);
  }
  return result;
}

/**
 * Build the stream launch of a review on the model of its chat or of its last run.
 *
 * @remarks The CLI budget is what is left of the last run's cap, because the CLI counts the spend of
 * one process and a process can start in the middle of a run. A capped run gets no process even with
 * cap left by Dispatch's count, since the CLI's own count stopped it. A picked account that can no
 * longer run refuses the launch instead of a silent fall back to another account.
 */
async function reviewStreamLaunch(
  id: string,
  resumeId?: string,
): Promise<StreamLaunch> {
  const session = await applyPendingAtLaunch(await getReview(id));
  const run = lastRun(session);
  if (!run) throw new NotFoundError("unknown-run");
  const budgetUsd = run.capUsd - run.costUsd;
  if (run.status === "capped" || budgetUsd <= 0) {
    throw new ConflictError("cap-reached", {
      message: `This run reached its $${run.capUsd.toFixed(2)} spend cap. Raise the cap or run the review again.`,
    });
  }
  if (session.claudeAccountId !== undefined) {
    await assertUsableAccount(session.claudeAccountId, true);
  }
  const accountId = session.claudeAccountId ?? getActiveAccountId();
  const launch = await prReviewTools.launch({
    reviewId: id,
    cwd: session.worktreePath,
    model: session.modelChoice?.model ?? run.model,
    effort: session.modelChoice?.effort ?? run.effort,
    resumeId,
    budgetUsd,
    contextDirs: (session.extraWorktrees ?? []).map((e) => e.worktreePath),
    accountId,
  });
  return { ...launch, accountId: canonicalAccountId(accountId) };
}

export const reviewStreamPort: StreamOwnerPort = {
  find(id) {
    const s = known.get(id);
    if (s?.runtime !== "stream" || s.state === "stopped") return undefined;
    return {
      cost: s.cost,
      contextMax: s.contextMax,
      modelChoice: s.modelChoice,
      claudeSessionId: s.claudeSessionId,
      terminal: false,
      turnLost: false,
      endedNotice:
        lastRun(s)?.error === LOST_RUN_ERROR ? LOST_RUN_ERROR : undefined,
    };
  },
  isStarting: (id) => known.get(id)?.state === "starting",
  setState: async (id, _key, state) => {
    if (state === "usage_limit_wait") limitedReviews.add(id);
    else limitedReviews.delete(id);
    try {
      await reviewTurnState(id, state);
    } finally {
      if (TURN_END.has(state)) await applyQueuedAccount(id);
    }
  },
  setContextMax: (id, _key, contextMax) =>
    updateSession(id, (s) => ({ ...s, contextMax })),
  addCost: (id, _key, delta, contextMax) =>
    addReviewCost(id, delta, contextMax),
  setModelChoice: (id, _key, choice) =>
    updateSession(id, (s) => ({
      ...s,
      modelChoice: { ...s.modelChoice, ...choice },
    })),
  setClaudeSessionId: (id, _key, claudeSessionId) =>
    updateSession(id, (s) => ({ ...s, claudeSessionId })),
  budgetEnded: (id) => capReview(id),
  usage: (id, _key, frame) => onReviewUsage(id, frame),
  exited: (id, _key, midTurn) => {
    clearLiveTurn(id);
    return failExitedRun(id, midTurn);
  },
  launch: (id, _key, resumeId) => reviewStreamLaunch(id, resumeId),
};

setStreamOwner("review", reviewStreamPort);

const shownFiles = new Map<string, KeptFile>();

setTranscriptOwner("review", (key) => {
  const id = key.slice("review:".length);
  const session = known.get(id);
  if (session?.runtime !== "stream") return undefined;
  const root = insideReviews(session.id, "claude-config");
  return {
    live: session.state !== "stopped",
    locate: async () => ({
      contextMax: session.contextMax,
      ...keepLastFile(
        shownFiles,
        session.id,
        await getProvider(DEFAULT_PROVIDER_ID).history.resolvePath({
          configDir: root,
          cwd: session.worktreePath,
          claudeSessionId: session.claudeSessionId,
          exact: true,
        }),
        session.claudeSessionId ?? null,
      ),
      cwd: session.worktreePath,
      root,
    }),
  };
});

/**
 * Move a review that runs in tmux to the stream: its tmux session ends and the chat starts a new
 * conversation.
 *
 * @remarks The tmux conversation has no stored claude id, so it cannot resume. The new stream cost
 * starts at zero, so the last run's cost base becomes minus its cost so far, which keeps its count.
 */
async function leaveTmux(session: PrReviewSession): Promise<ReviewRun> {
  await doneStopTools.kill(session.tmuxSession);
  if (session.tmuxSession) prReviewTools.killTtyd(session.tmuxSession);
  const moved = await updateSession(session.id, (s) => ({
    ...s,
    tmuxSession: undefined,
    runtime: "stream",
    cost: 0,
  }));
  const run = lastRun(moved);
  if (!run) throw new NotFoundError("unknown-run");
  await updateRun(session.id, run.id, (r) => {
    r.costAtStartUsd = -r.costUsd;
  });
  return run;
}

/**
 * Send one message to the review's chat; a review that runs in tmux moves to the stream first.
 */
async function sendToReview(
  session: PrReviewSession,
  text: string,
): Promise<void> {
  const key = reviewKey(session.id);
  if (session.runtime === "stream") {
    await prReviewTools.sendStream(session.id, key, text, true);
    return;
  }
  const run = await leaveTmux(session);
  await prReviewTools.sendStream(
    session.id,
    key,
    `This review continues from an earlier session. Its findings are in ${run.findingsPath}. Read them first.\n\n${text}`,
    true,
  );
}

const REVIEW_COMMAND_ROOT = "";

/** A review whose session runs on the stream, or the typed 409 `no-stream-session`. */
async function streamReview(id: string): Promise<PrReviewSession> {
  const session = await getReview(id);
  if (session.runtime !== "stream") {
    throw new ConflictError("no-stream-session");
  }
  return session;
}

/** The stream session id and transcript key of a review whose session runs on the stream. */
export async function reviewChatKey(id: string): Promise<string> {
  await streamReview(id);
  return reviewKey(id);
}

/**
 * The slash commands of a review chat, from the user folder only.
 *
 * @remarks The worktree holds the files of the pull request, so its `.claude` folder is untrusted.
 * The input check of `sendReviewInput` scans the same folder, so a listed command and an accepted command match.
 */
export async function reviewCommands(id: string): Promise<CommandItem[]> {
  await streamReview(id);
  return chatCommands(REVIEW_COMMAND_ROOT);
}

/**
 * Send one chat message of the person to the review, with its attachments saved in the worktree.
 *
 * @remarks It holds the Run again lock, so a message never starts a child while Run again moves the
 * worktree, and the new run still starts its child with the full cap.
 */
export async function sendReviewInput(
  id: string,
  text: string,
  uploads: SessionAttachmentUpload[],
): Promise<InputResult> {
  return once(
    `run:${id}`,
    "run-in-progress",
    "Wait until the new run starts.",
    async () => {
      const session = await streamReview(id);
      const key = reviewKey(id);
      return streamSendInput(
        {
          ownerId: id,
          sessionId: key,
          root: session.worktreePath,
          commandRoot: REVIEW_COMMAND_ROOT,
        },
        text,
        uploads,
        () => {
          if (streamStatus(id, key).requests.length > 0) {
            throw new ConflictError("session-state-refused", {
              reason: "Claude asked a question; answer it first",
            });
          }
        },
      );
    },
  );
}

/**
 * The model state the review chat composer shows: the live child, the chat choice, else the last run.
 *
 * @remarks With no live child the options are the list a child on the review's account reported, so
 * a move shows the models of the new account before its first launch. The account default shows as
 * no model, since no list offers it as an option.
 */
export async function reviewModelState(id: string): Promise<SessionModelState> {
  const session = await streamReview(id);
  const run = lastRun(session);
  const note = modelNote(reviewKey(id));
  const model = session.modelChoice?.model ?? run?.model ?? null;
  return {
    ...streamSessionModelState(
      reviewKey(id),
      {
        model: model === ACCOUNT_DEFAULT_MODEL ? null : model,
        effort: session.modelChoice?.effort ?? run?.effort ?? null,
      },
      modelTools.accountModelList(effectiveAccount(session)),
    ),
    ...(note !== undefined && { note }),
  };
}

/** Apply a model or effort choice to the review chat, or keep it for the next launch. */
export async function setReviewModel(
  id: string,
  choice: SessionModelChoice,
): Promise<SessionModelResult> {
  const state = await reviewModelState(id);
  const result = await setOwnerStreamModel(id, reviewKey(id), state, choice);
  setModelNote(reviewKey(id), undefined);
  return result;
}

const watchers = new Map<
  string,
  { watcher: FSWatcher; timer?: NodeJS.Timeout }
>();

/** Close the findings watch of a session and clear its pending read; an id with no watch does nothing. */
export function stopRunWatch(id: string): void {
  const entry = watchers.get(id);
  if (!entry) return;
  entry.watcher.close();
  clearTimeout(entry.timer);
  watchers.delete(id);
}

/**
 * Read a regular file that is not a link, or answer null.
 *
 * @remarks The sandboxed session writes the findings file and can make it a link or a FIFO; the
 * server reads it outside the sandbox, so following a link would hand a home file to the run record.
 */
async function readOwnFile(file: string): Promise<string | null> {
  const handle = await fsp
    .open(
      file,
      fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK,
    )
    .catch(() => null);
  if (handle === null) return null;
  try {
    if (!(await handle.stat()).isFile()) return null;
    return await handle.readFile("utf8");
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

type FindingsRead =
  | {
      ok: true;
      status: "running" | "done";
      findings: ReviewFinding[];
      reReview?: { verdicts: ThreadVerdict[]; due: ReadonlySet<string> };
    }
  | { ok: false; error: string };

const reReviewFileSchema = z.object({
  threads: z.array(z.object({ id: z.string() })),
  ranges: z.record(z.string(), z.array(z.string())),
  changedFiles: z.array(z.string()),
});

/** Parse JSON text, or answer undefined when it is not JSON. */
function jsonOrUndefined(text: string | null): unknown {
  try {
    return text === null ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Parse the findings file of a run with the parser of the run kind.
 *
 * @remarks A re-review run checks its file against the due threads, the ranges and the changed
 * files that Dispatch wrote in `re-review.json` when the run started.
 */
async function parseRunFile(
  id: string,
  runId: string,
  text: string,
): Promise<FindingsRead> {
  const session = known.get(id) ?? (await getReview(id));
  if (session.runs.find((r) => r.id === runId)?.kind !== "re-review") {
    const parsed = parseFindingsFile(text);
    if (!parsed.ok) return parsed;
    return {
      ok: true,
      status: parsed.file.status,
      findings: parsed.file.findings,
    };
  }
  const context = reReviewFileSchema.safeParse(
    jsonOrUndefined(await readOwnFile(reviewFile(id, runId, "re-review.json"))),
  );
  if (!context.success) {
    return { ok: false, error: "re-review.json is missing or not valid" };
  }
  const due = new Set(context.data.threads.map((t) => t.id));
  const parsed = parseReReviewFile(text, {
    threadIds: due,
    ranges: new Map(
      Object.entries(context.data.ranges).map(([threadId, shas]) => [
        threadId,
        new Set(shas),
      ]),
    ),
    changedFiles: new Set(context.data.changedFiles),
  });
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    status: parsed.file.status,
    findings: parsed.file.findings,
    reReview: { verdicts: parsed.file.verdicts, due },
  };
}

/**
 * Read the findings file of a run into its record; an invalid file keeps the last valid list.
 *
 * @remarks A re-review keeps the verdicts it carried for the threads that were not due, because
 * the session sees and answers only the due threads.
 */
async function readFindings(id: string, runId: string): Promise<void> {
  const text = await readOwnFile(reviewFile(id, runId, "findings.json"));
  if (text === null) return;
  const parsed = await parseRunFile(id, runId, text).catch(
    (err: unknown): FindingsRead => ({
      ok: false,
      error: (err as Error).message,
    }),
  );
  await updateRun(id, runId, (run) => {
    if (!parsed.ok) {
      run.findingsError = parsed.error;
      return;
    }
    run.findings = parsed.findings;
    if (parsed.reReview) {
      const { verdicts, due } = parsed.reReview;
      run.verdicts = [
        ...(run.verdicts ?? []).filter((v) => !due.has(v.threadId)),
        ...verdicts,
      ];
    }
    delete run.findingsError;
    if (
      parsed.status === "done" &&
      (run.status === "running" ||
        run.status === "capped" ||
        run.status === "waiting")
    ) {
      run.status = "done";
      run.finishedAt = new Date().toISOString();
    }
  }).catch((err: unknown) => {
    console.warn(`[pr-review] findings read failed: ${(err as Error).message}`);
  });
}

/** Watch the folder of the session's current run; a new watch replaces the old one. */
function watchRun(id: string, runId: string): void {
  stopRunWatch(id);
  try {
    const entry: { watcher: FSWatcher; timer?: NodeJS.Timeout } = {
      watcher: watch(reviewRunDir(id, runId), { persistent: false }, () => {
        clearTimeout(entry.timer);
        entry.timer = setTimeout(() => void readFindings(id, runId), 300);
      }),
    };
    watchers.set(id, entry);
  } catch (err) {
    console.warn(`[pr-review] watch failed: ${(err as Error).message}`);
  }
}

/** The prompt lines that name the base branch, the merge base and the run warnings. */
function baseLines(run: ReviewRun, base: string | null): string[] {
  const lines = [
    base === null
      ? "Base branch: unknown"
      : `Base branch: ${base} (ref ${run.baseRef ?? "none on this machine"})`,
  ];
  if (run.mergeBase) {
    lines.push(
      `Merge base: ${run.mergeBase}`,
      `Review the changes of git diff ${run.mergeBase}..HEAD, not a diff with the tip of the base branch.`,
    );
  } else {
    lines.push("Merge base: none");
  }
  for (const warning of run.warnings ?? []) lines.push(`Warning: ${warning}`);
  return lines;
}

/** The prompt lines that list the context worktrees of a review, or none. */
function contextWorktreeLines(session: PrReviewSession): string[] {
  const extras = session.extraWorktrees ?? [];
  if (extras.length === 0) return [];
  return [
    "Context worktrees, each at the base branch of another repository, to read only:",
    ...extras.map(
      (e) =>
        `- ${e.worktreePath} (repository ${e.repoPath}, ref ${e.baseRef ?? "its current HEAD"})`,
    ),
  ];
}

/** The kickoff block that replaces `{extra}` in the review playbook. */
function contextBlock(
  session: PrReviewSession,
  run: ReviewRun,
  contextPath: string,
  base: string | null,
): string {
  return [
    "## Review context",
    `Repository: ${session.owner}/${session.repo}`,
    `Pull request: #${session.number}`,
    `Head commit: ${run.headSha}`,
    ...baseLines(run, base),
    `Author: ${session.author}`,
    `Your own pull request: ${session.isMine ? "yes" : "no"}`,
    `Worktree: ${session.worktreePath}`,
    ...contextWorktreeLines(session),
    `Context file: ${contextPath} (it also holds the review comments already on GitHub)`,
    `Findings file: ${run.findingsPath}`,
    "",
    "Write the findings file as JSON in this format. Rewrite the whole file each time it changes:",
    `{"version":1,"headSha":"${run.headSha}","status":"running","summary":"optional text","findings":[{"id":"f1","file":"src/a.ts","line":12,"severity":"blocker","comment":"text for the author","reason":"why it is a problem","state":"open"}]}`,
    "severity is blocker, should-fix or nit. line is a line of the file at the head commit. id holds only letters, digits, dots, underscores, colons and hyphens. Keep the id of a finding when you rewrite the file.",
    "",
    "Rules:",
    session.extraWorktrees?.length
      ? "1. Work only in the review worktree. Only read the context worktrees, never change them."
      : "1. Work only in this worktree.",
    "2. Never run git checkout, git switch, git stash or git reset in another directory.",
    "3. Never post to GitHub.",
    '4. Set status to "done" in the findings file when you finish.',
  ].join("\n");
}

/** Write the context file of a run and answer its path. */
async function writeContext(
  session: PrReviewSession,
  run: ReviewRun,
  base: string | null,
): Promise<string> {
  await writeRunFile(session.id, run.id, "context.json", {
    repo: `${session.owner}/${session.repo}`,
    number: session.number,
    headSha: run.headSha,
    base,
    baseRef: run.baseRef ?? null,
    mergeBase: run.mergeBase ?? null,
    warnings: run.warnings ?? [],
    author: session.author,
    isMine: session.isMine,
    worktreePath: session.worktreePath,
    contextWorktrees: session.extraWorktrees ?? [],
    findingsPath: run.findingsPath,
    reviewComments: await prReviewTools.reviewComments(
      session.owner,
      session.repo,
      session.number,
    ),
  });
  return reviewFile(session.id, run.id, "context.json");
}

export const FORCE_PUSH_WARNING =
  "The reviewed commit is gone after a force push. Compared with the base branch.";

const TRUNCATED_WARNING =
  "This pull request has more than 300 open review threads. The re-review checks the 300 with the newest comments.";

interface PreviousVerdict {
  verdict: ThreadVerdict;
  edit?: ThreadVerdictKind;
}

interface ReReviewScope {
  threads: ReReviewThread[];
  due: ReReviewThread[];
  raw: ReadonlyMap<string, RawReviewThread>;
  checks: ReadonlyMap<string, ThreadCheck>;
  previous: ReadonlyMap<string, PreviousVerdict>;
  skippedResolved: number;
  truncated: boolean;
  lastHead?: string;
}

/**
 * The verdict and the user verdict of each thread from the latest finished re-review that gave it one.
 *
 * @remarks It counts the same runs as `lastChecks`, so a carried verdict always belongs to the last
 * check of its thread.
 */
function previousVerdicts(
  runs: readonly ReviewRun[],
): Map<string, PreviousVerdict> {
  const found = new Map<string, PreviousVerdict>();
  const ordered = runs
    .filter(
      (r) =>
        r.kind === "re-review" &&
        (r.status === "done" || r.status === "capped"),
    )
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
  for (const run of ordered) {
    for (const verdict of run.verdicts ?? []) {
      const edit = run.verdictEdits?.[verdict.threadId];
      found.set(verdict.threadId, edit ? { verdict, edit } : { verdict });
    }
  }
  return found;
}

/**
 * The threads that need a check at `head`.
 *
 * @throws ConflictError `nothing-to-re-review` when no thread and no body item is due, so no run and
 * no model message is made.
 */
function dueThreads(
  scope: Pick<ReReviewScope, "threads" | "checks">,
  head: string,
): ReReviewThread[] {
  if (scope.threads.length === 0) {
    throw new ConflictError("nothing-to-re-review", {
      message:
        "This pull request has no open review threads. Nothing to re-review.",
    });
  }
  const due = scope.threads.filter((t) =>
    isDue(t, scope.checks.get(t.id), head),
  );
  if (due.length === 0) {
    throw new ConflictError("nothing-to-re-review", {
      message:
        "No new commits or comments since the last check. Nothing to re-review.",
    });
  }
  return due;
}

/**
 * Read the open review threads and the body items of a pull request and find the due ones at `head`.
 *
 * @remarks It reads GitHub only, so a refusal costs no git work and no session write.
 */
async function reReviewScope(
  target: Pick<PrReviewSession, "owner" | "repo" | "number" | "posts" | "runs">,
  login: string,
  head: string,
): Promise<ReReviewScope> {
  const read = await prReviewTools.reviewThreads(
    target.owner,
    target.repo,
    target.number,
  );
  const open = toReReviewThreads(read.threads, { login, posts: target.posts });
  const scope = {
    threads: [...open.threads, ...bodyItems(target.posts, target.runs)],
    raw: new Map(read.threads.map((t) => [t.id, t])),
    checks: lastChecks(target.runs),
    previous: previousVerdicts(target.runs),
    skippedResolved: open.skippedResolved,
    truncated: read.truncated || open.truncated,
    lastHead: target.runs.at(-1)?.headSha,
  };
  return { ...scope, due: dueThreads(scope, head) };
}

/**
 * The run fields of a new re-review: the thread snapshot, and the verdicts of the threads that are not due.
 *
 * @remarks A thread that is not due has no new commit and no new comment since its last check, so
 * its last verdict and the verdict of the user still hold.
 */
function reReviewFields(
  scope: ReReviewScope,
): Pick<
  ReviewRun,
  "kind" | "threads" | "skippedResolved" | "verdicts" | "verdictEdits"
> {
  const due = new Set(scope.due.map((t) => t.id));
  const verdicts: ThreadVerdict[] = [];
  const verdictEdits: Record<string, ThreadVerdictKind> = {};
  for (const thread of scope.threads) {
    const previous = due.has(thread.id)
      ? undefined
      : scope.previous.get(thread.id);
    if (!previous) continue;
    verdicts.push(previous.verdict);
    if (previous.edit) verdictEdits[thread.id] = previous.edit;
  }
  return {
    kind: "re-review",
    threads: scope.threads,
    skippedResolved: scope.skippedResolved,
    verdicts,
    verdictEdits,
  };
}

/**
 * True when `sha` is in the worktree, after one fetch when it is not, and is an ancestor of `head`.
 *
 * @remarks A force push can remove the commit from the remote or move the branch off it, and both
 * mean the reviewed lines are not in the history of the head.
 */
async function inHistory(
  dir: string,
  sha: string,
  head: string,
): Promise<boolean> {
  const present =
    (await prReviewTools.commitExists(dir, sha)) ||
    (await prReviewTools.fetchCommit(dir, sha));
  return present && prReviewTools.isAncestor(dir, sha, head);
}

interface DiffPlan {
  due: ReReviewThread[];
  ranges: Record<string, string[]>;
  newBase: string;
  changedFiles: string[];
  warnings: string[];
}

/**
 * The diff base and the commit range of each due thread, the base for new problems and its changed files.
 *
 * @remarks A diff base that is not in the history of the head falls back to the merge base of the
 * pull request with a warning. Each sha is checked once, because many threads share a diff base.
 * With no earlier run, the oldest diff base is the one with the longest range.
 */
async function planDiffs(
  dir: string,
  head: string,
  mergeBase: string | null,
  due: readonly ReReviewThread[],
  lastHead: string | undefined,
): Promise<DiffPlan> {
  const history = new Map<string, Promise<boolean>>();
  const rangeOf = new Map<string, Promise<string[]>>();
  const memo = <T>(
    map: Map<string, Promise<T>>,
    key: string,
    fn: () => Promise<T>,
  ) => {
    const hit = map.get(key);
    if (hit) return hit;
    const next = fn();
    map.set(key, next);
    return next;
  };
  const baseOf = async (sha: string) =>
    (await memo(history, sha, () => inHistory(dir, sha, head)))
      ? { base: sha, gone: false }
      : { base: mergeBase ?? sha, gone: true };
  const range = (base: string) =>
    memo(rangeOf, base, () => prReviewTools.revList(dir, base, head));
  const checked: ReReviewThread[] = [];
  const ranges: Record<string, string[]> = {};
  for (const thread of due) {
    const { base, gone } = await baseOf(thread.diffBase);
    checked.push(
      gone
        ? { ...thread, diffBase: base, warning: FORCE_PUSH_WARNING }
        : thread,
    );
    ranges[thread.id] = await range(base);
  }
  const warnings: string[] = [];
  let newBase = head;
  if (lastHead !== undefined) {
    const last = await baseOf(lastHead);
    newBase = last.base;
    if (last.gone) warnings.push(FORCE_PUSH_WARNING);
  } else {
    let longest = -1;
    for (const thread of checked) {
      const size = ranges[thread.id].length;
      if (size > longest) {
        longest = size;
        newBase = thread.diffBase;
      }
    }
  }
  return {
    due: checked,
    ranges,
    newBase,
    changedFiles: await prReviewTools.changedFiles(dir, newBase, head),
    warnings,
  };
}

/** The comments of one thread for the context file: the first and the newest of a GitHub thread, or the text of a body item. */
function contextComments(
  thread: ReReviewThread,
  raw: RawReviewThread | undefined,
): { author: string; body: string; createdAt: string }[] {
  if (!raw) {
    return [
      {
        author: thread.author,
        body: thread.firstComment,
        createdAt: thread.lastCommentAt,
      },
    ];
  }
  return trimComments(raw.comments).map((c) => ({
    author: c.author,
    body: c.body,
    createdAt: c.createdAt,
  }));
}

/**
 * Check the diff bases in the worktree at the run head, write `re-review.json` and answer the kickoff.
 *
 * @remarks The comments of other people go in the context file only, so the kickoff names the file
 * and holds no comment text.
 */
async function prepareReReview(
  session: PrReviewSession,
  run: ReviewRun,
  scope: ReReviewScope,
): Promise<string> {
  const plan = await planDiffs(
    session.worktreePath,
    run.headSha,
    run.mergeBase ?? null,
    scope.due,
    scope.lastHead,
  );
  const checked = new Map(plan.due.map((t) => [t.id, t]));
  const threads = scope.threads.map((t) => checked.get(t.id) ?? t);
  const warnings = [
    ...(run.warnings ?? []),
    ...plan.warnings,
    ...(scope.truncated ? [TRUNCATED_WARNING] : []),
  ];
  run.threads = threads;
  run.warnings = warnings;
  await updateRun(session.id, run.id, (r) => {
    r.threads = threads;
    r.warnings = warnings;
  });
  await writeRunFile(session.id, run.id, "re-review.json", {
    version: 1,
    repo: `${session.owner}/${session.repo}`,
    number: session.number,
    headSha: run.headSha,
    newBase: plan.newBase,
    worktreePath: session.worktreePath,
    findingsPath: run.findingsPath,
    warnings,
    changedFiles: plan.changedFiles,
    ranges: plan.ranges,
    threads: plan.due.map((t) => {
      const raw = scope.raw.get(t.id);
      const previous = scope.previous.get(t.id);
      return {
        id: t.id,
        origin: t.origin,
        author: t.author,
        path: t.path,
        line: t.line,
        originalLine: raw?.originalLine ?? t.line,
        outdated: t.outdated,
        diffBase: t.diffBase,
        lastCheck: scope.checks.get(t.id)?.head ?? null,
        previousVerdict: previous?.edit ?? previous?.verdict.verdict ?? null,
        ...(t.warning ? { warning: t.warning } : {}),
        comments: contextComments(t, raw),
      };
    }),
  });
  return buildReReviewPrompt(
    {
      repo: `${session.owner}/${session.repo}`,
      number: session.number,
      headSha: run.headSha,
      newBase: plan.newBase,
      contextPath: reviewFile(session.id, run.id, "re-review.json"),
      outputPath: run.findingsPath,
      threadCount: plan.due.length,
      changedFiles: plan.changedFiles,
    },
    { inline: false },
  );
}

function newRun(
  sessionId: string,
  fields: Pick<
    ReviewRun,
    | "headSha"
    | "playbook"
    | "model"
    | "effort"
    | "capUsd"
    | "costAtStartUsd"
    | "previousRunId"
    | "baseRef"
    | "mergeBase"
    | "warnings"
    | "kind"
    | "threads"
    | "skippedResolved"
    | "verdicts"
    | "verdictEdits"
  > & { startedAt?: string },
): ReviewRun {
  const id = newId();
  return {
    ...fields,
    id,
    status: "starting",
    startedAt: fields.startedAt ?? new Date().toISOString(),
    costUsd: 0,
    findingsPath: reviewFile(sessionId, id, "findings.json"),
    findings: [],
    dismissed: [],
    edits: {},
  };
}

/** True when the stored session is stopped, so a launch in flight ends without a kickoff. */
async function isStopped(id: string): Promise<boolean> {
  const session = await readReviewSession(id);
  return session !== null && remember(session).state === "stopped";
}

/** True when a newer start added a run after `runId`, so the launch of `runId` must not touch the session. */
async function replaced(id: string, runId: string): Promise<boolean> {
  const session = await readReviewSession(id);
  return session !== null && session.runs.at(-1)?.id !== runId;
}

/**
 * Fetch the base of each context repository and add its detached worktree next to the review worktree.
 *
 * @remarks The planned worktrees are stored on the session before any is made, so stop, the sweep
 * and a failed launch remove each one that exists. A repository with no base ref gets its current
 * `HEAD`, and a worktree that git cannot add is left out, each with a warning, so the run never fails for it.
 */
async function addContextWorktrees(
  session: PrReviewSession,
  run: ReviewRun,
  extras: readonly ReviewExtraRepo[],
): Promise<void> {
  if (extras.length === 0) return;
  const dir = `${session.worktreePath}-context`;
  const planned: ReviewExtraWorktree[] = [];
  const gitRefs = new Map<string, string>();
  const warnings = [...(run.warnings ?? [])];
  for (const extra of extras) {
    const name = path.basename(extra.path);
    const base = await resolveBase(extra.path, extra.base);
    warnings.push(...base.warnings.map((w) => `${name}: ${w}`));
    if (base.baseRef === null) {
      warnings.push(`${name}: the context worktree shows its current HEAD.`);
    }
    if (base.gitRef !== null) gitRefs.set(extra.path, base.gitRef);
    planned.push({
      repoPath: extra.path,
      worktreePath: path.join(dir, name),
      base: extra.base,
      baseRef: base.baseRef,
    });
  }
  session.extraWorktrees = planned;
  run.warnings = warnings;
  await updateSession(session.id, (s) => ({ ...s, extraWorktrees: planned }));
  await updateRun(session.id, run.id, (r) => {
    r.warnings = warnings;
  });
  const added: ReviewExtraWorktree[] = [];
  for (const extra of planned) {
    try {
      await prReviewTools.addContextWorktree(
        extra.repoPath,
        extra.worktreePath,
        gitRefs.get(extra.repoPath) ?? "HEAD",
      );
      added.push(extra);
    } catch {
      await prReviewTools.removeContextWorktrees({ extraWorktrees: [extra] });
      warnings.push(
        `${path.basename(extra.repoPath)}: git could not add the context worktree, so the review runs without it.`,
      );
    }
  }
  if (added.length === planned.length) return;
  session.extraWorktrees = added;
  run.warnings = warnings;
  await updateSession(session.id, (s) => ({ ...s, extraWorktrees: added }));
  await updateRun(session.id, run.id, (r) => {
    r.warnings = warnings;
  });
}

/** The context repositories of a session, as a start asks for them. */
function extrasOf(session: PrReviewSession): ReviewExtraRepo[] {
  return (session.extraWorktrees ?? []).map((e) => ({
    path: e.repoPath,
    base: e.base,
  }));
}

/**
 * Wait for memory, check out the head and the context worktrees, start claude and send the kickoff of a first run.
 *
 * @remarks A first run that is a re-review sends the re-review kickoff and not the playbook.
 */
async function launch(
  session: PrReviewSession,
  run: ReviewRun,
  input: {
    boardKey: BoardKey;
    playbookBody: string;
    prBase: string;
    extras: readonly ReviewExtraRepo[];
    reReview?: ReReviewScope;
  },
): Promise<void> {
  const { boardKey, playbookBody, prBase } = input;
  const key = reviewKey(session.id);
  const ended = async () =>
    (await isStopped(session.id)) || (await replaced(session.id, run.id));
  try {
    const memory = await prReviewTools.waitForMemory(boardKey);
    if (!memory.ok) throw new Error(memory.reason);
    if (await ended()) return;
    const base = await resolveBase(session.repoPath, prBase);
    run.headSha = await prReviewTools.prepareWorktree(session);
    if (await ended()) return;
    Object.assign(run, await reviewMergeBase(session.worktreePath, base));
    await updateRun(session.id, run.id, (r) => {
      r.headSha = run.headSha;
      r.baseRef = run.baseRef;
      r.mergeBase = run.mergeBase;
      r.warnings = run.warnings;
    });
    await addContextWorktrees(session, run, input.extras);
    if (await ended()) return;
    const kickoff = input.reReview
      ? await prepareReReview(session, run, input.reReview)
      : substitutePlaybookBody(
          playbookBody,
          contextBlock(
            session,
            run,
            await writeContext(session, run, base.base),
            base.base,
          ),
        );
    const streamLaunch = await reviewStreamLaunch(session.id);
    if (await ended()) return;
    watchRun(session.id, run.id);
    await prReviewTools.startStream(session.id, key, streamLaunch, kickoff);
    await updateRun(session.id, run.id, (r) => {
      if (r.status === "starting") r.status = "running";
    });
    await updateSession(session.id, (s) => {
      if (s.state === "starting") s.state = "live";
    });
    if (await ended()) await prReviewTools.stopStream(key);
  } catch (err) {
    if (await replaced(session.id, run.id).catch(() => false)) return;
    stopRunWatch(session.id);
    await prReviewTools.stopStream(key).catch(() => {});
    await prReviewTools.removeContextWorktrees(session).catch(() => {});
    if (await isStopped(session.id).catch(() => false)) return;
    const detail = err instanceof HttpError ? err.details?.message : undefined;
    const message =
      (err as { stderr?: string }).stderr ||
      (typeof detail === "string" ? detail : String(err));
    await updateRun(session.id, run.id, (r) => {
      r.status = "failed";
      r.error = message.slice(0, 2000);
      r.finishedAt = new Date().toISOString();
    }).catch(() => {});
    await updateSession(session.id, (s) => {
      s.state = "stopped";
    }).catch(() => {});
  }
}

/**
 * Start a review session on a pull request and answer it while claude starts in the background.
 *
 * @remarks No card is made. The session starts as the playbook says and nothing else: Dispatch adds
 * the context block and the file rules only. With `mode: "re-review"` the first run is a re-review,
 * which uses no playbook and refuses with `nothing-to-re-review` before any session write.
 */
export async function startReview(
  req: StartReviewRequest,
): Promise<PrReviewSession> {
  if (
    !isRepoPart(req.owner) ||
    !isRepoPart(req.repo) ||
    !isPrNumber(req.number)
  ) {
    throw new ValidationError("invalid-pull-request");
  }
  const id = prReviewSessionId(req.owner, req.repo, req.number);
  return once(
    `start:${id}`,
    "review-running",
    "A review session for this pull request is already starting.",
    () => start(id, req),
  );
}

/**
 * The worktree folder of a review, always a direct child of the sessions folder.
 *
 * @remarks The name comes from the request. CodeQL accepts a resolved path with a `startsWith`
 * check as the proof that it stays inside the sessions folder, and not the slug regex.
 */
export function reviewWorktreePath(
  workspaceRoot: string,
  req: Pick<StartReviewRequest, "owner" | "repo" | "number">,
): string {
  const root = path.resolve(workspaceRoot);
  const resolved = path.resolve(
    root,
    prReviewWorktreeName(req.owner, req.repo, req.number),
  );
  if (!resolved.startsWith(root + path.sep)) {
    throw new ValidationError("invalid-pull-request");
  }
  return resolved;
}

/**
 * The account a start pins: the start pick, else the last chat pick, queued or stored.
 *
 * @remarks It reads the record at write time, so a pick that landed while the start ran is kept. A
 * queued pick is newer than the stored one, so it wins.
 */
async function startAccount(
  id: string,
  req: StartReviewRequest,
): Promise<string | undefined> {
  if (req.accountId !== undefined) return canonicalAccountId(req.accountId);
  const fresh = await readReviewSession(id);
  return fresh?.pendingClaudeAccountId ?? fresh?.claudeAccountId;
}

async function start(
  id: string,
  req: StartReviewRequest,
): Promise<PrReviewSession> {
  const existing = await readReviewSession(id);
  if (existing && existing.state !== "stopped") {
    throw new ConflictError("review-running", {
      message: "A review session for this pull request is already running.",
    });
  }
  const reReviewing = req.mode === "re-review";
  const playbook = reReviewing
    ? undefined
    : (await prReviewTools.loadPlaybooks()).find(
        (p) => p.name === req.playbook && p.review !== undefined,
      );
  if (!reReviewing && !playbook) {
    throw new ValidationError("unknown-playbook");
  }
  if (req.accountId !== undefined) await assertUsableAccount(req.accountId);
  prReviewTools.assertSandboxAvailable();
  const pr = await prReviewTools.prState(req.owner, req.repo, req.number);
  if (pr.state !== "open") {
    await resolvePrItem(req.owner, req.repo, req.number, pr.state);
    throw notOpen(pr.state);
  }
  const login = await prReviewTools.login();
  const isMine =
    login !== "" && login.toLowerCase() === pr.author.toLowerCase();
  if (
    playbook &&
    playbook.review !== "both" &&
    playbook.review !== (isMine ? "own" : "colleague")
  ) {
    throw new ValidationError("playbook-case");
  }
  const startedAt = new Date().toISOString();
  const scope = reReviewing
    ? await reReviewScope(
        {
          owner: req.owner,
          repo: req.repo,
          number: req.number,
          posts: existing?.posts ?? [],
          runs: existing?.runs ?? [],
        },
        login,
        pr.headSha,
      )
    : undefined;
  const clone = await resolveClone(req);
  if (!clone.workspaceRoot) {
    throw new ConflictError("no-workspace-root", {
      message: "The board of this repository has no sessions folder.",
    });
  }
  const worktreePath = reviewWorktreePath(clone.workspaceRoot, req);
  const extras = await resolveExtras(req, clone);
  await keepClone(req.owner, req.repo, clone.path);
  if (
    existing &&
    (existing.repoPath !== clone.path || existing.worktreePath !== worktreePath)
  ) {
    await prReviewTools.removeWorktree(existing);
  } else if (existing) {
    await prReviewTools.removeContextWorktrees(existing);
  }
  const session: PrReviewSession = {
    id,
    owner: req.owner,
    repo: req.repo,
    number: req.number,
    author: pr.author,
    isMine,
    repoPath: clone.path,
    worktreePath,
    runtime: "stream",
    state: "starting",
    latestHeadSha: pr.headSha,
    runs: existing?.runs ?? [],
    posts: existing?.posts ?? [],
  };
  const run = newRun(id, {
    headSha: pr.headSha,
    playbook: playbook?.name ?? req.playbook,
    model: req.model,
    effort: req.effort,
    capUsd: req.capUsd,
    costAtStartUsd: 0,
    ...(scope ? { ...reReviewFields(scope), startedAt } : {}),
  });
  await serial(id, async () => {
    session.claudeAccountId = await startAccount(id, req);
    await writeReviewSession(session);
    await createReviewRun(id, run);
  });
  session.runs = [...session.runs, run];
  remember(session);
  setModelNote(reviewKey(id), undefined);
  void launch(session, run, {
    boardKey: clone.boardKey,
    playbookBody: playbook?.body ?? "",
    prBase: pr.base,
    extras,
    reReview: scope,
  });
  return session;
}

/**
 * The context repositories of a start, each a repository under a workspace folder of the clone's board.
 *
 * @remarks Each answer path is the discovered path, so the request string never reaches git. The
 * clone itself is refused, by git common dir, because its review worktree already holds it.
 */
async function resolveExtras(
  req: StartReviewRequest,
  clone: BoardClone,
): Promise<ReviewExtraRepo[]> {
  const asked = req.extraRepos ?? [];
  if (asked.length === 0) return [];
  const known = await prReviewTools.boardRepos(clone.boardKey);
  const cloneDir = await prReviewTools.gitCommonDir(clone.path);
  const names = new Set<string>();
  const extras: ReviewExtraRepo[] = [];
  for (const extra of asked) {
    if (!isBaseBranch(extra.base)) {
      throw new ValidationError("invalid-extra-base", {
        message: `The base branch ${extra.base} of ${path.basename(expandPath(extra.path))} is not a valid branch name.`,
      });
    }
    const wanted = expandPath(extra.path);
    const found = known.find((r) => r.path === wanted);
    const foundDir = found
      ? await prReviewTools.gitCommonDir(found.path)
      : null;
    if (!found || foundDir === null || foundDir === cloneDir) {
      throw new ValidationError("unknown-extra-repo", {
        message: `${wanted} is not another repository in a workspace folder of this board.`,
      });
    }
    const name = path.basename(found.path);
    if (names.has(name)) {
      throw new ValidationError("duplicate-extra-repo", {
        message: `Two context repositories have the folder name ${name}. Add only one of them.`,
      });
    }
    names.add(name);
    extras.push({ path: found.path, base: extra.base });
  }
  return extras;
}

/** The kept clone when it is still a clone, else the only clone, else null. */
function selectedClone(
  clones: readonly BoardClone[],
  kept: string | undefined,
): string | null {
  if (kept !== undefined && clones.some((c) => c.path === kept)) return kept;
  return clones.length === 1 ? (clones[0]?.path ?? null) : null;
}

async function clonesOf(
  owner: string,
  repo: string,
): Promise<{ clones: BoardClone[]; selected: string | null }> {
  const clones = await prReviewTools.findClones(`${owner}/${repo}`);
  const kept = (await readCloneChoices())[`${owner}/${repo}`.toLowerCase()];
  return { clones, selected: selectedClone(clones, kept) };
}

/** Keep `clonePath` as the clone a review of `owner/repo` uses, after every earlier keep settled. */
function keepClone(
  owner: string,
  repo: string,
  clonePath: string,
): Promise<void> {
  return serial("clones", () =>
    writeCloneChoice(`${owner}/${repo}`, clonePath),
  );
}

/** The local clones of a GitHub repository on the boards and the one a review uses. */
export async function listClones(
  owner: string,
  repo: string,
): Promise<ReviewClones> {
  const { clones, selected } = await clonesOf(owner, repo);
  return {
    clones: clones.map((c) => ({ path: c.path, boardKey: c.boardKey })),
    selected,
  };
}

/**
 * The clone a review starts in: the one the request names, else the kept or only clone.
 *
 * @remarks The answer is the list entry, so the request string never reaches git.
 */
async function resolveClone(req: StartReviewRequest): Promise<BoardClone> {
  const { clones, selected } = await clonesOf(req.owner, req.repo);
  if (clones.length === 0) {
    throw new ConflictError("no-local-clone", {
      message: `No board folder holds a clone of ${req.owner}/${req.repo}.`,
    });
  }
  const wanted =
    req.clonePath === undefined ? selected : expandPath(req.clonePath);
  if (wanted === null) {
    throw new ConflictError("clone-choice-needed", {
      message: `${clones.length} local clones of ${req.owner}/${req.repo} exist. Choose the clone to review in.`,
    });
  }
  const clone = clones.find((c) => c.path === wanted);
  if (!clone) {
    throw new ValidationError("unknown-clone", {
      message: `This folder is not a clone of ${req.owner}/${req.repo} on a board. Choose a clone from the list.`,
    });
  }
  return clone;
}

function notOpen(state: "merged" | "closed"): ConflictError {
  return new ConflictError("pr-not-open", {
    message: `The pull request is ${state}.`,
  });
}

/**
 * Mark the list row of a pull request done once the server learns it is not open.
 *
 * @remarks The poller would do it too, but it removes nothing on a truncated pull or during its
 * rate limit backoff. A failed write only logs, so it never hides the refusal that called it.
 */
async function resolvePrItem(
  owner: string,
  repo: string,
  number: number,
  state: "merged" | "closed",
): Promise<void> {
  await prReviewTools
    .resolvePrItem(owner, repo, number, state)
    .catch((err: unknown) => {
      console.warn(
        `[pr-review] list row resolve failed for ${owner}/${repo}#${number}: ${(err as Error).message}`,
      );
    });
}

function assertLive(session: PrReviewSession): void {
  const reason = session.stoppedReason;
  if (reason === "merged" || reason === "closed") throw notOpen(reason);
  if (session.state !== "live") {
    throw new ConflictError("session-not-live", {
      message: "The review session is not running.",
    });
  }
}

/**
 * Refuse with `pr-not-open` and stop the session when its pull request merged or closed.
 *
 * @remarks Run again and Recheck read the state first, so they never start between the merge and
 * the next 60 second review tick.
 */
async function assertPrOpen(
  session: PrReviewSession,
): Promise<Awaited<ReturnType<typeof prReviewTools.prState>>> {
  const pr = await prReviewTools.prState(
    session.owner,
    session.repo,
    session.number,
  );
  if (pr.state === "open") return pr;
  await stopReview(session.id, pr.state);
  throw notOpen(pr.state);
}

/**
 * Run the review again on the current pull request head in the same session.
 *
 * @remarks The worktree and the context worktrees move only while no run is active, so claude never
 * reads files that change under it. The session marks each finding of the previous run open or fixed.
 */
export function runAgain(id: string): Promise<PrReviewSession> {
  return once(
    `run:${id}`,
    "run-in-progress",
    "Wait until the current run finishes.",
    () => nextRun(id),
  );
}

/** The last run of a live session that no run or turn holds, or the typed refusal. */
function idleLastRun(session: PrReviewSession): ReviewRun {
  assertLive(session);
  const previous = lastRun(session);
  if (!previous) throw new NotFoundError("unknown-run");
  if (ACTIVE.has(previous.status)) {
    throw new ConflictError("run-in-progress", {
      message: "Wait until the current run finishes.",
    });
  }
  if (prReviewTools.streamBusy(reviewKey(session.id))) {
    throw new ConflictError("turn-running", {
      message: "Wait until Claude finishes its answer.",
    });
  }
  return previous;
}

/** Mark a new run failed with the error that stopped its start. */
async function failRun(id: string, runId: string, err: unknown): Promise<void> {
  await updateRun(id, runId, (r) => {
    r.status = "failed";
    r.error = String(err).slice(0, 2000);
    r.finishedAt = new Date().toISOString();
  });
}

async function nextRun(id: string): Promise<PrReviewSession> {
  const session = await getReview(id);
  const previous = idleLastRun(session);
  const pr = await assertPrOpen(session);
  const base = await resolveBase(session.repoPath, pr.base);
  const sha = await prReviewTools.updateWorktree(
    session.worktreePath,
    session.number,
  );
  const run = newRun(id, {
    ...(await reviewMergeBase(session.worktreePath, base)),
    headSha: sha,
    previousRunId: previous.id,
    playbook: previous.playbook,
    model: previous.model,
    effort: previous.effort,
    capUsd: previous.capUsd,
    costAtStartUsd: session.cost ?? 0,
  });
  await updateSession(id, (s) => {
    s.latestHeadSha = sha;
  });
  await createReviewRun(id, run);
  try {
    await prReviewTools.removeContextWorktrees(session);
    await addContextWorktrees(session, run, extrasOf(session));
    const contextPath = await writeContext(session, run, base.base);
    watchRun(id, run.id);
    await prReviewTools.stopStream(reviewKey(id));
    await sendToReview(
      session,
      [
        sha === previous.headSha
          ? "Review this pull request again."
          : "Review this pull request again. It has new commits.",
        `Previous head commit: ${previous.headSha}`,
        `New head commit: ${sha}. This worktree has it checked out.`,
        ...baseLines(run, base.base),
        `Previous findings file: ${previous.findingsPath}`,
        `New findings file: ${run.findingsPath}`,
        `Context file: ${contextPath}`,
        `Write the new findings file in the same format with headSha ${sha}. Keep the id of each previous finding and set its state to "open" when it still applies or "fixed" when the new commits fixed it. Add new findings with new ids.`,
        'Set status to "done" in the new findings file when you finish.',
      ].join("\n"),
    );
  } catch (err: unknown) {
    await failRun(id, run.id, err);
    throw err;
  }
  await updateRun(id, run.id, (r) => {
    if (r.status === "starting") r.status = "running";
  });
  return getReview(id);
}

/**
 * Check each open review thread and body item against the commits after it, in the same session.
 *
 * @remarks The due check reads GitHub only and runs before the worktree moves, so a refusal makes
 * no run and sends no message. The run starts at the time before the thread read, so a comment that
 * comes during the git work makes its thread due again.
 */
export function reReview(id: string): Promise<PrReviewSession> {
  return once(
    `run:${id}`,
    "run-in-progress",
    "Wait until the current run finishes.",
    () => nextReReview(id),
  );
}

async function nextReReview(id: string): Promise<PrReviewSession> {
  const session = await getReview(id);
  const previous = idleLastRun(session);
  const pr = await assertPrOpen(session);
  const startedAt = new Date().toISOString();
  const found = await reReviewScope(
    session,
    await prReviewTools.login(),
    pr.headSha,
  );
  const base = await resolveBase(session.repoPath, pr.base);
  const sha = await prReviewTools.updateWorktree(
    session.worktreePath,
    session.number,
  );
  const scope =
    sha === pr.headSha ? found : { ...found, due: dueThreads(found, sha) };
  const run = newRun(id, {
    ...(await reviewMergeBase(session.worktreePath, base)),
    headSha: sha,
    previousRunId: previous.id,
    playbook: previous.playbook,
    model: previous.model,
    effort: previous.effort,
    capUsd: previous.capUsd,
    costAtStartUsd: session.cost ?? 0,
    ...reReviewFields(scope),
    startedAt,
  });
  await updateSession(id, (s) => {
    s.latestHeadSha = sha;
  });
  await createReviewRun(id, run);
  try {
    const kickoff = await prepareReReview(session, run, scope);
    watchRun(id, run.id);
    await prReviewTools.stopStream(reviewKey(id));
    await sendToReview(session, kickoff);
  } catch (err: unknown) {
    await failRun(id, run.id, err);
    throw err;
  }
  await updateRun(id, run.id, (r) => {
    if (r.status === "starting") r.status = "running";
  });
  return getReview(id);
}

/**
 * Set or clear the verdict of the user for one thread of a re-review run.
 *
 * @remarks A verdict of the user needs no proof, because it is the word of the user.
 */
export function setThreadVerdict(
  id: string,
  runId: string,
  threadId: string,
  verdict: ThreadVerdictKind | null,
): Promise<PrReviewSession> {
  return updateRun(id, runId, (run) => {
    if (!run.threads?.some((t) => t.id === threadId)) {
      throw new NotFoundError("unknown-thread");
    }
    const edits = Object.fromEntries(
      Object.entries(run.verdictEdits ?? {}).filter(
        ([key]) => key !== threadId,
      ),
    );
    run.verdictEdits =
      verdict === null ? edits : { ...edits, [threadId]: verdict };
  });
}

function findingOf(run: ReviewRun, findingId: string) {
  const finding = run.findings.find((f) => f.id === findingId);
  if (!finding) throw new NotFoundError("unknown-finding");
  return finding;
}

/**
 * Ask the session to read the code of one finding of the last run again and keep, change or remove it.
 *
 * @remarks It holds the `run:` lock of Run again, so the worktree never moves under the recheck.
 */
export function recheckFinding(
  id: string,
  runId: string,
  findingId: string,
): Promise<void> {
  return once(
    `run:${id}`,
    "run-in-progress",
    "Wait until the new run starts.",
    async () => {
      const session = await getReview(id);
      assertLive(session);
      const run = findRun(session, runId);
      if (lastRun(session)?.id !== run.id) {
        throw new ConflictError("stale-run", {
          message: "A newer run of this review exists. Recheck its findings.",
        });
      }
      const finding = findingOf(run, findingId);
      await assertPrOpen(session);
      await sendToReview(
        session,
        `Read the code of finding ${finding.id} at ${finding.file}:${finding.line} again at head commit ${run.headSha}. Then keep, change or remove that finding in ${run.findingsPath}. Keep the other findings as they are.`,
      );
    },
  );
}

/**
 * Store one decision for each given finding of a run: keep, dismiss or none.
 *
 * @remarks One write moves each finding out of the kept and the dismissed list and into the list
 * of its decision, so a finding is never kept and dismissed at once.
 */
export function decideFindings(
  id: string,
  runId: string,
  req: DecideFindingsRequest,
): Promise<PrReviewSession> {
  return updateRun(id, runId, (run) => {
    for (const findingId of req.findingIds) findingOf(run, findingId);
    const ids = new Set(req.findingIds);
    const kept = (run.kept ?? []).filter((k) => !ids.has(k));
    const dismissed = run.dismissed.filter((d) => !ids.has(d));
    run.kept = req.decision === "keep" ? [...kept, ...ids] : kept;
    run.dismissed =
      req.decision === "dismiss" ? [...dismissed, ...ids] : dismissed;
  });
}

/** Mark one finding dismissed or not; a dismissed finding is never posted. */
export function dismissFinding(
  id: string,
  runId: string,
  findingId: string,
  dismissed: boolean,
): Promise<PrReviewSession> {
  return decideFindings(id, runId, {
    findingIds: [findingId],
    decision: dismissed ? "dismiss" : "none",
  });
}

/**
 * The code of each finding of a run, cut from the pull request diff.
 *
 * @remarks GitHub serves the diff of the current head only, so after new commits every code is
 * unknown rather than lines of another commit.
 */
export async function findingCodes(
  id: string,
  runId: string,
): Promise<FindingCodes> {
  const session = await getReview(id);
  const run = findRun(session, runId);
  const { owner, repo, number } = session;
  const [pr, files] = await Promise.all([
    prReviewTools.prState(owner, repo, number),
    prReviewTools.prFiles(owner, repo, number),
  ]);
  const headMatches = pr.headSha === run.headSha;
  return {
    headSha: run.headSha,
    headMatches,
    codes: Object.fromEntries(
      run.findings.map((f) => [
        f.id,
        headMatches ? findingCode(f, files) : { kind: "unknown" as const },
      ]),
    ),
  };
}

/** Store the user's own text of one finding's comment and keep the finding, in one write. */
export function editFindingComment(
  id: string,
  runId: string,
  findingId: string,
  comment: string,
): Promise<PrReviewSession> {
  return updateRun(id, runId, (run) => {
    findingOf(run, findingId);
    run.edits = { ...run.edits, [findingId]: comment };
    run.dismissed = run.dismissed.filter((d) => d !== findingId);
    run.kept = [...(run.kept ?? []).filter((k) => k !== findingId), findingId];
  });
}

/**
 * Raise the spend cap of the current run, and continue it when the cap stopped it.
 *
 * @remarks The CLI budget is fixed when a process starts, so the live child stops and the next send
 * resumes the conversation with the new amount. It holds the `run:` lock, so Run again or a chat
 * send never runs between its checks and the stop.
 */
export function setCap(id: string, capUsd: number): Promise<PrReviewSession> {
  return once(
    `run:${id}`,
    "run-in-progress",
    "Wait until the new run starts.",
    () => raiseCap(id, capUsd),
  );
}

async function raiseCap(id: string, capUsd: number): Promise<PrReviewSession> {
  const session = await getReview(id);
  const run = lastRun(session);
  if (!run) throw new NotFoundError("unknown-run");
  if (capUsd <= run.costUsd) {
    throw new ValidationError("cap-below-cost", {
      message: `Set a cap above the run cost of $${run.costUsd.toFixed(2)}.`,
    });
  }
  const key = reviewKey(id);
  if (prReviewTools.streamBusy(key)) {
    throw new ConflictError("turn-running", {
      message: "Wait until Claude finishes its answer.",
    });
  }
  await updateRun(id, run.id, (r) => {
    r.capUsd = capUsd;
  });
  await prReviewTools.stopStream(key);
  if (run.status === "capped" && session.state === "live") {
    await updateRun(id, run.id, (r) => {
      if (r.status === "capped") r.status = "running";
    });
    await sendToReview(session, "Continue the review where you stopped.").catch(
      async (err: unknown) => {
        await updateRun(id, run.id, (r) => {
          if (r.status === "running") r.status = "capped";
        });
        throw err;
      },
    );
  }
  return getReview(id);
}

/** Split the chosen findings of a run into inline and body against the current pull request. */
export async function previewPost(
  id: string,
  req: PostReviewRequest,
): Promise<PostPreview> {
  const session = await getReview(id);
  const run = findRun(session, req.runId);
  const chosen = req.findingIds.map((findingId) => {
    const finding = findingOf(run, findingId);
    if (run.dismissed.includes(findingId)) {
      throw new ValidationError("dismissed-finding");
    }
    return {
      findingId,
      file: finding.file,
      line: finding.line,
      comment: Object.hasOwn(run.edits, findingId)
        ? run.edits[findingId]
        : finding.comment,
    };
  });
  const { owner, repo, number } = session;
  const pr = await prReviewTools.prState(owner, repo, number);
  const files = await prReviewTools.prFiles(owner, repo, number);
  return {
    headSha: pr.headSha,
    headMatches: pr.headSha === run.headSha,
    prOpen: pr.state === "open",
    ...splitFindings(chosen, files),
  };
}

const confirming = new Map<string, Promise<ReviewPost>>();

/**
 * Post the chosen findings of a run as one COMMENT or APPROVE review and save the post.
 *
 * @remarks A request with the confirm id of an earlier or running post answers that post, so a
 * double click or a retry of one confirm posts once. A closed pull request or a moved head refuses
 * with 409 before anything reaches GitHub.
 */
export function postFindings(
  id: string,
  req: PostReviewRequest,
): Promise<ReviewPost> {
  const { confirmId } = req;
  if (!confirmId) return postOnce(id, req);
  const key = `${id}:${confirmId}`;
  const pending = confirming.get(key);
  if (pending) return pending;
  const result = getReview(id).then(
    (session) =>
      session.posts.find((p) => p.confirmId === confirmId) ?? postOnce(id, req),
  );
  confirming.set(key, result);
  result.finally(() => confirming.delete(key)).catch(() => {});
  return result;
}

/** Post to GitHub and save the post, refusing while another post of the session runs. */
function postOnce(id: string, req: PostReviewRequest): Promise<ReviewPost> {
  return once(
    `post:${id}`,
    "post-in-progress",
    "A post of this review is already in progress.",
    async () => {
      const event = req.event ?? "COMMENT";
      const current = await getReview(id);
      const runPosts = current.posts.filter((p) => p.runId === req.runId);
      if (event === "COMMENT" && req.findingIds.length === 0) {
        throw new ValidationError("empty-review");
      }
      if (event === "APPROVE") {
        const run = findRun(current, req.runId);
        if (run.status !== "done" || lastRun(current) !== run) {
          throw new ConflictError("run-not-finished", {
            message:
              "The review did not finish. Run it again before you approve.",
          });
        }
        if (current.isMine) {
          throw new ConflictError("approve-own", {
            message: "GitHub does not let you approve your own pull request.",
          });
        }
        if (runPosts.some((p) => p.event === "APPROVE")) {
          throw new ConflictError("already-approved", {
            message: "This run already approved the pull request.",
          });
        }
      }
      const posted = new Set(
        runPosts.flatMap((p) => [...p.inlineFindingIds, ...p.bodyFindingIds]),
      );
      if (req.findingIds.some((f) => posted.has(f))) {
        throw new ConflictError("already-posted", {
          message:
            "Some of these findings are already on GitHub. Reload the review and post the rest.",
        });
      }
      const preview = await previewPost(id, req);
      await assertPostable(id, preview);
      const payload = buildReviewPayload(
        preview.headSha,
        preview,
        req.summary,
        event,
      );
      if (
        event === "COMMENT" &&
        payload.comments.length === 0 &&
        payload.body === ""
      ) {
        throw new ValidationError("empty-review");
      }
      const session = await getReview(id);
      const answer = await prReviewTools.postReview(
        session.owner,
        session.repo,
        session.number,
        payload,
      );
      const post: ReviewPost = {
        id: newId(),
        runId: req.runId,
        headSha: preview.headSha,
        postedAt: new Date().toISOString(),
        reviewUrl: answer.url,
        ...reviewIdOf(answer),
        inlineFindingIds: preview.inline.map((f) => f.findingId),
        bodyFindingIds: preview.body.map((f) => f.findingId),
        body: payload.body,
        event,
        ...(req.confirmId ? { confirmId: req.confirmId } : {}),
      };
      await writeReviewPost(id, post);
      return post;
    },
  );
}

/**
 * The `reviewId` field of a post from the answer of GitHub, or no field.
 *
 * @remarks The adapter answers 0 when GitHub sends no id, and a stored id stops the thread origin
 * from reading the id from the review URL, so 0 is not stored.
 */
function reviewIdOf(answer: { id?: number }): { reviewId?: number } {
  return answer.id !== undefined && answer.id > 0
    ? { reviewId: answer.id }
    : {};
}

/** Refuse with `pr-not-open` or `head-moved` before anything reaches GitHub. */
async function assertPostable(id: string, preview: PostPreview): Promise<void> {
  if (!preview.prOpen) {
    const session = await getReview(id);
    const { owner, repo, number } = session;
    if (session.state !== "stopped") await assertPrOpen(session);
    else {
      const { state } = await prReviewTools.prState(owner, repo, number);
      if (state !== "open") await resolvePrItem(owner, repo, number, state);
    }
    throw new ConflictError("pr-not-open", {
      message: "The pull request is no longer open.",
    });
  }
  if (!preview.headMatches) {
    throw new ConflictError("head-moved", {
      message:
        "The pull request has new commits since this run. Run the review again.",
    });
  }
}

/**
 * Post the replies and the review of a re-review run: one reply for each chosen thread, then one review.
 *
 * @remarks Each reply is saved right after GitHub accepts it, and a retry skips each saved thread,
 * so no thread gets a second reply. On the first failed reply it stops and answers the thread ids
 * it did not post. It reads the head again after the replies, so a push during the replies never
 * gets a review or an Approve of the old head.
 */
export function postReReview(
  id: string,
  req: ReReviewPostRequest,
): Promise<ReReviewPostResult> {
  return once(
    `post:${id}`,
    "post-in-progress",
    "A post of this review is already in progress.",
    () => postReReviewHeld(id, req),
  );
}

/** The run of a re-review post after the run guards, or the typed refusal. */
function postableReReviewRun(
  session: PrReviewSession,
  runId: string,
): ReviewRun {
  const run = findRun(session, runId);
  if (run.kind !== "re-review") {
    throw new ValidationError("not-re-review", {
      message: "This run is not a re-review.",
    });
  }
  if (lastRun(session) !== run) {
    throw new ConflictError("stale-run", {
      message: "A newer run of this review exists. Post from that run.",
    });
  }
  if (run.status !== "done") {
    throw new ConflictError("run-not-finished", {
      message: "The re-review did not finish. Run it again before you post.",
    });
  }
  return run;
}

/**
 * Refuse an Approve that GitHub or the re-review rule does not allow.
 *
 * @remarks The severities are those of each finding the user kept or posts now, so a kept blocker
 * from an earlier post of the run still blocks.
 */
function assertReReviewApprove(
  session: PrReviewSession,
  run: ReviewRun,
  findingIds: readonly string[],
): void {
  if (session.isMine) {
    throw new ConflictError("approve-own", {
      message: "GitHub does not let you approve your own pull request.",
    });
  }
  if (session.posts.some((p) => p.runId === run.id && p.event === "APPROVE")) {
    throw new ConflictError("already-approved", {
      message: "This run already approved the pull request.",
    });
  }
  const kept = new Set([...(run.kept ?? []), ...findingIds]);
  const block = reReviewApproveBlock({
    threads: run.threads ?? [],
    verdicts: run.verdicts ?? [],
    edits: run.verdictEdits ?? {},
    keptNewSeverities: run.findings
      .filter((f) => kept.has(f.id) && !run.dismissed.includes(f.id))
      .map((f) => f.severity),
  });
  if (block !== null) {
    throw new ConflictError("approve-blocked", { message: block });
  }
}

async function postReReviewHeld(
  id: string,
  req: ReReviewPostRequest,
): Promise<ReReviewPostResult> {
  const session = await getReview(id);
  const run = postableReReviewRun(session, req.runId);
  const threads = new Map((run.threads ?? []).map((t) => [t.id, t]));
  const replies = req.replies.map((reply) => {
    const thread = threads.get(reply.threadId);
    if (!thread) throw new NotFoundError("unknown-thread");
    if (thread.firstCommentId === null) {
      throw new ValidationError("no-thread-to-reply", {
        message:
          "A body item has no GitHub thread. Put its answer in the summary.",
      });
    }
    return { ...reply, commentId: thread.firstCommentId };
  });
  const runPosts = session.posts.filter((p) => p.runId === run.id);
  const replied = new Set(runPosts.flatMap((p) => p.replyThreadIds ?? []));
  const posted = new Set(
    runPosts.flatMap((p) => [...p.inlineFindingIds, ...p.bodyFindingIds]),
  );
  if (req.findingIds.some((f) => posted.has(f))) {
    throw new ConflictError("already-posted", {
      message:
        "Some of these findings are already on GitHub. Reload the review and post the rest.",
    });
  }
  if (req.event === "APPROVE") {
    assertReReviewApprove(session, run, req.findingIds);
  }
  const toSend = replies.filter((r) => !replied.has(r.threadId));
  const withReview =
    req.findingIds.length > 0 ||
    (req.summary ?? "").trim() !== "" ||
    req.event === "APPROVE";
  if (toSend.length === 0 && !withReview) {
    if (replies.length > 0) {
      throw new ConflictError("already-posted", {
        message: "These replies are already on GitHub.",
      });
    }
    throw new ValidationError("empty-review");
  }
  const preview = await previewPost(id, {
    runId: run.id,
    findingIds: req.findingIds,
  });
  await assertPostable(id, preview);
  const event = req.event ?? "COMMENT";
  const payload = buildReviewPayload(
    preview.headSha,
    preview,
    req.summary,
    event,
  );
  if (
    toSend.length === 0 &&
    payload.comments.length === 0 &&
    event === "COMMENT" &&
    runPosts.some((p) => p.reviewUrl !== "" && p.body === payload.body)
  ) {
    throw new ConflictError("already-posted", {
      message: "This summary is already on GitHub.",
    });
  }
  const { owner, repo, number } = session;
  let post: ReviewPost | null = null;
  const save = async (fields: Partial<ReviewPost>): Promise<ReviewPost> => {
    const next: ReviewPost = {
      ...(post ?? {
        id: newId(),
        runId: run.id,
        headSha: preview.headSha,
        postedAt: new Date().toISOString(),
        reviewUrl: "",
        inlineFindingIds: [],
        bodyFindingIds: [],
        body: "",
      }),
      ...fields,
    };
    await writeReviewPost(id, next);
    post = next;
    return next;
  };
  const done: string[] = [];
  for (const [index, reply] of toSend.entries()) {
    try {
      await prReviewTools.postThreadReply(
        owner,
        repo,
        number,
        reply.commentId,
        reply.body,
      );
    } catch (err: unknown) {
      return {
        post,
        failed: toSend.slice(index).map((r) => r.threadId),
        error: (err as Error).message,
      };
    }
    done.push(reply.threadId);
    await save({ replyThreadIds: [...done] });
  }
  if (!withReview) return { post, failed: [] };
  let answer: Awaited<ReturnType<typeof prReviewTools.postReview>>;
  try {
    const now = await prReviewTools.prState(owner, repo, number);
    if (now.state !== "open" || now.headSha !== run.headSha) {
      const error = now.state !== "open" ? "pr-not-open" : "head-moved";
      return { post, failed: [], error };
    }
    answer = await prReviewTools.postReview(owner, repo, number, payload);
  } catch (err: unknown) {
    if (done.length === 0) throw err;
    return { post, failed: [], error: (err as Error).message };
  }
  const saved = await save({
    reviewUrl: answer.url,
    ...reviewIdOf(answer),
    inlineFindingIds: preview.inline.map((f) => f.findingId),
    bodyFindingIds: preview.body.map((f) => f.findingId),
    body: payload.body,
    event,
  });
  return { post: saved, failed: [] };
}

type StopReason = NonNullable<PrReviewSession["stoppedReason"]>;

const PR_ENDED = new Set<StopReason>(["merged", "closed"]);

const stopping = new Map<
  string,
  { reason: StopReason; promise: Promise<PrReviewSession> }
>();

/**
 * Stop a review session once, however many callers ask for it at the same time.
 *
 * @remarks A second stop joins the stop that runs, except that a merged or closed stop runs after a
 * user or lost stop, so the session records why the pull request ended and its worktree goes.
 */
export function stopReview(
  id: string,
  reason: StopReason,
): Promise<PrReviewSession> {
  const running = stopping.get(id);
  if (running && (PR_ENDED.has(running.reason) || !PR_ENDED.has(reason))) {
    return running.promise;
  }
  const promise: Promise<PrReviewSession> = (
    running?.promise.catch(() => {}) ?? Promise.resolve()
  )
    .then(() => stopHeld(id, reason))
    .finally(() => {
      if (stopping.get(id)?.promise === promise) stopping.delete(id);
    });
  stopping.set(id, { reason, promise });
  return promise;
}

/**
 * Stop a review session: its processes end and its runs stop.
 *
 * @remarks The worktree stays for a user stop so the next start reuses it; it is removed only when
 * the pull request merged or closed.
 */
async function stopHeld(
  id: string,
  reason: StopReason,
): Promise<PrReviewSession> {
  const session = await getReview(id);
  stopRunWatch(id);
  clearLiveTurn(id);
  await prReviewTools.stopStream(reviewKey(id));
  const pids = await doneStopTools.find(
    session.worktreePath,
    session.tmuxSession ?? "",
  );
  await doneStopTools.kill(session.tmuxSession);
  if (session.tmuxSession) prReviewTools.killTtyd(session.tmuxSession);
  await doneStopTools.terminate(pids);
  if (reason === "merged" || reason === "closed") {
    await resolvePrItem(session.owner, session.repo, session.number, reason);
    await prReviewTools.removeWorktree(session);
  }
  for (const run of session.runs.filter((r) => OPEN_RUN.has(r.status))) {
    await updateRun(id, run.id, (r) => {
      if (!OPEN_RUN.has(r.status)) return;
      r.status = "stopped";
      r.finishedAt = new Date().toISOString();
    });
  }
  return updateSession(id, (s) => {
    s.state = "stopped";
    s.stoppedReason = reason;
  });
}

/** Mark a session whose tmux session is gone, or whose launch was cut short, as stopped with reason lost. */
async function markLost(session: PrReviewSession): Promise<void> {
  stopRunWatch(session.id);
  await doneStopTools.kill(session.tmuxSession).catch(() => {});
  if (session.tmuxSession) prReviewTools.killTtyd(session.tmuxSession);
  for (const run of session.runs.filter((r) => OPEN_RUN.has(r.status))) {
    await updateRun(session.id, run.id, (r) => {
      if (OPEN_RUN.has(r.status)) r.status = "stopped";
    });
  }
  await updateSession(session.id, (s) => {
    s.state = "stopped";
    s.stoppedReason = "lost";
  });
}

/**
 * Fail the last run of a stream review when its claude child is gone, so Run again works.
 *
 * @remarks `statuses` is the run states to check: at boot no launch is in flight, so a `starting`
 * run is lost too; the tick checks `running` only, because a send in flight keeps its run `starting`.
 */
async function failLostRun(
  session: PrReviewSession,
  statuses: readonly ReviewRun["status"][],
): Promise<void> {
  const run = lastRun(session);
  if (!run || !statuses.includes(run.status)) return;
  if (prReviewTools.streamAlive(reviewKey(session.id))) return;
  await updateRun(session.id, run.id, (r) => {
    if (!statuses.includes(r.status)) return;
    r.status = "failed";
    r.error = LOST_RUN_ERROR;
    r.finishedAt = new Date().toISOString();
  });
}

interface TranscriptLine {
  type?: unknown;
  timestamp?: unknown;
  isMeta?: unknown;
  message?: {
    id?: unknown;
    model?: unknown;
    content?: unknown;
    usage?: unknown;
  };
}

/** The parsed JSON objects of a JSONL text; a line that is not a JSON object is left out. */
function transcriptLines(jsonl: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  for (const text of jsonl.split("\n")) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null) {
        lines.push(parsed);
      }
    } catch {
      continue;
    }
  }
  return lines;
}

/** The time of the last prompt the person wrote up to `now`; a user line that holds only tool results is not one. */
function lastPromptAt(lines: readonly TranscriptLine[], now: number): number {
  let at = 0;
  for (const line of lines) {
    const content = line.message?.content;
    const prompt =
      typeof content === "string" ||
      (Array.isArray(content) &&
        content.some(
          (block) =>
            (block as { type?: unknown } | null)?.type !== "tool_result",
        ));
    const time = Date.parse(String(line.timestamp));
    if (line.type === "user" && line.isMeta !== true && prompt && time <= now) {
      at = Math.max(at, time);
    }
  }
  return at;
}

/**
 * The usage cost of the assistant messages written after `since` and up to `now`, one per message id.
 *
 * @remarks The sandboxed session can write its transcript, so a message whose usage is not a plain
 * object of valid token counts is left out instead of failing the whole turn. A line stamped after
 * `now` is left out, because the marker stamped at `now` would let every later boot count it again.
 */
function transcriptCostSince(
  lines: readonly TranscriptLine[],
  since: number,
  now: number,
): number {
  const costs = new Map<string, number>();
  for (const line of lines) {
    const message = line.message;
    const usage = message?.usage;
    const time = Date.parse(String(line.timestamp));
    if (
      line.type !== "assistant" ||
      typeof message?.id !== "string" ||
      typeof usage !== "object" ||
      usage === null ||
      Array.isArray(usage) ||
      !(time > since && time <= now)
    ) {
      continue;
    }
    const cost = usageCostUsd(
      String(message.model),
      usage as Record<string, unknown>,
    );
    if (cost === null) costs.delete(message.id);
    else costs.set(message.id, cost);
  }
  return [...costs.values()].reduce((sum, cost) => sum + cost, 0);
}

const TRANSCRIPT_MAX_BYTES = 64 * 1024 * 1024;

/**
 * Read one transcript file that the review session may have written.
 *
 * @remarks The session can write its config dir, so a link, a file outside that dir or one over
 * {@link TRANSCRIPT_MAX_BYTES} is refused instead of read at each boot.
 */
async function readSessionFile(file: string, root: string): Promise<string> {
  const stat = await fsp.lstat(file);
  if (
    !stat.isFile() ||
    !(await getProvider(DEFAULT_PROVIDER_ID).history.isInsideRoot(file, root))
  ) {
    throw new Error(`${file} is not a plain file inside the review config`);
  }
  if (stat.size > TRANSCRIPT_MAX_BYTES) {
    throw new Error(`${file} is over ${String(TRANSCRIPT_MAX_BYTES)} bytes`);
  }
  return fsp.readFile(file, "utf8");
}

/** The lines of a review transcript and of its subagent transcripts; a subagent file that cannot be read is skipped with a warning. */
async function readReviewTranscript(
  file: string,
  root: string,
): Promise<{ main: TranscriptLine[]; subagents: TranscriptLine[] }> {
  const main = transcriptLines(await readSessionFile(file, root));
  const dir = path.join(file.slice(0, -".jsonl".length), "subagents");
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const subagents: TranscriptLine[] = [];
  for (const name of names.filter((n) => n.endsWith(".jsonl"))) {
    try {
      subagents.push(
        ...transcriptLines(await readSessionFile(path.join(dir, name), root)),
      );
    } catch (err: unknown) {
      console.warn(
        `[pr-review] subagent transcript skipped: ${(err as Error).message}`,
      );
    }
  }
  return { main, subagents };
}

/**
 * Add to the last run the transcript cost of the turn that a server restart cut off.
 *
 * @remarks That turn's result frame never arrived, so {@link addReviewCost} never counted it. The
 * amount lowers the run's cost base instead of raising `session.cost`, which stays the CLI total
 * that a resumed child counts from. The marker is stamped before the run cost, so a crash between
 * the two writes loses the turn instead of counting it twice.
 */
async function recountLostTurn(session: PrReviewSession): Promise<void> {
  const run = lastRun(session);
  if (!run) return;
  if (
    session.costCountedAt === undefined &&
    !ACTIVE.has(run.status) &&
    (session.cost ?? 0) > 0
  ) {
    return;
  }
  if (prReviewTools.streamAlive(reviewKey(session.id))) return;
  const root = insideReviews(session.id, "claude-config");
  const file = await getProvider(DEFAULT_PROVIDER_ID).history.resolvePath({
    configDir: root,
    cwd: session.worktreePath,
    claudeSessionId: session.claudeSessionId,
    exact: true,
  });
  let transcript: Awaited<ReturnType<typeof readReviewTranscript>>;
  try {
    if (file === null) throw new Error("no transcript file");
    transcript = await readReviewTranscript(file, root);
  } catch (err: unknown) {
    console.warn(
      `[pr-review] lost turn cost of ${session.id} not counted: ${(err as Error).message}`,
    );
    return;
  }
  const now = Date.now();
  const since = Math.max(
    Date.parse(run.startedAt),
    Date.parse(session.costCountedAt ?? "") || 0,
    lastPromptAt(transcript.main, now),
  );
  const amount = transcriptCostSince(
    [...transcript.main, ...transcript.subagents],
    since,
    now,
  );
  await updateSession(session.id, (s) => ({
    ...s,
    costCountedAt: new Date(now).toISOString(),
  }));
  if (Number.isFinite(amount) && amount > 0) {
    await updateRun(session.id, run.id, (r) => {
      r.costAtStartUsd -= amount;
      r.costUsd += amount;
    });
  }
}

/**
 * Settle the review sessions at boot: a lost tmux session or a launch cut short becomes stopped,
 * and a live one gets its findings watch back.
 */
export async function resumeReviewsAtBoot(): Promise<void> {
  for (const session of await listReviews()) {
    if (session.state === "stopped") continue;
    const run = lastRun(session);
    const stream = session.runtime === "stream";
    if (
      session.state === "starting" ||
      (!stream && !(await prReviewTools.hasSession(session.tmuxSession ?? "")))
    ) {
      await markLost(session);
    } else if (run) {
      watchRun(session.id, run.id);
      await readFindings(session.id, run.id);
      if (stream) {
        await recountLostTurn(await getReview(session.id)).catch(
          (err: unknown) =>
            console.warn(
              `[pr-review] lost turn recount of ${session.id} failed: ${(err as Error).message}`,
            ),
        );
        await failLostRun(await getReview(session.id), ACTIVE_RUN);
      }
    }
  }
}

/** Read the run cost from the pane of a tmux review and stop the turn once at the cap. */
async function applyCap(session: PrReviewSession): Promise<void> {
  const run = lastRun(session);
  if (run?.status !== "running" || !session.tmuxSession) return;
  const cost = await paneCost(session.tmuxSession);
  if (cost === null) return;
  const runCost = Math.max(0, cost - run.costAtStartUsd);
  const capped = runCost >= run.capUsd;
  if (capped) await prReviewTools.sendEscape(session.tmuxSession);
  await updateRun(session.id, run.id, (r) => {
    r.costUsd = runCost;
    if (capped && r.status === "running") r.status = "capped";
  });
}

/** Store the latest pull request head, and stop the session once the pull request merged or closed. */
async function checkPullRequest(session: PrReviewSession): Promise<void> {
  const pr = await prReviewTools.prState(
    session.owner,
    session.repo,
    session.number,
  );
  if (pr.state !== "open") {
    await stopReview(session.id, pr.state);
    return;
  }
  if (pr.headSha !== session.latestHeadSha) {
    await updateSession(session.id, (s) => {
      s.latestHeadSha = pr.headSha;
    });
  }
}

/**
 * Remove the worktree a stopped session left once its pull request merged or closed, else store its new head.
 *
 * @remarks The head is stored so the list row of a stopped session leaves Decide and post after new
 * commits. It reuses this read, so a stopped session with no worktree costs no GitHub call.
 */
async function sweepStoppedWorktree(session: PrReviewSession): Promise<void> {
  const paths = [
    session.worktreePath,
    ...(session.extraWorktrees ?? []).map((e) => e.worktreePath),
  ];
  const found = await Promise.all(
    paths.map((p) =>
      fsp.stat(p).then(
        () => true,
        () => false,
      ),
    ),
  );
  if (!found.includes(true)) return;
  const pr = await prReviewTools.prState(
    session.owner,
    session.repo,
    session.number,
  );
  if (!(await isStopped(session.id))) return;
  if (pr.state === "open") {
    if (pr.headSha === session.latestHeadSha) return;
    await updateSession(session.id, (s) => {
      s.latestHeadSha = pr.headSha;
    });
    return;
  }
  await prReviewTools.removeWorktree(session);
}

/**
 * Check the pull request of every live review now, so a merge or close stops its run at once.
 *
 * @remarks The poller calls it when a GitHub pull drops a row. A dropped row can also mean the review
 * request was removed, so each session reads its pull request state before it stops.
 */
export async function checkLiveReviews(): Promise<void> {
  for (const session of await listReviews()) {
    if (session.state !== "live") continue;
    await checkPullRequest(session).catch((err: unknown) => {
      console.warn(
        `[pr-review] PR check failed for ${session.id}: ${(err as Error).message}`,
      );
    });
  }
}

/** Stop the live review of a pull request when a GitHub read found it merged or closed. */
export async function settleReviewOnPrState(
  owner: string,
  repo: string,
  number: number,
  state: "open" | "merged" | "closed",
): Promise<void> {
  if (state === "open") return;
  const session = await readReviewSession(
    prReviewSessionId(owner, repo, number),
  );
  if (session?.state !== "live") return;
  await stopReview(session.id, state);
}

/** One review tick over the sessions; `checkPr` adds the pull request state check of live and stopped ones. */
export async function prReviewTick(checkPr: boolean): Promise<void> {
  for (const session of await listReviews()) {
    if (session.state === "stopped") {
      if (checkPr) {
        await sweepStoppedWorktree(session).catch((err: unknown) => {
          console.warn(
            `[pr-review] worktree sweep failed for ${session.id}: ${(err as Error).message}`,
          );
        });
      }
      continue;
    }
    if (session.state !== "live") continue;
    try {
      if (session.runtime === "stream") {
        await failLostRun(session, ["running"]);
      } else if (await prReviewTools.hasSession(session.tmuxSession ?? "")) {
        await applyCap(session);
      } else {
        await markLost(session);
        continue;
      }
      if (checkPr) await checkPullRequest(session);
    } catch (err) {
      console.warn(
        `[pr-review] tick failed for ${session.id}: ${(err as Error).message}`,
      );
    }
  }
}

const TICK_MS = 15_000;

const PR_CHECK_EVERY = 4;

/** Run the review tick every 15 seconds and the pull request check every 60; answer the stop function. */
export function startPrReviewTick(): () => void {
  let count = 0;
  let running = false;
  const timer = setInterval(() => {
    if (running) return;
    running = true;
    count += 1;
    void prReviewTick(count % PR_CHECK_EVERY === 0).finally(() => {
      running = false;
    });
  }, TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}

/** Include review actions that have acquired a lock before saving a run. */
export function reviewActionBusy(): boolean {
  return inFlight.size > 0;
}
