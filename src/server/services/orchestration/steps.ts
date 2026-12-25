import { sessionProvider } from "../../../shared/active-session.js";
import { CLAUDE_AGENT_LABEL } from "../../../shared/session-model.js";
import { readCurrentVersion } from "./update.js";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_CLAUDE_ARGS,
  type Card,
  type Config,
  type Session,
  type StartError,
} from "../../../shared/types.js";
import { isLoopCard } from "../../../shared/running-group.js";
import { run, sleep } from "../../shared/exec/index.js";
import {
  cutWorktree,
  WorktreeCutError,
  withRepoLock,
  fetchPullHead,
  gitCommonDir,
  worktreeAddExistingBranch,
  worktreeRegistered,
  worktreeRemove,
  worktreePrune,
  branchDelete,
} from "../../shared/git/index.js";
import {
  capturePane,
  hasSession,
  killSession,
  loadBuffer,
  newSession,
  paneAtPrompt,
  paneTtyCooked,
  pasteBuffer,
  sendKeys,
  sendLiteral,
  SHELL_SESSION_ENV,
  wrapWithPtyShim,
} from "../../shared/tmux/index.js";

export { SHELL_SESSION_ENV };
import { preSeedTrust } from "../../shared/claude/index.js";
import { TRUST_DIALOG } from "../../modules/providers/index.js";
import {
  accountLabel,
  waitForRenewal,
  holdClaudeLogin,
  registryDisplayNames,
  resolveLaunchAccount,
  type LaunchAccount,
} from "./claude-accounts.js";
import {
  chosenAccountRefusal,
  startAccountFor,
} from "../../modules/accounts/index.js";
import {
  NO_SESSION_PROVIDER_ID,
  assertSingleCodexSession,
  CodexOrphanGroupError,
  getProvider,
  groupLaunchArgs,
  launchModelOf,
  modelChoiceArgs,
  READY,
  isAccountCopyConfirmation,
  readAccountCopyChoice,
} from "../../modules/providers/index.js";
import { shellQuote } from "../domain/claude-launch.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { buildKickoff } from "../infra/kickoff.js";
import { parseClaudeArgs } from "../domain/claude-args.js";
import {
  getCrossSessionInbound,
  getHooksRuntime,
  getOrchestrationConfig,
  hookSettingsPath,
  writeLoopSettings,
} from "../../shared/config/index.js";
import { recordNewestConversation } from "./resume-target.js";
import { applyPendingAtLaunch, terminalLaunchModel } from "./session-model.js";
import { newHookTokenValue, registerHookToken } from "./hook-tokens.js";
import {
  syncRepoHooks,
  prepareAccountDir,
  STREAM_ARGS,
  streamChildEnv,
} from "../../modules/providers/index.js";
import { githubRepoAt } from "./github-repos.js";
import {
  isGuardedLaunch,
  resolveCrossSessionInbound,
} from "../domain/cross-session-inbound.js";
import { worktreePath as buildWorktreePath } from "../domain/workspace-paths.js";
import { boardWorkspace } from "../domain/board-workspace.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { reviewBranch } from "../../../shared/pr-rows.js";
import {
  setStreamLauncher,
  startStream,
  stopStream,
  type StreamLaunch,
} from "./stream-session.js";

const IDENTIFIER_RE = /^[A-Za-z0-9]+-\d+$/;

const TRUST_NO_FOCUSED = /❯\s*(?:\d+\.\s*)?No, exit/;
const BYPASS_DIALOG = /Bypass Permissions mode/;
const RESUME_DIALOG = /Resume from summary|Resume full session as-is/;
export { READY };

export const RESUME_MISSING = /No conversation found/;

const READINESS_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 500;
const LAUNCH_CLEAR_MS = 3_000;
const LAUNCH_CLEAR_POLL_MS = 150;
const PASTE_SETTLE_MS = 500;
const NEWEST_CONVERSATION_DELAY_MS = 5_000;
const NPM_CI_TIMEOUT_MS = 10 * 60_000;

export interface SagaContext {
  releaseLogin?: () => void;
  card: Card;
  identifier: string;
  sessionName: string;
  sessionId: string | undefined;
  workspacePath: string;
  extraDirection: string;
  config: Config;
  createdWorkspaceDir: boolean;
  createdWorktrees: { repoPath: string; worktreePath: string }[];
  createdBranches: { repoPath: string; branch: string }[];
  tmuxSessionCreated: boolean;
  codex?: boolean;
  beforeCodex?: Session;
  startFinished?: Promise<void>;
  requestedAccountId?: string;
  claudeAccountId?: string;
  accountPinned?: true;
  replacedPendingAccountId?: string | undefined;
  hookSilent?: boolean;
  launchArgv?: string[];
  restarted: boolean;
  playbookBody?: string;
  warnings: string[];
  inheritBaseRef?: string;
  launchIntent?: NonNullable<Card["startIntent"]>;
  reviewRepo?: string;
  stream?: { sessionId: string; launch: StreamLaunch };
}

type StartVariant = NonNullable<StartError["variant"]>;

export class StartStepError extends Error {
  readonly step: string;
  readonly stderr: string;
  readonly variant: StartVariant;
  constructor(step: string, stderr: string, variant: StartVariant) {
    super(`${step}: ${stderr}`);
    this.name = "StartStepError";
    this.step = step;
    this.stderr = stderr;
    this.variant = variant;
  }
}

