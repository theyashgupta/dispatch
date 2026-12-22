import fsp from "node:fs/promises";
import { run } from "../exec/index.js";

const END_OF_OPTIONS = "-".repeat(2);

/** `git worktree prune` clears stale registrations so a subsequent add doesn't hit a phantom "already used by worktree at" fatal. */
export async function worktreePrune(repoPath: string): Promise<void> {
  await run("git", ["worktree", "prune"], { cwd: repoPath });
}

export type WorktreeStatus =
  | { kind: "clean" }
  | { kind: "dirty"; count: number }
  | { kind: "orphan" }
  | { kind: "error"; stderr: string };

const ORPHAN_STDERR = ["not a git repository", "must be run in a work tree"];

/**
 * Read-only Done-cleanup preflight probe.
 *
 * @remarks A dirty worktree can refuse teardown before any destructive step runs. The caller
 * stats the worktree dir first, so a missing cwd never reaches this probe. The two verified
 * fragments `not a git repository` / `must be run in a work tree` mark an `orphan` (cleanup
 * proceeds), and any other stderr is a non-orphan `error`.
 */
export async function worktreeStatus(
  worktreePath: string,
  options?: { useCLocale: boolean },
): Promise<WorktreeStatus> {
  try {
    const { stdout } = await run(
      "git",
      ["status", "--porcelain", "--untracked-files=all"],
      {
        cwd: worktreePath,
        env: options?.useCLocale ? { LC_ALL: "C" } : undefined,
      },
    );
    const count = stdout.split("\n").filter((l) => l.trim() !== "").length;
    return count === 0 ? { kind: "clean" } : { kind: "dirty", count };
  } catch (err) {
    const stderr = ((err as { stderr?: string }).stderr ?? "").toLowerCase();
    if (ORPHAN_STDERR.some((fragment) => stderr.includes(fragment))) {
      return { kind: "orphan" };
    }
    return { kind: "error", stderr };
  }
}

