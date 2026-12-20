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
  branchExists,
  fetchBase,
  fetchPullHead,
  gitCommonDir,
  revParseVerify,
  worktreeAddExistingBranch,
  worktreeAddNewBranch,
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
  registryDisplayNames,
  resolveLaunchAccount,
  type LaunchAccount,
} from "./claude-accounts.js";
import {
  chosenAccountRefusal,
  startAccountFor,
} from "../../modules/accounts/index.js";
import {
  DEFAULT_PROVIDER_ID,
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

/** Linear identifier shape (defense-in-depth; the route also validates before we reach here). */
const IDENTIFIER_RE = /^[A-Za-z0-9]+-\d+$/;

const TRUST_NO_FOCUSED = /❯\s*(?:\d+\.\s*)?No, exit/;
/**
 * Bypass Permissions mode dialog (57-RESEARCH item 5, live-probed on Claude Code v2.1.214):
 * its default-focused option is "1. No, exit", not an accept — a blind Enter here would exit
 * the CLI outright, which is the actual mechanism behind the pre-fix first-ever-launch
 * repl-timeout. Requires its own detection and its own probe-verified accept sequence.
 */
const BYPASS_DIALOG = /Bypass Permissions mode/;
/**
 * Resume-mode dialog Claude Code shows for a large or old `--resume` target (summary vs full).
 *
 * @remarks Enter takes the recommended default (resume from summary). Left unanswered it looks
 * like a hang, and the readiness poll used to time out and tear the resumed session down.
 */
const RESUME_DIALOG = /Resume from summary|Resume full session as-is/;
export { READY };

/**
 * Claude's refusal when `--resume <id>` or `--continue` names a conversation whose transcript
 * was never flushed (a session killed seconds after its first prompt). Claude prints it and exits,
 * so the pane is back at the shell prompt; matching it fails the readiness poll at once instead
 * of after the 30s budget, and lets the caller drop the recorded id.
 */
export const RESUME_MISSING = /No conversation found/;

const READINESS_TIMEOUT_MS = 30_000;
const POLL_INTERVAL_MS = 500;
const LAUNCH_CLEAR_MS = 3_000;
const LAUNCH_CLEAR_POLL_MS = 150;
const PASTE_SETTLE_MS = 500;
const NEWEST_CONVERSATION_DELAY_MS = 5_000;
const NPM_CI_TIMEOUT_MS = 10 * 60_000;

/**
 * Mutable saga bookkeeping. `run` records creations here; `undo` compensates against these
 * fields ONLY — never against values re-derived from the identifier (Pitfall 3).
 */
export interface SagaContext {
  card: Card;
  identifier: string;
  /**
   * The single naming token for this saga run: `card.identifier` for a card's first session, or
   * `` `${card.identifier}-${ordinal}` `` for session N. `identifier` beside it stays the BARE
   * ticket id because `IDENTIFIER_RE` validates that field and rejects a second hyphen-digit
   * group. The tmux session name, the branch name and the worktree directory are all functions of
   * `sessionName` and of nothing else, so they cannot disagree.
   */
  sessionName: string;
  /**
   * The reserved session's id; `undefined` for a card's first session. Not read by any step in
   * this plan — it exists so the runner can address `completeStart`/`rollbackReservedSession`
   * from one place, and so a later plan's retry/coalesce work has a home on `ctx`.
   */
  sessionId: string | undefined;
  /** Set by Step 1; consumed by later steps and by the runner's completeStart. */
  workspacePath: string;
  extraDirection: string;
  config: Config;
  createdWorkspaceDir: boolean;
  createdWorktrees: { repoPath: string; worktreePath: string }[];
  createdBranches: { repoPath: string; branch: string }[];
  tmuxSessionCreated: boolean;
  requestedAccountId?: string;
  /** The Claude account the REPL launched on, set by the start-claude step for `completeStart`. */
  claudeAccountId?: string;
  accountPinned?: true;
  replacedPendingAccountId?: string | undefined;
  hookSilent?: boolean;
  launchArgv?: string[];
  /**
   * True when this saga run is a RESTART of a previously-lost session (card.sessionLost). Threads
   * into the kickoff so the agent is told to `git status` first; also the condition under which an
   * already-registered worktree is expected (createWorktrees skips it rather than failing exit 128).
   */
  restarted: boolean;
  /**
   * Body of the selected playbook, resolved server-side by name; threaded into buildKickoff so the
   * saga kickoff uses it. Undefined ⇒ the playbook-less fallback that keeps the code.md path byte-
   * identical to today's kickoff.
   */
  playbookBody?: string;
  /** Non-fatal notices (e.g. fetch-fallback) surfaced on the card after a successful start. */
  warnings: string[];
  /**
   * The inherited parent session's branch, present only on an inherited start. A git REF (a
   * branch name), not a session id — `createWorktrees` needs a ref to build from, never a
   * record. Captured ONCE by the reserve step from `ReservedSession.parentBranch` and never
   * re-read from the store mid-saga, so there is no window for the parent's branch to change
   * out from under a running saga. LOCAL-ONLY: dispatch never pushes, so `origin/<this>` does
   * not exist — a consumer must not attempt to fetch it.
   */
  inheritBaseRef?: string;
  /** A new-session request's merged start intent; the card's stored intent is not written for it. */
  launchIntent?: NonNullable<Card["startIntent"]>;
  reviewRepo?: string;
  stream?: { sessionId: string; launch: StreamLaunch };
}

type StartVariant = NonNullable<StartError["variant"]>;

/** A structured saga failure carrying the failed step, its stderr payload, and the UI variant. */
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
  /** Machine name → drives StartError.step. */
  name: string;
  /** Card line-3 copy while this step runs. */
  statusText: string;
  run(ctx: SagaContext): Promise<void>;
  /** Idempotent; operates only on ctx bookkeeping; swallows its own errors. */
  undo(ctx: SagaContext): Promise<void>;
}