export interface SagaStep {
  name: string;
  statusText: string;
  run(ctx: SagaContext): Promise<void>;
  undo(ctx: SagaContext): Promise<void>;
}

function stderrOf(err: unknown): string {
  const e = err as Error & { stderr?: string };
  return e.stderr && e.stderr.length > 0 ? e.stderr : e.message;
}

export function cardSessionsRoot(card: Card, config: Config): string | null {
  const key = card.boardKey ?? DEFAULT_BOARD_KEY;
  const board = store.getBoard(key);
  if (!board) return null;
  return boardWorkspace(
    board,
    config.workspaceRoot,
    store.getWorkspaceFolders(key).folders,
  ).workspaceRoot;
}

/**
 * The stored folder of the active session when this start rebuilds that same session and the folder exists.
 *
 * @remarks A restart after a board move must reuse the folder under the source board's root,
 * where the branch's worktree already sits. A new session (`sessionId` set), a renamed one or a
 * removed folder builds fresh.
 */
function storedWorkspacePath(ctx: SagaContext): string | undefined {
  if (ctx.sessionId !== undefined) return undefined;
  const stored = ctx.card.sessions?.find(
    (s) => s.id === ctx.card.activeSessionId,
  )?.workspacePath;
  return stored !== undefined &&
    path.isAbsolute(stored) &&
    path.basename(stored) === ctx.sessionName &&
    fs.existsSync(stored)
    ? stored
    : undefined;
}

const prepareWorkspace: SagaStep = {
  name: "preparing workspace",
  statusText: "Preparing workspace…",
  async run(ctx) {
    if (!IDENTIFIER_RE.test(ctx.identifier)) {
      throw new StartStepError(
        "preparing workspace",
        `invalid ticket identifier: ${ctx.identifier}`,
        "generic",
      );
    }
    const stored = storedWorkspacePath(ctx);
    if (stored !== undefined) {
      ctx.workspacePath = stored;
      ctx.createdWorkspaceDir = !fs.existsSync(stored);
      await fsp.mkdir(stored, { recursive: true });
      return;
    }
    const workspaceRoot = cardSessionsRoot(ctx.card, ctx.config);
    if (!workspaceRoot) {
      throw new StartStepError(
        "preparing workspace",
        "workspaceRoot is not configured",
        "config",
      );
    }
    const workspacePath = path.join(workspaceRoot, ctx.sessionName);
    const resolvedRoot = path.resolve(workspaceRoot);
    if (!path.resolve(workspacePath).startsWith(resolvedRoot + path.sep)) {
      throw new StartStepError(
        "preparing workspace",
        `workspace path escapes the board folder: ${workspacePath}`,
        "generic",
      );
    }
    ctx.workspacePath = workspacePath;
    ctx.createdWorkspaceDir = !fs.existsSync(workspacePath);
    await fsp.mkdir(workspacePath, { recursive: true });
  },
  async undo(ctx) {
    if (ctx.createdWorkspaceDir && ctx.workspacePath) {
      await fsp
        .rm(ctx.workspacePath, { recursive: true, force: true })
        .catch(() => {});
    }
  },
};

async function repoLockKey(repoPath: string): Promise<string> {
  return (await gitCommonDir(repoPath)) ?? path.resolve(repoPath);
}

export { withRepoLock };

/** Create the per-repo worktrees, recording each creation onto `ctx`. See docs/adr/session-worktrees.md. */
async function createRepoWorktree(
  ctx: SagaContext,
  repoPath: string,
  base: string,
  reviewNumber?: number,
): Promise<void> {
  const worktreePath = buildWorktreePath(ctx.workspacePath, repoPath);

  if (reviewNumber !== undefined) {
    await worktreePrune(repoPath);
    if (await worktreeRegistered(repoPath, worktreePath)) return;
    try {
      await fetchPullHead(repoPath, reviewNumber);
      await worktreeAddExistingBranch(
        repoPath,
        worktreePath,
        reviewBranch(reviewNumber),
      );
    } catch (err) {
      throw new StartStepError("creating worktrees", stderrOf(err), "generic");
    }
    ctx.createdWorktrees.push({ repoPath, worktreePath });
    return;
  }

  try {
    const outcome = await cutWorktree({
      repoPath,
      worktreePath,
      base,
      branch: ctx.sessionName,
      inheritBaseRef: ctx.inheritBaseRef,
      onExistingBranch: "attach",
      warn: (message) => ctx.warnings.push(message),
    });
    if (outcome === "registered") return;
    ctx.createdWorktrees.push({ repoPath, worktreePath });
    if (outcome === "created")
      ctx.createdBranches.push({ repoPath, branch: ctx.sessionName });
  } catch (err) {
    if (!(err instanceof WorktreeCutError) || err.variant === "branch-exists")
      throw err;
    throw new StartStepError("creating worktrees", err.stderr, err.variant);
  }
}

/**
 * Run `npm ci` in a worktree that has a `package-lock.json` and no `node_modules`.
 *
 * @remarks The start waits for the full install, so the first check of the session finds its
 * dependencies. `NODE_ENV` is removed because the server runs with `production`, which makes `npm
 * ci` skip dev dependencies. A failure is a warning, never a failed start.
 */
