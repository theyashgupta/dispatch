import { constants as fsConstants, watch, type FSWatcher } from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import {
  isPrNumber,
  isRepoPart,
  prReviewSessionId,
  prReviewTmuxName,
  prReviewWorktreeName,
  type DecideFindingsRequest,
  type FindingCodes,
  type PostPreview,
  type PostReviewRequest,
  type PrReviewSession,
  type ReviewPost,
  type ReviewRun,
  type StartReviewRequest,
} from "../../../shared/pr-review.js";
import { reviewBranch } from "../../../shared/pr-rows.js";
import { DEFAULT_CLAUDE_ARGS, type BoardKey } from "../../../shared/types.js";
import {
  createReviewRun,
  readReviewSession,
  insideReviews,
  readReviewSessions,
  reviewFile,
  reviewRunDir,
  writeReviewPost,
  writeReviewRun,
  writeReviewSession,
  writeRunFile,
} from "../../store/review.store.js";
import {
  checkGithubToken,
  fetchPrFiles,
  fetchPrState,
  fetchReviewComments,
  postReview,
} from "../../adapters/source-gateway.js";
import {
  branchDelete,
  fetchPullHead,
  fetchPullHeadSha,
  headSha,
  resetHardTo,
  worktreeAddExistingBranch,
  worktreePrune,
  worktreeRegistered,
  worktreeRemove,
} from "../../adapters/git.js";
import {
  capturePane,
  hasSession,
  loadBuffer,
  newSession,
  pasteBuffer,
  sendKeys,
} from "../../adapters/tmux.js";
import { ensureTtyd, killTtyd } from "../../adapters/ttyd.js";
import { sleep } from "../../adapters/exec.js";
import { resolveBinaryPath } from "../../adapters/resolve-binary.js";
import { parseStatusLine } from "../../adapters/markers/status-line.js";
import { buildClaudeLaunch } from "../domain/claude-launch.js";
import { groupLaunchArgs } from "../domain/group-launch.js";
import { parseClaudeArgs } from "../domain/claude-args.js";
import { parseFindingsFile } from "../domain/pr-review-findings.js";
import {
  buildReviewPayload,
  findingCode,
  splitFindings,
} from "../domain/pr-review-post.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../domain/errors.js";
import { getOrchestrationConfig } from "../infra/config-holder.js";
import { CLAUDE_HOME_DIR } from "../infra/paths.js";
import { writeLoopSettings } from "../infra/hook-settings.js";
import { substitutePlaybookBody } from "../infra/kickoff.js";
import { loadPlaybooks } from "../infra/playbooks.js";
import { getActiveAccountId, resolveLaunchAccount } from "./claude-accounts.js";
import { doneStopTools } from "./done-stop.js";
import { githubToken, matchBoardRepo } from "./github.js";
import { waitForMemory } from "./memory-wait.js";
import { awaitReplReady } from "./steps.js";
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
}): { argv: string[]; env: Record<string, string> } {
  const args = groupLaunchArgs({
    loopModel: `${input.model}:${input.effort}`,
    claudeArgs: input.claudeArgs,
  });
  const base = buildClaudeLaunch({
    claudePath: input.claudePath,
    claudeArgs: [
      ...args.claudeArgs,
      "--setting-sources",
      "user",
      "--strict-mcp-config",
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
 * Start claude in a new tmux session for a review, with the launch of {@link reviewLaunch} inside
 * the macOS sandbox of {@link sandboxReviewLaunch}.
 *
 * @remarks The pane runs the sandbox directly (under the pty shim when it is installed), so no
 * unsandboxed shell stays when claude exits.
 * The worktree is pre-trusted in the private config dir because the trust dialog would block the
 * launch. That is safe only because {@link reviewLaunch} loads user settings alone and no MCP
 * server, so the hooks of a PR's `.claude/settings.json` and the servers of its `.mcp.json` never run.
 */
async function launchReviewClaude(input: {
  tmuxSession: string;
  cwd: string;
  model: string;
  effort: string;
  ghConfigDir: string;
  claudeConfigDir: string;
  reviewDir: string;
}): Promise<void> {
  assertSandboxAvailable();
  const account = await resolveLaunchAccount(getActiveAccountId());
  if (account.external !== true) {
    await writeLoopSettings(account.configDir);
  }
  const token = await reviewLoginToken(account.configDir);
  const claudePath = await resolveBinaryPath("claude");
  if (claudePath === null) {
    throw new Error("The claude binary is not on this machine.");
  }
  const launch = await sandboxReviewLaunch(
    reviewLaunch({
      claudePath,
      claudeArgs: parseClaudeArgs(
        getOrchestrationConfig()?.claudeArgs ?? DEFAULT_CLAUDE_ARGS,
      ),
      model: input.model,
      effort: input.effort,
      configDir: input.claudeConfigDir,
      ghConfigDir: input.ghConfigDir,
    }),
    {
      worktree: input.cwd,
      reviewDir: input.reviewDir,
      claudeConfigDir: input.claudeConfigDir,
      claudePath,
      sourceConfigDir: account.configDir ?? CLAUDE_HOME_DIR,
      token,
    },
  );
  await newSession(input.tmuxSession, input.cwd, launch.argv, launch.env);
  await awaitReplReady(input.tmuxSession);
}

/** Paste text into the claude prompt of a review session, and submit it when `enter` is true. */
async function pasteText(
  tmuxSession: string,
  text: string,
  enter: boolean,
): Promise<void> {
  const file = path.join(
    os.tmpdir(),
    `dispatch-paste-${randomBytes(8).toString("hex")}.txt`,
  );
  await fsp.writeFile(file, text, { encoding: "utf8", mode: 0o600 });
  try {
    await loadBuffer(tmuxSession, file);
    await pasteBuffer(tmuxSession, `=${tmuxSession}:`);
    if (enter) {
      await sleep(500);
      await sendKeys(`=${tmuxSession}:`, ["Enter"]);
    }
  } finally {
    await fsp.unlink(file).catch(() => {});
  }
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

/** Remove the review worktree and its branch; each step tolerates an already removed target. */
async function removeWorktree(
  repoPath: string,
  worktreePath: string,
  number: number,
): Promise<void> {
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
  postReview: async (
    owner: string,
    repo: string,
    number: number,
    payload: Parameters<typeof postReview>[4],
  ) => postReview(await githubToken(), owner, repo, number, payload),
  login: async () =>
    (await checkGithubToken(await githubToken()))?.account ?? "",
  matchBoardRepo,
  waitForMemory,
  assertSandboxAvailable,
  loadPlaybooks,
  prepareWorktree,
  updateWorktree,
  removeWorktree,
  launch: launchReviewClaude,
  paste: pasteText,
  capturePane: (tmuxSession: string) => capturePane(`=${tmuxSession}:`),
  sendEscape: (tmuxSession: string) => sendKeys(`=${tmuxSession}:`, ["Escape"]),
  hasSession: (tmuxSession: string) => hasSession(`=${tmuxSession}`),
  ensureTtyd,
  killTtyd,
};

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

/** Read a review session or throw the typed 404. */
export async function getReview(id: string): Promise<PrReviewSession> {
  const session = await readReviewSession(id);
  if (!session) throw new NotFoundError("not-found");
  return session;
}

/** Every review session. */
export function listReviews(): Promise<PrReviewSession[]> {
  return readReviewSessions();
}

/** Change the session record under the session lock and answer the session. */
function updateSession(
  id: string,
  change: (session: PrReviewSession) => void,
): Promise<PrReviewSession> {
  return serial(id, async () => {
    const session = await getReview(id);
    change(session);
    await writeReviewSession(session);
    return session;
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

const ACTIVE = new Set(["starting", "running"]);

const inFlight = new Set<string>();

/** Run `fn` unless the same action already runs for this key, which answers 409 `code`. */
async function once<T>(
  key: string,
  code: string,
  message: string,
  fn: () => Promise<T>,
): Promise<T> {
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
  return parseStatusLine(pane)?.cost ?? null;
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

/** Read the findings file of a run into its record; an invalid file keeps the last valid list. */
async function readFindings(id: string, runId: string): Promise<void> {
  const text = await readOwnFile(reviewFile(id, runId, "findings.json"));
  if (text === null) return;
  const parsed = parseFindingsFile(text);
  await updateRun(id, runId, (run) => {
    if (!parsed.ok) {
      run.findingsError = parsed.error;
      return;
    }
    run.findings = parsed.file.findings;
    delete run.findingsError;
    if (
      parsed.file.status === "done" &&
      (run.status === "running" || run.status === "capped")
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

/** The kickoff block that replaces `{extra}` in the review playbook. */
function contextBlock(
  session: PrReviewSession,
  run: ReviewRun,
  contextPath: string,
): string {
  return [
    "## Review context",
    `Repository: ${session.owner}/${session.repo}`,
    `Pull request: #${session.number}`,
    `Head commit: ${run.headSha}`,
    `Author: ${session.author}`,
    `Your own pull request: ${session.isMine ? "yes" : "no"}`,
    `Worktree: ${session.worktreePath}`,
    `Context file: ${contextPath} (it also holds the review comments already on GitHub)`,
    `Findings file: ${run.findingsPath}`,
    "",
    "Write the findings file as JSON in this format. Rewrite the whole file each time it changes:",
    `{"version":1,"headSha":"${run.headSha}","status":"running","summary":"optional text","findings":[{"id":"f1","file":"src/a.ts","line":12,"severity":"blocker","comment":"text for the author","reason":"why it is a problem","state":"open"}]}`,
    "severity is blocker, should-fix or nit. line is a line of the file at the head commit. id holds only letters, digits, dots, underscores, colons and hyphens. Keep the id of a finding when you rewrite the file.",
    "",
    "Rules:",
    "1. Work only in this worktree.",
    "2. Never run git checkout, git switch, git stash or git reset in another directory.",
    "3. Never post to GitHub.",
    '4. Set status to "done" in the findings file when you finish.',
  ].join("\n");
}

/** Write the context file of a run and answer its path. */
async function writeContext(
  session: PrReviewSession,
  run: ReviewRun,
): Promise<string> {
  await writeRunFile(session.id, run.id, "context.json", {
    repo: `${session.owner}/${session.repo}`,
    number: session.number,
    headSha: run.headSha,
    author: session.author,
    isMine: session.isMine,
    worktreePath: session.worktreePath,
    findingsPath: run.findingsPath,
    reviewComments: await prReviewTools.reviewComments(
      session.owner,
      session.repo,
      session.number,
    ),
  });
  return reviewFile(session.id, run.id, "context.json");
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
  >,
): ReviewRun {
  const id = newId();
  return {
    ...fields,
    id,
    status: "starting",
    startedAt: new Date().toISOString(),
    costUsd: 0,
    findingsPath: reviewFile(sessionId, id, "findings.json"),
    findings: [],
    dismissed: [],
    edits: {},
  };
}

/** True when the stored session is stopped, so a launch in flight ends without a kickoff. */
async function isStopped(id: string): Promise<boolean> {
  return (await readReviewSession(id))?.state === "stopped";
}

/** Wait for memory, check out the head, start claude and paste the kickoff of a first run. */
async function launch(
  session: PrReviewSession,
  run: ReviewRun,
  boardKey: BoardKey,
  playbookBody: string,
): Promise<void> {
  try {
    const memory = await prReviewTools.waitForMemory(boardKey);
    if (!memory.ok) throw new Error(memory.reason);
    if (await isStopped(session.id)) return;
    run.headSha = await prReviewTools.prepareWorktree(session);
    if (await isStopped(session.id)) return;
    await updateRun(session.id, run.id, (r) => {
      r.headSha = run.headSha;
    });
    const contextPath = await writeContext(session, run);
    const ghConfigDir = insideReviews(session.id, "gh-config");
    await fsp.mkdir(ghConfigDir, { recursive: true, mode: 0o700 });
    await doneStopTools.kill(session.tmuxSession);
    await prReviewTools.launch({
      tmuxSession: session.tmuxSession,
      cwd: session.worktreePath,
      model: run.model,
      effort: run.effort,
      ghConfigDir,
      claudeConfigDir: insideReviews(session.id, "claude-config"),
      reviewDir: insideReviews(session.id),
    });
    if (await isStopped(session.id)) {
      await doneStopTools.kill(session.tmuxSession);
      return;
    }
    await updateRun(session.id, run.id, (r) => {
      if (r.status === "starting") r.status = "running";
    });
    watchRun(session.id, run.id);
    await prReviewTools.paste(
      session.tmuxSession,
      substitutePlaybookBody(
        playbookBody,
        contextBlock(session, run, contextPath),
      ),
      true,
    );
    await updateSession(session.id, (s) => {
      if (s.state === "starting") s.state = "live";
    });
  } catch (err) {
    stopRunWatch(session.id);
    await doneStopTools.kill(session.tmuxSession).catch(() => {});
    if (await isStopped(session.id).catch(() => false)) return;
    const message = (err as { stderr?: string }).stderr || String(err);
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
 * the context block and the file rules only.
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
  const playbook = (await prReviewTools.loadPlaybooks()).find(
    (p) => p.name === req.playbook && p.review !== undefined,
  );
  if (!playbook) throw new ValidationError("unknown-playbook");
  prReviewTools.assertSandboxAvailable();
  const pr = await prReviewTools.prState(req.owner, req.repo, req.number);
  if (pr.state !== "open") {
    throw new ConflictError("pr-not-open", {
      message: `The pull request is ${pr.state}.`,
    });
  }
  const login = await prReviewTools.login();
  const isMine =
    login !== "" && login.toLowerCase() === pr.author.toLowerCase();
  if (
    playbook.review !== "both" &&
    playbook.review !== (isMine ? "own" : "colleague")
  ) {
    throw new ValidationError("playbook-case");
  }
  const match = await prReviewTools.matchBoardRepo(`${req.owner}/${req.repo}`);
  if (!match) {
    throw new ConflictError("no-local-clone", {
      message: `No board repository has ${req.owner}/${req.repo} as its origin.`,
    });
  }
  if (!match.workspaceRoot) {
    throw new ConflictError("no-workspace-root", {
      message: "The board of this repository has no sessions folder.",
    });
  }
  const [storedOwner = "", storedRepo = ""] = match.repo.split("/");
  const worktreePath = path.join(
    match.workspaceRoot,
    prReviewWorktreeName(storedOwner, storedRepo, req.number),
  );
  const session: PrReviewSession = {
    id,
    owner: req.owner,
    repo: req.repo,
    number: req.number,
    author: pr.author,
    isMine,
    repoPath: match.repoPath,
    worktreePath,
    tmuxSession: prReviewTmuxName(req.owner, req.repo, req.number),
    state: "starting",
    latestHeadSha: pr.headSha,
    runs: existing?.runs ?? [],
    posts: existing?.posts ?? [],
  };
  const run = newRun(id, {
    headSha: pr.headSha,
    playbook: playbook.name,
    model: req.model,
    effort: req.effort,
    capUsd: req.capUsd,
    costAtStartUsd: 0,
  });
  await serial(id, async () => {
    await writeReviewSession(session);
    await createReviewRun(id, run);
  });
  session.runs = [...session.runs, run];
  void launch(session, run, match.boardKey, playbook.body);
  return session;
}

function assertLive(session: PrReviewSession): void {
  if (session.state !== "live") {
    throw new ConflictError("session-not-live", {
      message: "The review session is not running.",
    });
  }
}

/**
 * Run the review again on the current pull request head in the same session.
 *
 * @remarks The worktree moves only while no run is active, so claude never reads files that
 * change under it. The session marks each finding of the previous run open or fixed.
 */
export function runAgain(id: string): Promise<PrReviewSession> {
  return once(
    `run:${id}`,
    "run-in-progress",
    "Wait until the current run finishes.",
    () => nextRun(id),
  );
}

async function nextRun(id: string): Promise<PrReviewSession> {
  const session = await getReview(id);
  assertLive(session);
  const previous = lastRun(session);
  if (!previous) throw new NotFoundError("unknown-run");
  if (ACTIVE.has(previous.status)) {
    throw new ConflictError("run-in-progress", {
      message: "Wait until the current run finishes.",
    });
  }
  const sha = await prReviewTools.updateWorktree(
    session.worktreePath,
    session.number,
  );
  const run = newRun(id, {
    headSha: sha,
    previousRunId: previous.id,
    playbook: previous.playbook,
    model: previous.model,
    effort: previous.effort,
    capUsd: previous.capUsd,
    costAtStartUsd:
      (await paneCost(session.tmuxSession)) ??
      previous.costAtStartUsd + previous.costUsd,
  });
  await updateSession(id, (s) => {
    s.latestHeadSha = sha;
  });
  await createReviewRun(id, run);
  const contextPath = await writeContext(session, run);
  await updateRun(id, run.id, (r) => {
    r.status = "running";
  });
  watchRun(id, run.id);
  await prReviewTools
    .paste(
      session.tmuxSession,
      [
        sha === previous.headSha
          ? "Review this pull request again."
          : "Review this pull request again. It has new commits.",
        `Previous head commit: ${previous.headSha}`,
        `New head commit: ${sha}. This worktree has it checked out.`,
        `Previous findings file: ${previous.findingsPath}`,
        `New findings file: ${run.findingsPath}`,
        `Context file: ${contextPath}`,
        `Write the new findings file in the same format with headSha ${sha}. Keep the id of each previous finding and set its state to "open" when it still applies or "fixed" when the new commits fixed it. Add new findings with new ids.`,
        'Set status to "done" in the new findings file when you finish.',
      ].join("\n"),
      true,
    )
    .catch(async (err: unknown) => {
      await updateRun(id, run.id, (r) => {
        r.status = "failed";
        r.error = String(err).slice(0, 2000);
        r.finishedAt = new Date().toISOString();
      });
      throw err;
    });
  return getReview(id);
}

function findingOf(run: ReviewRun, findingId: string) {
  const finding = run.findings.find((f) => f.id === findingId);
  if (!finding) throw new NotFoundError("unknown-finding");
  return finding;
}

/** Put a question about one finding into the claude prompt, for the user to finish and send. */
export async function askAboutFinding(
  id: string,
  runId: string,
  findingId: string,
): Promise<void> {
  const session = await getReview(id);
  assertLive(session);
  const finding = findingOf(findRun(session, runId), findingId);
  await prReviewTools.paste(
    session.tmuxSession,
    `About finding ${finding.id} at ${finding.file}:${finding.line}: `,
    false,
  );
}

/** Ask the session to read the code of one finding again and keep, change or remove it. */
export async function recheckFinding(
  id: string,
  runId: string,
  findingId: string,
): Promise<void> {
  const session = await getReview(id);
  assertLive(session);
  const run = findRun(session, runId);
  const finding = findingOf(run, findingId);
  await prReviewTools.paste(
    session.tmuxSession,
    `Read the code of finding ${finding.id} at ${finding.file}:${finding.line} again at head commit ${run.headSha}. Then keep, change or remove that finding in ${run.findingsPath}. Keep the other findings as they are.`,
    true,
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

/** Raise the spend cap of the current run, and continue it when the cap stopped it. */
export async function setCap(
  id: string,
  capUsd: number,
): Promise<PrReviewSession> {
  const session = await getReview(id);
  const run = lastRun(session);
  if (!run) throw new NotFoundError("unknown-run");
  const capped = run.status === "capped";
  if (capped && capUsd <= run.costUsd) {
    throw new ValidationError("cap-below-cost", {
      message: `Set a cap above the run cost of $${run.costUsd.toFixed(2)}.`,
    });
  }
  const updated = await updateRun(id, run.id, (r) => {
    r.capUsd = capUsd;
    if (r.status === "capped") r.status = "running";
  });
  if (capped && session.state === "live") {
    await prReviewTools.paste(
      session.tmuxSession,
      "Continue the review where you stopped.",
      true,
    );
  }
  return updated;
}

/** Make sure a ttyd serves the session's terminal and answer its proxy path. */
export async function openTerminal(id: string): Promise<{ path: string }> {
  const session = await getReview(id);
  assertLive(session);
  await prReviewTools.ensureTtyd(session.tmuxSession, session.tmuxSession);
  return { path: `/sessions/${session.tmuxSession}/terminal` };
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
    headSha: run.headSha,
    headMatches: pr.headSha === run.headSha,
    prOpen: pr.state === "open",
    ...splitFindings(chosen, files),
  };
}

const confirming = new Map<string, Promise<ReviewPost>>();

/**
 * Post the chosen findings of a run as one COMMENT review and save the post.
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
      const preview = await previewPost(id, req);
      if (!preview.prOpen) {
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
      const payload = buildReviewPayload(preview.headSha, preview, req.summary);
      if (payload.comments.length === 0 && payload.body === "") {
        throw new ValidationError("empty-review");
      }
      const session = await getReview(id);
      const { url } = await prReviewTools.postReview(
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
        reviewUrl: url,
        inlineFindingIds: preview.inline.map((f) => f.findingId),
        bodyFindingIds: preview.body.map((f) => f.findingId),
        body: payload.body,
        ...(req.confirmId ? { confirmId: req.confirmId } : {}),
      };
      await writeReviewPost(id, post);
      return post;
    },
  );
}

/**
 * Stop a review session: its processes end and its runs stop.
 *
 * @remarks The worktree stays for a user stop so the next start reuses it; it is removed only when
 * the pull request merged or closed.
 */
export async function stopReview(
  id: string,
  reason: NonNullable<PrReviewSession["stoppedReason"]>,
): Promise<PrReviewSession> {
  const session = await getReview(id);
  stopRunWatch(id);
  const pids = await doneStopTools.find(
    session.worktreePath,
    session.tmuxSession,
  );
  await doneStopTools.kill(session.tmuxSession);
  prReviewTools.killTtyd(session.tmuxSession);
  await doneStopTools.terminate(pids);
  if (reason === "merged" || reason === "closed") {
    await prReviewTools.removeWorktree(
      session.repoPath,
      session.worktreePath,
      session.number,
    );
  }
  for (const run of session.runs.filter((r) => ACTIVE.has(r.status))) {
    await updateRun(id, run.id, (r) => {
      r.status = "stopped";
      r.finishedAt = new Date().toISOString();
    });
  }
  return updateSession(id, (s) => {
    s.state = "stopped";
    s.stoppedReason = reason;
  });
}

/** Mark a session whose tmux session is gone as stopped with reason lost. */
async function markLost(session: PrReviewSession): Promise<void> {
  stopRunWatch(session.id);
  await doneStopTools.kill(session.tmuxSession).catch(() => {});
  prReviewTools.killTtyd(session.tmuxSession);
  for (const run of session.runs.filter((r) => ACTIVE.has(r.status))) {
    await updateRun(session.id, run.id, (r) => {
      r.status = "stopped";
    });
  }
  await updateSession(session.id, (s) => {
    s.state = "stopped";
    s.stoppedReason = "lost";
  });
}

/**
 * Settle the review sessions at boot: a lost tmux session or a launch cut short becomes stopped,
 * and a live one gets its findings watch back.
 */
export async function resumeReviewsAtBoot(): Promise<void> {
  for (const session of await readReviewSessions()) {
    if (session.state === "stopped") continue;
    const run = lastRun(session);
    if (
      session.state === "starting" ||
      !(await prReviewTools.hasSession(session.tmuxSession))
    ) {
      await markLost(session);
    } else if (run) {
      watchRun(session.id, run.id);
      await readFindings(session.id, run.id);
    }
  }
}

/** Read the run cost from the pane and stop the turn once at the cap. */
async function applyCap(session: PrReviewSession): Promise<void> {
  const run = lastRun(session);
  if (run?.status !== "running") return;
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

/** Remove the worktree a stopped session left once its pull request merged or closed. */
async function sweepStoppedWorktree(session: PrReviewSession): Promise<void> {
  const exists = await fsp.stat(session.worktreePath).then(
    () => true,
    () => false,
  );
  if (!exists) return;
  const pr = await prReviewTools.prState(
    session.owner,
    session.repo,
    session.number,
  );
  if (pr.state === "open" || !(await isStopped(session.id))) return;
  await prReviewTools.removeWorktree(
    session.repoPath,
    session.worktreePath,
    session.number,
  );
}

/** One review tick over the sessions; `checkPr` adds the pull request state check of live and stopped ones. */
export async function prReviewTick(checkPr: boolean): Promise<void> {
  for (const session of await readReviewSessions()) {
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
      if (!(await prReviewTools.hasSession(session.tmuxSession))) {
        await markLost(session);
        continue;
      }
      await applyCap(session);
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