/** Read `.stderr` off a thrown adapter error (execFile attaches it), falling back to the message. */
function stderrOf(err: unknown): string {
  const e = err as Error & { stderr?: string };
  return e.stderr && e.stderr.length > 0 ? e.stderr : e.message;
}

/**
 * The sessions folder of the card's board, or null when the board has none.
 *
 * @remarks The default board keeps `Config.workspaceRoot`; any other board uses its own row.
 */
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
 * @remarks A restart after a board move must reuse the folder under the source board's root, where
 * the branch's worktree already sits. A new session (`sessionId` set), a renamed one or a removed folder builds fresh.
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

const repoLocks = new Map<string, Promise<void>>();

/**
 * Run `fn` after every earlier holder of `key` has settled, so one repository sees one saga's git calls at a time.
 *
 * @remarks Concurrent `git worktree add -b` calls in one repository fail on the lock of `.git/config`. A failed holder does not block the next one, and the map entry is deleted once the chain is idle. ponytail: in-process only, a second Dispatch process on the same repository is not covered.
 */
export async function withRepoLock<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const held = (repoLocks.get(key) ?? Promise.resolve()).then(fn);
  const tail = held.then(
    () => {},
    () => {},
  );
  repoLocks.set(key, tail);
  try {
    return await held;
  } finally {
    if (repoLocks.get(key) === tail) repoLocks.delete(key);
  }
}