async function installNodeModules(
  ctx: SagaContext,
  worktreePath: string,
): Promise<void> {
  if (
    !fs.existsSync(path.join(worktreePath, "package-lock.json")) ||
    fs.existsSync(path.join(worktreePath, "node_modules"))
  ) {
    return;
  }
  try {
    await run("env", ["-u", "NODE_ENV", "npm", "ci"], {
      cwd: worktreePath,
      timeout: NPM_CI_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
    });
  } catch (err) {
    console.warn(`[start] npm ci failed in ${worktreePath}: ${stderrOf(err)}`);
    ctx.warnings.push(
      `npm ci failed in ${path.basename(worktreePath)}, node_modules is missing`,
    );
  }
}

/**
 * The path of the workspace repository whose `origin` is the GitHub repository `prRepo`, or null.
 *
 * @remarks Matches by remote name, not by position or folder name. The Start dialog may send any
 * repo order, and a checkout folder need not carry the GitHub repository name.
 */
async function findReviewRepo(
  repos: { path: string }[],
  prRepo: string,
): Promise<string | null> {
  for (const { path: repoPath } of repos) {
    const name = await githubRepoAt(repoPath);
    if (name !== null && name.toLowerCase() === prRepo.toLowerCase()) {
      return repoPath;
    }
  }
  return null;
}

/**
 * Saga Step 2: create the per-repo worktrees, recording each creation onto `ctx` so undo can
 * compensate in reverse.
 * @remarks Runs the restart-idempotency check (`worktreeRegistered`) BEFORE the base-ref fetch, so
 * an existing-worktree restart never needs `baseRef` and an offline `git fetch` cannot fail a
 * repo that is skipped anyway (WR-03). Records only saga-created worktrees/branches, so undo never
 * removes a reused pre-existing branch (ORCH-01/03). Skips, with a warning, any repo whose git
 * common dir an earlier entry already covered: cards saved before discovery de-duplicated worktrees
 * still list a worktree beside its main checkout, and cutting the same branch twice in one repo
 * fails with `branch-conflict`.
 *
 * An inherited start (`ctx.inheritBaseRef` set) skips `fetchBase` entirely and cuts from the
 * parent's local branch directly, with no warning: the parent's branch is local-only (dispatch
 * never pushes), so a fetch of it can only fail, and routing that failure through the ordinary
 * catch would emit a user-visible `git fetch origin … failed` warning on every single inherited
 * start while still succeeding — working by accident, through the error path. The fallback to
 * this repo's own configured base is evaluated per repo, not once for the whole saga, because one
 * `sessionName` token spans every repo but a parent whose start partially failed may not have its
 * branch in all of them; that per-repo miss is the one case where a warning is genuinely
 * informative. The leading-dash argument-injection guard applies to the inherited ref for the same
 * reason it applies to the configured base: both reach `git worktree add`'s argument vector
 * regardless of where the value originated.
 * @see docs/ARCHITECTURE.md#orchestration-saga
 * @see docs/ARCHITECTURE.md#session-inheritance
 */
const createWorktrees: SagaStep = {
  name: "creating worktrees",
  statusText: "Creating worktrees…",
  async run(ctx) {
    if (ctx.inheritBaseRef?.startsWith("-")) {
      throw new StartStepError(
        "creating worktrees",
        "inherited base branch must not start with '-'",
        "config",
      );
    }
    const seenCommonDirs = new Set<string>();
    const repos = ctx.card.workspace?.repos ?? [];
    const reviewPr = ctx.card.reviewPr;
    const reviewRepo = reviewPr
      ? await findReviewRepo(repos, reviewPr.repo)
      : null;
    if (reviewRepo !== null) ctx.reviewRepo = reviewRepo;
    if (reviewPr && reviewRepo === null) {
      throw new StartStepError(
        "creating worktrees",
        `No repository of this workspace has ${reviewPr.repo} as its origin`,
        "generic",
      );
    }
    for (const { path: repoPath, base } of repos) {
      if (base.startsWith("-")) {
        throw new StartStepError(
          "creating worktrees",
          "base branch must not start with '-'",
          "config",
        );
      }
      const commonDir = await gitCommonDir(repoPath);
      if (commonDir != null) {
        if (seenCommonDirs.has(commonDir)) {
          ctx.warnings.push(
            `${path.basename(repoPath)} shares its git repo with an earlier repo of this card, skipped`,
          );
          continue;
        }
        seenCommonDirs.add(commonDir);
      }
      await withRepoLock(commonDir ?? path.resolve(repoPath), () =>
        createRepoWorktree(
          ctx,
          repoPath,
          base,
          repoPath === reviewRepo ? reviewPr?.number : undefined,
        ),
      );
      await installNodeModules(
        ctx,
        buildWorktreePath(ctx.workspacePath, repoPath),
      );
    }
  },
  async undo(ctx) {
    for (const { repoPath, worktreePath } of ctx.createdWorktrees) {
      await withRepoLock(await repoLockKey(repoPath), () =>
        worktreeRemove(repoPath, worktreePath).catch(() => {}),
      );
    }
    for (const { repoPath, branch } of ctx.createdBranches) {
      await withRepoLock(await repoLockKey(repoPath), () =>
        branchDelete(repoPath, branch).catch(() => {}),
      );
    }
  },
};