/** Normal mode counts each ignored directory once even if the repository requests all files. */
export async function countIgnoredEntries(
  worktreePath: string,
): Promise<number> {
  const { stdout } = await run(
    "git",
    ["status", "--porcelain", "--ignored", "--untracked-files=normal"],
    {
      cwd: worktreePath,
      timeout: 5_000,
      killEscalationMs: 5_000,
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return stdout.split("\n").filter((line) => line.startsWith("!! ")).length;
}

export async function fetchBase(repoPath: string, base: string): Promise<void> {
  await run("git", ["fetch", END_OF_OPTIONS, "origin", base], {
    cwd: repoPath,
    timeout: 60_000,
    killEscalationMs: 5_000,
  });
}

/**
 * The argv of `git fetch`.
 *
 * @remarks The ref is built here from the digits of a positive safe integer, so no request string reaches the argv. The leading `+` lets a re-fetch move the branch when the PR head was force-pushed.
 */
export function pullFetchArgs(number: number, intoBranch: boolean): string[] {
  if (!Number.isSafeInteger(number) || number <= 0) {
    throw new Error(`Invalid pull request number: ${String(number)}`);
  }
  const digits = String(number);
  if (!/^[1-9][0-9]{0,15}$/.test(digits)) {
    throw new Error(`Invalid pull request number: ${digits}`);
  }
  const ref = intoBranch
    ? `+pull/${digits}/head:review/pr-${digits}`
    : `pull/${digits}/head`;
  return ["fetch", END_OF_OPTIONS, "origin", ref];
}

export async function fetchPullHead(
  repoPath: string,
  number: number,
): Promise<void> {
  await run("git", pullFetchArgs(number, true), {
    cwd: repoPath,
    timeout: 60_000,
    killEscalationMs: 5_000,
  });
}

/** Git refuses to fetch into the branch a worktree has checked out. */
export async function fetchPullHeadSha(
  worktreePath: string,
  number: number,
): Promise<string> {
  await run("git", pullFetchArgs(number, false), {
    cwd: worktreePath,
    timeout: 60_000,
    killEscalationMs: 5_000,
  });
  return (
    await run("git", ["rev-parse", "FETCH_HEAD"], { cwd: worktreePath })
  ).stdout.trim();
}

/** Move the checked out branch of a worktree to `sha` and discard its local changes. See docs/adr/git-ref-arguments.md. */
export async function resetHardTo(
  worktreePath: string,
  sha: string,
): Promise<void> {
  if (sha.startsWith("-")) throw new Error(`Invalid commit: ${sha}`);
  await run("git", ["reset", "--hard", sha], { cwd: worktreePath });
}

/** The merge base of `ref` and `HEAD` in `dir`. See docs/adr/git-ref-arguments.md. */
export async function mergeBase(
  dir: string,
  ref: string,
): Promise<string | null> {
  if (ref.startsWith("-")) return null;
  try {
    const { stdout } = await run("git", ["merge-base", ref, "HEAD"], {
      cwd: dir,
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

const SHA_RE = /^[0-9a-f]{7,64}$/i;

function isSha(sha: string): boolean {
  return SHA_RE.test(sha);
}

export async function commitExists(dir: string, sha: string): Promise<boolean> {
  if (!isSha(sha)) return false;
  try {
    await run("git", ["cat-file", "-e", `${sha}^{commit}`], { cwd: dir });
    return true;
  } catch {
    return false;
  }
}

/**
 * Fetch one commit by id from `origin`, and answer false when the fetch fails.
 *
 * @remarks A commit that a force push removed can be gone from the remote, so a failed fetch is
 * a normal answer and not an error.
 */
export async function fetchCommit(dir: string, sha: string): Promise<boolean> {
  if (!isSha(sha)) return false;
  try {
    await run("git", ["fetch", END_OF_OPTIONS, "origin", sha], {
      cwd: dir,
      timeout: 60_000,
      killEscalationMs: 5_000,
    });
    return true;
  } catch {
    return false;
  }
}

export async function isAncestor(
  dir: string,
  ancestor: string,
  head: string,
): Promise<boolean> {
  if (!isSha(ancestor) || !isSha(head)) return false;
  try {
    await run("git", ["merge-base", "--is-ancestor", ancestor, head], {
      cwd: dir,
    });
    return true;
  } catch {
    return false;
  }
}

export async function revList(
  dir: string,
  from: string,
  to: string,
): Promise<string[]> {
  if (!isSha(from) || !isSha(to)) return [];
  try {
    const { stdout } = await run(
      "git",
      ["rev-list", `${from}..${to}`, END_OF_OPTIONS],
      { cwd: dir },
    );
    return stdout.split("\n").filter((line) => line !== "");
  } catch {
    return [];
  }
}

export async function changedFiles(
  dir: string,
  from: string,
  to: string,
): Promise<string[]> {
  if (!isSha(from) || !isSha(to)) return [];
  try {
    const { stdout } = await run(
      "git",
      ["diff", "--name-only", "--no-renames", from, to, END_OF_OPTIONS],
      { cwd: dir },
    );
    return stdout.split("\n").filter((line) => line !== "");
  } catch {
    return [];
  }
}

export async function headSha(dir: string): Promise<string> {
  return (await run("git", ["rev-parse", "HEAD"], { cwd: dir })).stdout.trim();
}

export async function resolveCommit(
  repoPath: string,
  ref: string,
): Promise<string> {
  const { stdout } = await run(
    "git",
    ["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"],
    { cwd: repoPath },
  );
  return stdout.trim();
}

export async function createBranchRef(
  repoPath: string,
  branch: string,
  baseCommit: string,
): Promise<void> {
  await run("git", ["update-ref", "refs/heads/" + branch, baseCommit, ""], {
    cwd: repoPath,
  });
}

/** Unlike branch deletion, update-ref does not protect branches used by other checkouts. */
export async function deleteBranchRefIfUnchanged(
  repoPath: string,
  branch: string,
  baseCommit: string,
): Promise<void> {
  const ref = "refs/heads/" + branch;
  const { stdout } = await run(
    "git",
    ["worktree", "list", "--porcelain", "-z"],
    { cwd: repoPath },
  );
  if (stdout.split("\0").includes("branch " + ref)) return;
  await run("git", ["update-ref", "-d", ref, baseCommit], { cwd: repoPath });
}

export async function branchExists(
  repoPath: string,
  branch: string,
): Promise<boolean> {
  try {
    await run("git", ["rev-parse", "--verify", "refs/heads/" + branch], {
      cwd: repoPath,
    });
    return true;
  } catch {
    return false;
  }
}

export async function revParseVerify(
  repoPath: string,
  ref: string,
): Promise<boolean> {
  try {
    await run("git", ["rev-parse", "--verify", ref], { cwd: repoPath });
    return true;
  } catch {
    return false;
  }
}

/**
 * The default branch name from `origin/HEAD`, or null.
 *
 * @remarks `origin/HEAD` is frequently unset on local clones, so a missing symref swallows into
 * null (never rethrows). The caller owns the fallback order.
 */
export async function originHeadRef(repoPath: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      "git",
      ["symbolic-ref", "refs/remotes/origin/HEAD"],
      { cwd: repoPath },
    );
    const ref = stdout.trim();
    const name = ref.slice(ref.lastIndexOf("/") + 1);
    return name || null;
  } catch {
    return null;
  }
}

/**
 * The `origin` remote URL of a repository, or null when there is no origin or git fails.
 *
 * @remarks Reads the configured URL, not `git remote get-url`, which applies `insteadOf`
 * rewrites and would hide the GitHub name of a mirrored remote. Any failure swallows into null
 * so a broken repository is skipped instead of failing the poll.
 */
export async function originUrl(repoPath: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      "git",
      ["config", "--get", "remote.origin.url"],
      {
        cwd: repoPath,
      },
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/**
 * The currently checked-out branch name.
 *
 * @remarks `symbolic-ref` reads `.git/HEAD`'s symbolic target without resolving to a commit, so
 * it works on an unborn HEAD. On a detached HEAD, the fallback returns the literal string
 * `"HEAD"`.
 */
export async function currentBranch(repoPath: string): Promise<string> {
  try {
    const { stdout } = await run("git", ["symbolic-ref", "--short", "HEAD"], {
      cwd: repoPath,
    });
    return stdout.trim();
  } catch {
    const { stdout } = await run("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: repoPath,
    });
    return stdout.trim();
  }
}

/**
 * True if `worktreePath` is ALREADY registered as a worktree of `repoPath`.
 *
 * @remarks Git records worktree paths realpath-resolved, while `worktreePath` is built by
 * `path.join` which does NOT symlink-resolve. Any user symlink makes a raw string compare miss,
 * re-running `git worktree add` into the existing path, and failing fatal exit 128.
 * Realpath-resolve BOTH sides before comparing (falling back to the raw path when it doesn't
 * exist on disk).
 */
export async function worktreeRegistered(
  repoPath: string,
  worktreePath: string,
): Promise<boolean> {
  try {
    const { stdout } = await run("git", ["worktree", "list", "--porcelain"], {
      cwd: repoPath,
    });
    const target = await fsp.realpath(worktreePath).catch(() => worktreePath);
    for (const line of stdout.split("\n")) {
      if (!line.startsWith("worktree ")) continue;
      const listed = line.slice("worktree ".length);
      if (
        listed === target ||
        (await fsp.realpath(listed).catch(() => listed)) === target
      ) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function worktreeAddNewBranch(
  repoPath: string,
  worktreePath: string,
  branch: string,
  baseRef: string,
): Promise<void> {
  await run("git", ["worktree", "add", "-b", branch, worktreePath, baseRef], {
    cwd: repoPath,
  });
}

export async function worktreeAddExistingBranch(
  repoPath: string,
  worktreePath: string,
  branch: string,
): Promise<void> {
  await run("git", ["worktree", "add", END_OF_OPTIONS, worktreePath, branch], {
    cwd: repoPath,
  });
}

export async function worktreeAddDetached(
  repoPath: string,
  worktreePath: string,
  ref: string,
): Promise<void> {
  await run(
    "git",
    ["worktree", "add", "--detach", END_OF_OPTIONS, worktreePath, ref],
    { cwd: repoPath },
  );
}

/**
 * Unregisters and deletes the worktree dir.
 *
 * @remarks The branch SURVIVES (rollback deletes saga-created branches separately via
 * branchDelete). Never `rm -rf` a worktree dir (leaves prunable registrations).
 */
export async function worktreeRemove(
  repoPath: string,
  worktreePath: string,
  force = true,
): Promise<void> {
  await run(
    "git",
    [
      "worktree",
      "remove",
      ...(force ? ["--force"] : []),
      END_OF_OPTIONS,
      worktreePath,
    ],
    {
      cwd: repoPath,
    },
  );
}

/**
 * Rollback compensation for a SAGA-CREATED branch only.
 *
 * @remarks A reused pre-existing branch must never reach here.
 */
export async function branchDelete(
  repoPath: string,
  branch: string,
): Promise<void> {
  await run("git", ["branch", "-D", END_OF_OPTIONS, branch], { cwd: repoPath });
}

export async function lastCommitAt(
  worktreePath: string,
): Promise<number | null> {
  try {
    const { stdout } = await run("git", ["log", "-1", "--format=%ct"], {
      cwd: worktreePath,
      timeout: 10_000,
      killEscalationMs: 2_000,
    });
    const seconds = Number.parseInt(stdout.trim(), 10);
    return Number.isFinite(seconds) ? seconds * 1000 : null;
  } catch {
    return null;
  }
}

/**
 * The realpath of the git common dir behind the checkout at `dir`, or null when it is not one.
 *
 * @remarks A main checkout and every worktree cut from it report the same common dir, so this is
 * the identity that tells "two repos" apart from "one repo in two folders".
 */
export async function gitCommonDir(dir: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      { cwd: dir },
    );
    const commonDir = stdout.trim();
    return await fsp.realpath(commonDir).catch(() => commonDir);
  } catch {
    return null;
  }
}

export async function isMainCheckout(dir: string): Promise<boolean> {
  try {
    const { stdout } = await run(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-common-dir", "--git-dir"],
      { cwd: dir },
    );
    const [commonDir, gitDir] = stdout.trim().split("\n");
    return commonDir !== undefined && commonDir === gitDir;
  } catch {
    return false;
  }
}

/**
 * True when `dir` is the top folder of a git working tree.
 *
 * @remarks A folder inside another repository answers false, so a board subfolder under a parent repository still gets its own repository.
 */
export async function isRepositoryTop(dir: string): Promise<boolean> {
  try {
    const { stdout } = await run("git", ["rev-parse", "--show-cdup"], {
      cwd: dir,
    });
    return stdout.trim() === "";
  } catch {
    return false;
  }
}

export async function initMainRepository(dir: string): Promise<void> {
  await run("git", ["init", "-b", "main"], { cwd: dir });
}

/**
 * Add one empty commit in `dir`.
 *
 * @remarks A new repository needs a commit before a worktree can be cut from its branch. The
 * commit uses the git identity of the user, and git fails when none is set. Signing and hooks
 * are off, so a signing prompt or a hook cannot fail this local init commit.
 */
export async function commitEmpty(dir: string): Promise<void> {
  await run(
    "git",
    [
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--allow-empty",
      "--no-verify",
      "-m",
      "Initial commit",
    ],
    { cwd: dir },
  );
}