async function createRepoWorktree(
  ctx: SagaContext,
  repoPath: string,
  base: string,
  reviewNumber?: number,
): Promise<void> {
  await worktreePrune(repoPath);

  const worktreePath = buildWorktreePath(ctx.workspacePath, repoPath);

  if (await worktreeRegistered(repoPath, worktreePath)) {
    return;
  }

  if (reviewNumber !== undefined) {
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

  let baseRef: string;
  const inheritedLocally =
    ctx.inheritBaseRef != null &&
    (await revParseVerify(repoPath, "refs/heads/" + ctx.inheritBaseRef));
  if (inheritedLocally) {
    baseRef = ctx.inheritBaseRef as string;
  } else {
    if (ctx.inheritBaseRef != null) {
      ctx.warnings.push(
        `inherited branch ${ctx.inheritBaseRef} not found in ${path.basename(repoPath)}, cut from ${base}`,
      );
    }
    try {
      await fetchBase(repoPath, base);
      baseRef = "origin/" + base;
    } catch (err) {
      ctx.warnings.push(
        `git fetch origin ${base} failed in ${path.basename(repoPath)}, cut from local ${base}`,
      );
      const hasLocalBase = await revParseVerify(repoPath, "refs/heads/" + base);
      if (!hasLocalBase) {
        throw new StartStepError("creating worktrees", stderrOf(err), "config");
      }
      baseRef = base;
    }
  }

  if (await branchExists(repoPath, ctx.sessionName)) {
    try {
      await worktreeAddExistingBranch(repoPath, worktreePath, ctx.sessionName);
    } catch (err) {
      const raw = stderrOf(err);
      if (raw.includes("is already used by worktree at")) {
        throw new StartStepError(
          "creating worktrees",
          `Branch ${ctx.sessionName} is attached to another worktree.\n${raw}`,
          "branch-conflict",
        );
      }
      throw new StartStepError("creating worktrees", raw, "generic");
    }
    ctx.createdWorktrees.push({ repoPath, worktreePath });
  } else {
    try {
      await worktreeAddNewBranch(
        repoPath,
        worktreePath,
        ctx.sessionName,
        baseRef,
      );
    } catch (err) {
      throw new StartStepError("creating worktrees", stderrOf(err), "generic");
    }
    ctx.createdWorktrees.push({ repoPath, worktreePath });
    ctx.createdBranches.push({ repoPath, branch: ctx.sessionName });
  }
}

/**
 * Run `npm ci` in a worktree that has a `package-lock.json` and no `node_modules`.
 *
 * @remarks The start waits for the full install, which takes minutes for a large lock file, so the
 * first check of the session finds its dependencies. `NODE_ENV` is removed because the server runs
 * with `production`, which makes `npm ci` skip dev dependencies. A failure is a warning, never a
 * failed start.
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
 * @remarks Matches by remote name, not by position or folder name: the Start dialog may send any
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

/**
 * Poll a pane until its root shell sits at its interactive prompt for two consecutive polls,
 * throwing on the readiness budget with the pane contents.
 *
 * @remarks The launch line is typed, so it must not land while the shell's rc files still run: a
 * PIN prompt or a `read` later in the rc would take it as input. The shell owning the terminal is
 * not enough, because the shell owns it while it runs its own rc code; only the line editor at the
 * prompt puts the tty in raw mode, so a cooked or unreadable tty counts as not ready.
 */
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

/** Refresh the workspace files before each terminal or stream launch. */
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
  );
  if (created) {
    await newSession(tmuxSession, cwd, [], {
      ...launch.env,
      [SHELL_SESSION_ENV]: "1",
    });
    input.onCreated?.();
  }
  await awaitShellPrompt(tmuxSession);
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

/** Record on the session the model and effort a typed launch line starts claude with. */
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

/**
 * Mint and register a fresh hook token for the session about to be created, or clear the
 * card's hook channel when hooks are off.
 *
 * @remarks `store.mintHookChannel` persists the token AND reports which session it landed on,
 * and only then is it registered, so no token can be registered before its session exists
 * (`WR-03`). The previous token is revoked only when the launch targets the ACTIVE session: a
 * reserved sibling has never held one, and reading the card's flat mirror for it would revoke
 * the live sibling's token (`F-96-A`).
 */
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

/**
 * The hooks layer for a launch into a session that already exists: the card's current token,
 * or none when hooks are off or the card holds no token.
 */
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
 * Build the claude argv and env every launch site shares: the resolved binary, the Settings
 * arguments, the hooks settings layer, and the account config dir.
 *
 * @remarks The cross-session inbound value comes from the card as stored now, not from the
 * caller's copy, because a start saga saves the start intent after it read the card. A given
 * `launchIntent` replaces the card's stored intent, for a new session whose request fields are
 * never written to the card.
 */