/**
 * Poll a freshly-launched tmux session until the Claude REPL is interactive, accepting the trust
 * dialog once if it appears.
 * @remarks (`NEW-13`, Phase 96 R2) `capturePane`/`sendKeys` are pane-level targets and require the
 * TRAILING-COLON exact-match form (`=<name>:`), built once here rather than at each call site, so
 * a suffixed sibling session can never be silently prefix-matched once the exact session is gone.
 * Claude Code 2.1.291 lists "No, exit" first in the trust dialog, so a focused "No" gets Down first.
 * With `copyConversation` (an account move only) the dialog for a conversation of another account
 * gets one arrow per capture, and Enter only when a capture shows the pointer on the copy row.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 * @see docs/ARCHITECTURE.md#in-review-lifecycle
 */
export async function awaitReplReady(
  session: string,
  copyConversation = false,
  timeoutMs = READINESS_TIMEOUT_MS,
): Promise<{ copied: boolean }> {
  const paneTarget = `=${session}:`;
  const deadline = Date.now() + timeoutMs;
  let copied = false;
  let trustAccepted = false;
  let bypassAccepted = false;
  let resumeAccepted = false;
  let lastPane = "";
  while (Date.now() < deadline) {
    lastPane = await capturePane(paneTarget);
    if (isAccountCopyConfirmation(lastPane)) break;
    const copy = readAccountCopyChoice(lastPane);
    if (copy !== null) {
      if (!copyConversation || copied) break;
      if (copy.cursor === copy.copyRow) {
        await sendKeys(paneTarget, ["Enter"]);
        copied = true;
      } else {
        await sendKeys(paneTarget, [
          copy.cursor < copy.copyRow ? "Down" : "Up",
        ]);
      }
      await sleep(POLL_INTERVAL_MS);
      continue;
    }
    if (RESUME_MISSING.test(lastPane)) break;
    if (READY.test(lastPane)) return { copied };
    if (!resumeAccepted && RESUME_DIALOG.test(lastPane)) {
      await sendKeys(paneTarget, ["Enter"]);
      resumeAccepted = true;
    }
    if (!trustAccepted && TRUST_DIALOG.test(lastPane)) {
      if (TRUST_NO_FOCUSED.test(lastPane)) {
        await sendKeys(paneTarget, ["Down"]);
      }
      await sendKeys(paneTarget, ["Enter"]);
      trustAccepted = true;
    }
    if (!bypassAccepted && BYPASS_DIALOG.test(lastPane)) {
      await sendKeys(paneTarget, ["Down"]);
      await sendKeys(paneTarget, ["Enter"]);
      bypassAccepted = true;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new StartStepError("starting claude", lastPane, "repl-timeout");
}

/** Poll a pane until its root shell sits at its interactive prompt for two consecutive polls. See docs/adr/launch-readiness.md. */
export async function awaitShellPrompt(
  session: string,
  timeoutMs = READINESS_TIMEOUT_MS,
): Promise<void> {
  const paneTarget = `=${session}:`;
  const deadline = Date.now() + timeoutMs;
  let idlePolls = 0;
  while (Date.now() < deadline) {
    const ready =
      (await paneAtPrompt(paneTarget)) &&
      (await paneTtyCooked(paneTarget)) === false;
    idlePolls = ready ? idlePolls + 1 : 0;
    if (idlePolls >= 2) return;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new StartStepError(
    "starting claude",
    await capturePane(paneTarget).catch(() => ""),
    "repl-timeout",
  );
}

export interface LaunchClaudeInput {
  copyConversation?: boolean;
  cardId: string;
  sessionId?: string;
  tmuxSession: string;
  cwd: string;
  leadingArgs: string[];
  account: LaunchAccount;
  beforeInput?: () => void;
  onCreated?: () => void;
  onHookSilent?: () => void;
  onLaunched?: (argv: string[]) => void;
  launchIntent?: NonNullable<Card["startIntent"]>;
}

export async function syncWorkspace(
  card: Card | undefined,
  sessionId: string | undefined,
  cwd: string | undefined,
) {
  if (!card || !cwd) return;
  const session = card.sessions?.find(
    (s) => s.id === (sessionId ?? card.activeSessionId),
  );
  const workspace = session?.workspace ?? card.workspace;
  await syncRepoHooks(
    cwd,
    workspace?.repos ?? [],
    store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY)?.policy.repoHooks ===
      true,
    card.reviewPr !== undefined,
    session?.builtFrom
      ? card.sessions?.find((parent) => parent.id === session.builtFrom)?.branch
      : undefined,
  );
}

type LaunchHooks = { port: number; token: string; cardId: string } | null;

/**
 * Launch the claude REPL inside the ticket's login-shell tmux session, creating that session
 * only when it is absent, and return whether this call created it.
 *
 * @remarks A hook token is minted only for a session this call creates, because the token
 * reaches the shell solely through `new-session -e`; a reused session keeps the token its shell
 * already holds (`SHELL-01`). `onCreated` fires the moment the session exists, before the
 * readiness waits, so a caller's rollback bookkeeping covers a launch that times out.
 * @see docs/ARCHITECTURE.md#tmux-invocations
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
export async function launchClaude(input: LaunchClaudeInput): Promise<boolean> {
  const { cardId, sessionId, tmuxSession, cwd, leadingArgs, account } = input;
  if (account.external !== true) await preSeedTrust(cwd, account.configDir);
  if (account.external !== true) await writeLoopSettings(account.configDir);
  const created = !(await hasSession(`=${tmuxSession}`));
  const hooks = created
    ? await mintHooks(cardId, sessionId)
    : existingHooks(store.getCard(cardId));
  if (hooks === null) input.onHookSilent?.();
  const card = store.getCard(cardId);
  await syncWorkspace(card, sessionId, cwd);
  const launch = await buildLaunch(
    account,
    leadingArgs,
    hooks,
    card,
    input.launchIntent,
    terminalLaunchModel(card?.sessions?.find((s) => s.id === sessionId)),
    cardProvider(card, sessionId),
  );
  if (created) {
    await newSession(tmuxSession, cwd, [], {
      ...launch.env,
      [SHELL_SESSION_ENV]: "1",
    });
    input.onCreated?.();
  }
  await awaitShellPrompt(tmuxSession);
  await waitForRenewal(account.id);
  await typeLaunchLine(tmuxSession, launch.argv, input.beforeInput);
  input.onLaunched?.(launch.argv);
  await recordLaunchModel(
    cardId,
    sessionId ?? card?.activeSessionId,
    launch.argv,
  );
  await awaitReplReady(tmuxSession, input.copyConversation);
  return created;
}

export async function recordLaunchModel(
  cardId: string,
  sessionId: string | undefined,
  launch: string[] | NonNullable<Session["launchModel"]>,
): Promise<void> {
  if (sessionId === undefined) return;
  await store.setSessionLaunchVersion(
    cardId,
    sessionId,
    readCurrentVersion(),
    CLAUDE_AGENT_LABEL,
  );
  await store.setSessionLaunchModel(
    cardId,
    sessionId,
    Array.isArray(launch) ? launchModelOf(launch) : launch,
  );
}

/** Mint and register a fresh hook token. See docs/adr/hook-channels.md. */
async function mintHooks(
  cardId: string,
  sessionId: string | undefined,
): Promise<LaunchHooks> {
  const runtime = getHooksRuntime();
  if (runtime?.capable && runtime.statusChannel !== "pane") {
    const card = store.getCard(cardId);
    const previousToken =
      sessionId === undefined || sessionId === card?.activeSessionId
        ? card?.hookToken
        : undefined;
    const token = newHookTokenValue();
    const mintedSessionId = await store.mintHookChannel(
      cardId,
      token,
      sessionId,
    );
    if (mintedSessionId !== undefined) {
      registerHookToken(token, cardId, mintedSessionId, previousToken);
      return { port: runtime.port, token, cardId };
    }
  }
  await store.clearHookChannel(cardId);
  return null;
}

export function existingHooks(card: Card | undefined): LaunchHooks {
  const runtime = getHooksRuntime();
  return runtime?.capable && runtime.statusChannel !== "pane" && card?.hookToken
    ? { port: runtime.port, token: card.hookToken, cardId: card.id }
    : null;
}

function cardPolicyArgs(
  card: Card,
  claudeArgs: string[],
): { leadingArgs: string[]; claudeArgs: string[] } | null {
  if (card.source !== "group") return null;
  const board = store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY);
  return groupLaunchArgs({
    loopModel: board?.policy.loopModel ?? null,
    claudeArgs,
  });
}

/**
 * Build the claude argv and env every launch site shares.
 *
 * @remarks The cross-session inbound value comes from the card as stored now, because a start
 * saga saves the start intent after it read the card. A given `launchIntent` replaces the
 * card's stored intent, for a new session whose request fields are never written to the card.
 */
export async function buildLaunch(
  account: LaunchAccount,
  leadingArgs: string[],
  hooks: LaunchHooks,
  card?: Card,
  launchIntent?: NonNullable<Card["startIntent"]>,
  modelChoice?: Session["modelChoice"],
  providerId = cardProvider(card, card?.activeSessionId),
): Promise<{ argv: string[]; env: Record<string, string> }> {
  const configured = parseClaudeArgs(
    getOrchestrationConfig()?.claudeArgs ?? DEFAULT_CLAUDE_ARGS,
  );
  const policy = card ? cardPolicyArgs(card, configured) : null;
  const current = card ? (store.getCard(card.id) ?? card) : undefined;
  const effective = current
    ? { ...current, startIntent: launchIntent ?? current.startIntent }
    : undefined;
  const guarded = effective ? isGuardedLaunch(effective) : false;
  const inbound = resolveCrossSessionInbound({
    intent: effective?.startIntent?.crossSessionInbound,
    guarded,
    policy: guarded
      ? store.getBoard(current?.boardKey ?? DEFAULT_BOARD_KEY)?.policy
          .crossSessionInbound
      : null,
    config: getCrossSessionInbound(),
  });
  const args = modelChoiceArgs(
    {
      claudeArgs: policy?.claudeArgs ?? configured,
      leadingArgs: [...(policy?.leadingArgs ?? []), ...leadingArgs],
    },
    modelChoice,
  );
  const provider = getProvider(providerId);
  return provider.tuiCommand({
    claudePath: await provider.detect(),
    claudeArgs: args.claudeArgs,
    leadingArgs: args.leadingArgs,
    settingsPath: hookSettingsPath(inbound),
    hooks,
    configDir: account.configDir,
  });
}

/** Type a claude argv into a session's shell. See docs/adr/launch-readiness.md. */
export async function typeLaunchLine(
  session: string,
  argv: string[],
  beforeInput?: () => void,
): Promise<void> {
  const paneTarget = `=${session}:`;
  const line = shellQuote(wrapWithPtyShim(argv));
  await sendKeys(paneTarget, ["C-u", "C-l"]);
  const deadline = Date.now() + LAUNCH_CLEAR_MS;
  while (Date.now() < deadline) {
    const pane = await capturePane(paneTarget).catch(() => null);
    if (pane === null || !(READY.test(pane) || RESUME_MISSING.test(pane)))
      break;
    await sleep(LAUNCH_CLEAR_POLL_MS);
  }
  beforeInput?.();
  await sendLiteral(paneTarget, line);
  beforeInput?.();
  await sendKeys(paneTarget, ["Enter"]);
}

/**
 * Type the export or unset line for `CLAUDE_CONFIG_DIR` into a session's shell and submit it.
 *
 * @remarks The caller decides that the pane is at its prompt.
 */
export async function typeAccountEnvLine(
  session: string,
  line: string,
  beforeInput?: () => void,
): Promise<void> {
  const paneTarget = `=${session}:`;
  await sendKeys(paneTarget, ["C-u"]);
  beforeInput?.();
  await sendLiteral(paneTarget, line);
  beforeInput?.();
  await sendKeys(paneTarget, ["Enter"]);
}

let launchAccountOf = (id: string): Promise<string> => Promise.resolve(id);

/**
 * Set how the start step swaps a limited launch account for another one.
 *
 * @remarks An import of the account chain here would close a cycle through the session moves, so
 * the chain registers its resolver when it starts.
 */
export function setLaunchAccountOf(
  resolver: (id: string) => Promise<string>,
): void {
  launchAccountOf = resolver;
}

export const streamTools: {
  start: typeof startStream;
  stop: typeof stopStream;
} = { start: startStream, stop: stopStream };

/**
 * True when a start on this card runs the stream runtime. The board asks for it and hooks are on.
 *
 * @remarks Loop and group cards stay on tmux, because the loop supervisor drives them through the
 * pane.
 */
function streamRuntimeWanted(card: Card): boolean {
  const hooks = getHooksRuntime();
  return (
    !isLoopCard(store.getCard(card.id) ?? card) &&
    store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY)?.policy
      .sessionRuntime === "stream" &&
    hooks?.capable === true &&
    hooks.statusChannel !== "pane"
  );
}

/**
 * Build the argv, env and cwd of a stream child.
 *
 * @remarks The env is the whole child env, not a layer, the server env minus `NODE_ENV` and the
 * server's own tmux, Claude and Dispatch variables, plus the launch env with the hook variables
 * and the account `CLAUDE_CONFIG_DIR`. `PATH` stays the server's, which the service install
 * captured from the user's shell.
 */
async function buildStreamLaunch(
  cardId: string,
  sessionId: string,
  account: LaunchAccount,
  hooks: LaunchHooks,
  cwd: string,
  resumeId: string | undefined,
  launchIntent?: NonNullable<Card["startIntent"]>,
  modelChoice?: Session["modelChoice"],
): Promise<StreamLaunch> {
  await syncWorkspace(store.getCard(cardId), sessionId, cwd);
  const card = store.getCard(cardId);
  const providerId = cardProvider(card, sessionId);
  const launch = await buildLaunch(
    account,
    getProvider(providerId).resume(resumeId),
    hooks,
    card,
    launchIntent,
    modelChoice,
    providerId,
  );
  return {
    argv: [...launch.argv, ...STREAM_ARGS],
    env: streamChildEnv(launch.env),
    cwd,
    accountId: account.id,
  };
}

export const CODEX_STOP_FAILURE =
  "Could not stop the previous Codex app-server. Retry before starting another session.";