export async function buildLaunch(
  account: LaunchAccount,
  leadingArgs: string[],
  hooks: LaunchHooks,
  card?: Card,
  launchIntent?: NonNullable<Card["startIntent"]>,
  modelChoice?: Session["modelChoice"],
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
  return getProvider(DEFAULT_PROVIDER_ID).tuiCommand({
    claudePath: await getProvider(DEFAULT_PROVIDER_ID).detect(),
    claudeArgs: args.claudeArgs,
    leadingArgs: args.leadingArgs,
    settingsPath: hookSettingsPath(inbound),
    hooks,
    configDir: account.configDir,
  });
}

/**
 * Type a claude argv into a session's shell as one pty-shimmed, quoted line, then press `Enter`.
 *
 * @remarks `C-u` discards anything the person had half-typed at the prompt and `C-l` clears the
 * screen; both are line-editor keys, never history entries. The line waits up to 3 s for the old
 * READY or RESUME_MISSING text to leave the pane, so `awaitReplReady` cannot match it, and goes
 * out regardless when the wait runs out or a capture fails.
 */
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
 * @remarks Same shape as {@link typeLaunchLine}: the caller decides that the pane is at its prompt.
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
 * True when a start on this card runs the stream runtime: the board asks for it and hooks are on.
 *
 * @remarks Loop and group cards stay on tmux, because the loop supervisor drives them through the pane.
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
 * Build the argv, env and cwd of a stream child, resuming `resumeId` when given.
 *
 * @remarks The env is the whole child env, not a layer: the server env minus `NODE_ENV` and the
 * server's own tmux, Claude and Dispatch variables, plus the launch env with the hook variables and
 * the account `CLAUDE_CONFIG_DIR`. `PATH` stays the server's, which the service install captured
 * from the user's shell.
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
  const launch = await buildLaunch(
    account,
    resumeId === undefined ? [] : ["--resume", resumeId],
    hooks,
    store.getCard(cardId),
    launchIntent,
    modelChoice,
  );
  return {
    argv: [...launch.argv, ...STREAM_ARGS],
    env: streamChildEnv(launch.env),
    cwd,
    accountId: account.id,
  };
}

/**
 * Build the launch of a stream session that restarts after its process ended.
 *
 * @remarks The account is read from the session record now, after its queued account is applied, so
 * the relaunch lands on the account a move or a pick wrote. A kept hook token is registered again
 * because boot only re-registers tokens of live tmux sessions, and a token a revive cleared is
 * minted anew.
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
 * Mark the start's session as a stream session and record its launch for the kickoff step.
 *
 * @remarks The process starts in the kickoff step, because `startStream` takes the kickoff as its
 * first message.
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
 * The account id a start launches on: the user's choice as is, else the precedence pick.
 *
 * @remarks Only a picked account gives way to the chain when it is at its limit; a chosen account
 * is the user's decision and stays, and so does the usable account of a pinned active session. A
 * usable account queued on the active session comes before both picks. A pick that skipped a
 * removed or unusable account adds a card warning.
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

/**
 * Saga Step 3: resolve the launch account, then delegate to {@link launchClaude}, or prepare a
 * stream session when the board runs the stream runtime.
 *
 * @remarks {@link startAccountOf} decides the account and when the chain may swap it.
 * `undo` kills with the session-level exact-match target (`=<name>`, no colon); the
 * pane-level targets inside `launchClaude` carry the trailing colon (`NEW-13`). A tmux start on a
 * session that last ran the stream runtime clears its runtime mark, so its input goes to the pane.
 */
const startClaude: SagaStep = {
  name: "starting claude",
  statusText: "Starting Claude…",
  async run(ctx) {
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
      await streamTools.stop(sessionId).catch(() => {});
      await store
        .setSessionRuntime(ctx.card.id, sessionId, undefined)
        .catch(() => {});
    }
    if (ctx.tmuxSessionCreated) {
      await killSession(`=dsp-${ctx.sessionName}`).catch(() => {});
    }
  },
};

/** The kickoff prompt of a start. */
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
 * @remarks The kickoff is pasted and submitted, so a pane that shows anything else, such as a
 * shell or a PIN prompt, gets no keys. The pane text stays out of the error on purpose.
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

/** The four steps, in forward execution order. */
export const steps: SagaStep[] = [
  prepareWorkspace,
  createWorktrees,
  startClaude,
  sendKickoff,
];