/** A new server key cannot reuse a server still owned by an earlier attempt. */
export async function stopPendingCodexSessions(
  card: Card,
  targetId: string | undefined,
): Promise<boolean> {
  let canStart = true;
  for (const session of card.sessions ?? []) {
    if (session.id === targetId || !session.codexStopPending) continue;
    try {
      await streamTools.stop(session.id, undefined, "codex");
    } catch (error) {
      if (!(error instanceof CodexOrphanGroupError)) canStart = false;
      continue;
    }
    await store.clearCodexStopPending(card.id, session.id);
  }
  return canStart;
}

/**
 * Build the launch of a stream session that restarts after its process ended.
 *
 * @remarks The account is read from the session record now, after its queued account is applied,
 * so the relaunch lands on the account a move or a pick wrote. A kept hook token is registered
 * again because boot only re-registers tokens of live tmux sessions, and a token a revive cleared
 * is minted anew.
 */
export async function relaunchStream(
  cardId: string,
  sessionId: string,
  resumeId: string | undefined,
): Promise<StreamLaunch> {
  const card = store.getCard(cardId);
  const session = card?.sessions?.find((s) => s.id === sessionId);
  const cwd = session?.workspacePath ?? card?.workspacePath;
  if (!card || !session || !cwd) {
    throw new Error(`no stream session ${sessionId} on card ${cardId}`);
  }
  if (sessionProvider(session) === "codex") {
    assertSingleCodexSession(card, sessionId);
    if (!(await stopPendingCodexSessions(card, sessionId)))
      throw new Error(CODEX_STOP_FAILURE);
    return { cwd, argv: [], env: {} };
  }
  const account = await resolveLaunchAccount(
    await applyPendingAtLaunch(cardId, sessionId),
  );
  await prepareAccountDir(account, cwd);
  let hooks = existingHooks({ ...card, hookToken: session.hookToken });
  if (hooks !== null) registerHookToken(hooks.token, cardId, sessionId);
  else hooks = await mintHooks(cardId, sessionId);
  return buildStreamLaunch(
    cardId,
    sessionId,
    account,
    hooks,
    cwd,
    resumeId,
    undefined,
    store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)
      ?.modelChoice,
  );
}

setStreamLauncher(relaunchStream);

/**
 * Mark the start's session as a stream session.
 *
 * @remarks The process starts in the kickoff step, because `startStream` takes the kickoff as
 * its first message.
 */
async function prepareStreamStart(
  ctx: SagaContext,
  account: LaunchAccount,
): Promise<void> {
  await prepareAccountDir(account, ctx.workspacePath);
  const hooks = await mintHooks(ctx.card.id, ctx.sessionId);
  const sessionId =
    ctx.sessionId ?? store.getCard(ctx.card.id)?.activeSessionId;
  if (hooks === null || sessionId === undefined) {
    throw new StartStepError(
      "starting claude",
      "the hook channel the stream runtime needs could not be opened",
      "generic",
    );
  }
  await store.setSessionRuntime(ctx.card.id, sessionId, "stream");
  ctx.stream = {
    sessionId,
    launch: await buildStreamLaunch(
      ctx.card.id,
      sessionId,
      account,
      hooks,
      ctx.workspacePath,
      undefined,
      ctx.launchIntent,
    ),
  };
  ctx.launchArgv = ctx.stream.launch.argv;
}

/**
 * The account id a start launches on, the user's choice as is, else the precedence pick.
 *
 * @remarks Only a picked account gives way to the chain when it is at its limit. A chosen account
 * is the user's decision and stays, and so does the usable account of a pinned active session. A
 * usable account queued on the active session comes before both picks.
 */
async function startAccountOf(ctx: SagaContext): Promise<string> {
  const card = store.getCard(ctx.card.id) ?? ctx.card;
  const active = card.sessions?.find((s) => s.id === card.activeSessionId);
  const queuedId = active?.pendingClaudeAccountId;
  if (ctx.sessionId === undefined) ctx.replacedPendingAccountId = queuedId;
  if (ctx.requestedAccountId !== undefined) return ctx.requestedAccountId;
  if (
    queuedId !== undefined &&
    (await chosenAccountRefusal(queuedId)) === null
  ) {
    if (active?.accountPinned === true) ctx.accountPinned = true;
    return queuedId;
  }
  const pinnedId =
    active?.accountPinned === true ? active.claudeAccountId : undefined;
  if (
    pinnedId !== undefined &&
    (await chosenAccountRefusal(pinnedId)) === null
  ) {
    ctx.accountPinned = true;
    return pinnedId;
  }
  const pick = await startAccountFor({
    sessionAccount: active?.claudeAccountId,
    boardDefault:
      store.getBoard(card.boardKey ?? DEFAULT_BOARD_KEY)?.policy
        .defaultAccountId ?? null,
  });
  const launchId = await launchAccountOf(pick.accountId);
  if (pinnedId !== undefined && (await registryDisplayNames()).has(pinnedId)) {
    ctx.warnings.push(
      `${await accountLabel(pinnedId)} can no longer run. Started on ${await accountLabel(launchId)}.`,
    );
  } else if (pick.warning !== undefined) ctx.warnings.push(pick.warning);
  return launchId;
}

const startClaude: SagaStep = {
  name: "starting claude",
  statusText: "Starting Claude…",
  async run(ctx) {
    const initial = store.getCard(ctx.card.id);
    const sessionId = ctx.sessionId ?? initial?.activeSessionId;
    const target = initial?.sessions?.find((s) => s.id === sessionId);
    if (ctx.codex) {
      if (!sessionId) throw new Error("Missing Codex workspace.");
      ctx.beforeCodex = await store.prepareCodexSession(ctx.card.id, sessionId);
      const prepared = store
        .getCard(ctx.card.id)
        ?.sessions?.find((s) => s.id === sessionId);
      if (prepared?.provider !== "codex")
        throw new Error("Missing Codex session.");
      ctx.stream = {
        sessionId,
        launch: {
          cwd: ctx.workspacePath,
          argv: [],
          env: {},
          startFinished: ctx.startFinished,
        },
      };
      return;
    }
    if (target?.codexStopPending)
      await streamTools.stop(target.id, undefined, "codex");
    if (target?.provider === "codex" && !target.claudeSessionId)
      await store.releaseCodexSession(ctx.card.id, target.id);
    const account = await resolveLaunchAccount(await startAccountOf(ctx));
    ctx.claudeAccountId = account.id;
    if (streamRuntimeWanted(ctx.card)) {
      await prepareStreamStart(ctx, account);
      return;
    }
    const current = store.getCard(ctx.card.id);
    const targetId = ctx.sessionId ?? current?.activeSessionId;
    if (
      targetId !== undefined &&
      current?.sessions?.find((s) => s.id === targetId)?.runtime === "stream"
    ) {
      await store.setSessionRuntime(ctx.card.id, targetId, undefined);
    }
    ctx.releaseLogin = holdClaudeLogin(account.id);
    await launchClaude({
      cardId: ctx.card.id,
      sessionId: ctx.sessionId,
      tmuxSession: "dsp-" + ctx.sessionName,
      cwd: ctx.workspacePath,
      leadingArgs: [],
      account,
      launchIntent: ctx.launchIntent,
      onCreated: () => {
        ctx.tmuxSessionCreated = true;
      },
      onHookSilent: () => {
        ctx.hookSilent = true;
      },
      onLaunched: (argv) => {
        ctx.launchArgv = argv;
      },
    });
  },
  async undo(ctx) {
    if (ctx.stream) {
      const { sessionId } = ctx.stream;
      if (ctx.beforeCodex) {
        let stopPending = false;
        try {
          await streamTools.stop(sessionId, undefined, "codex");
        } catch {
          stopPending = true;
        }
        await store.rollbackCodexSession(
          ctx.card.id,
          ctx.beforeCodex,
          stopPending,
        );
        const token = store
          .getCard(ctx.card.id)
          ?.sessions?.find((s) => s.id === sessionId)?.hookToken;
        if (token) registerHookToken(token, ctx.card.id, sessionId);
      } else {
        await streamTools.stop(sessionId).catch(() => {});
        await store
          .setSessionRuntime(ctx.card.id, sessionId, undefined)
          .catch(() => {});
      }
    }
    if (ctx.tmuxSessionCreated) {
      await killSession(`=dsp-${ctx.sessionName}`).catch(() => {});
    }
  },
};

function kickoffText(ctx: SagaContext): string {
  const repoNames = (ctx.card.workspace?.repos ?? []).map((r) =>
    path.basename(r.path),
  );
  const members = (ctx.card.memberIds ?? [])
    .map((id) => store.getCard(id))
    .filter((c): c is Card => c != null);
  return buildKickoff(ctx.card, ctx.extraDirection, repoNames, {
    reviewRepoName:
      ctx.reviewRepo === undefined ? undefined : path.basename(ctx.reviewRepo),
    restarted: ctx.restarted,
    playbookBody: ctx.playbookBody,
    members,
    builtFromBranch: ctx.inheritBaseRef,
  });
}

const sendKickoff: SagaStep = {
  name: "sending kickoff",
  statusText: "Sending kickoff…",
  async run(ctx) {
    const kickoff = kickoffText(ctx);
    if (ctx.stream) {
      await streamTools.start(
        ctx.card.id,
        ctx.stream.sessionId,
        ctx.stream.launch,
        kickoff,
      );
      return;
    }
    const session = "dsp-" + ctx.sessionName;
    await assertReplInput(session);
    const tmpFile = path.join(
      os.tmpdir(),
      `dsp-kickoff-${ctx.sessionName}-${Date.now()}.txt`,
    );
    await fsp.writeFile(tmpFile, kickoff, "utf8");
    const paneTarget = `=${session}:`;
    try {
      await loadBuffer(session, tmpFile);
      await pasteBuffer(session, paneTarget);
      await sleep(PASTE_SETTLE_MS);
      await sendKeys(paneTarget, ["Enter"]);
    } finally {
      await fsp.unlink(tmpFile).catch(() => {});
    }
    if (ctx.hookSilent === true) {
      const launchedSessionId =
        ctx.sessionId ?? store.getCard(ctx.card.id)?.activeSessionId;
      setTimeout(
        () => void recordNewestConversation(ctx.card.id, launchedSessionId),
        NEWEST_CONVERSATION_DELAY_MS,
      ).unref();
    }
  },
  async undo() {},
};

/**
 * Throw unless the pane shows the Claude Code input prompt with Claude, not the shell, in front.
 *
 * @remarks The kickoff is pasted and submitted, so a pane that shows anything else gets no
 * keys. The pane text stays out of the error on purpose.
 */
async function assertReplInput(session: string): Promise<void> {
  const paneTarget = `=${session}:`;
  const pane = await capturePane(paneTarget).catch(() => "");
  if (!READY.test(pane) || (await paneAtPrompt(paneTarget))) {
    throw new StartStepError(
      "sending kickoff",
      "the pane does not show the Claude Code input prompt",
      "generic",
    );
  }
}

export const steps: SagaStep[] = [
  prepareWorkspace,
  createWorktrees,
  startClaude,
  sendKickoff,
];

function cardProvider(
  card: Card | undefined,
  sessionId: string | undefined,
): string {
  const session = card?.sessions?.find(
    (s) => s.id === (sessionId ?? card.activeSessionId),
  );
  return session ? sessionProvider(session) : NO_SESSION_PROVIDER_ID;
}
