import fsp from "node:fs/promises";
import { run } from "../exec/index.js";

const END_OF_OPTIONS = "-".repeat(2);

/**
 * `git worktree prune` — clears stale registrations (e.g. a worktree dir removed by hand)
 * so a subsequent add doesn't hit a phantom "already used by worktree at" fatal. Cheap + always safe.
 */
export async function worktreePrune(repoPath: string): Promise<void> {
  await run("git", ["worktree", "prune"], { cwd: repoPath });
}

/** Discriminated outcome of the Done-cleanup preflight probe (PRE-01/PRE-04). */
export type WorktreeStatus =
  | { kind: "clean" }
  | { kind: "dirty"; count: number }
  | { kind: "orphan" }
  | { kind: "error"; stderr: string };

const ORPHAN_STDERR = ["not a git repository", "must be run in a work tree"];

/**
 * Read-only Done-cleanup preflight probe (PRE-01): `git status --porcelain --untracked-files=all`
 * counts every modified, staged, and untracked path; zero lines is `clean`, any lines is `dirty`
 * with that count, so a dirty worktree can refuse teardown before any destructive step runs. On a
 * thrown error it classifies strictly on the git stderr (PRE-04): the two verified fragments
 * `not a git repository` / `must be run in a work tree` mark an `orphan` (a stale registration or a
 * repo already gone — cleanup proceeds), and any other stderr is a non-orphan `error`. The `run`
 * chokepoint drops `.code`/`.exitCode`/`.signal`, so `.stderr` is the only classification signal.
 * The caller stats the worktree dir first, so a missing cwd never reaches this probe.
 */
export async function worktreeStatus(
  worktreePath: string,
): Promise<WorktreeStatus> {
  try {
    const { stdout } = await run(
      "git",
      ["status", "--porcelain", "--untracked-files=all"],
      { cwd: worktreePath },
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

/**
 * `git fetch origin <base>` — refresh the base ref before cutting a worktree.
 * On a missing/unreachable ref git exits non-zero (`fatal: couldn't find remote ref <base>`);
 * the caller catches and falls back to the local base with a recorded warning.
 */
export async function fetchBase(repoPath: string, base: string): Promise<void> {
  await run("git", ["fetch", END_OF_OPTIONS, "origin", base], {
    cwd: repoPath,
    timeout: 60_000,
    killEscalationMs: 5_000,
  });
}

/**
 * The argv of `git fetch` of the head of pull request `number` from `origin`, into `review/pr-<number>` when `intoBranch` is true.
 *
 * @remarks The ref is built here from the digits of a positive safe integer, so no request string
 * reaches the argv. The leading `+` lets a re-fetch move the branch when the PR head was force-pushed.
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

/** Fetch the head of pull request `number` from `origin` into the local branch `review/pr-<number>`. */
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

/**
 * Fetch the head of pull request `number` into `FETCH_HEAD` of a review worktree and answer its sha.
 *
 * @remarks No local branch is the destination, because git refuses to fetch into the branch a
 * worktree has checked out.
 */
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

/**
 * Move the checked out branch of a worktree to `sha` and discard its local changes.
 *
 * @remarks `git reset --hard` reads arguments after `--` as paths and refuses them, so a `sha`
 * that starts with `-` throws instead.
 */
export async function resetHardTo(
  worktreePath: string,
  sha: string,
): Promise<void> {
  if (sha.startsWith("-")) throw new Error(`Invalid commit: ${sha}`);
  await run("git", ["reset", "--hard", sha], { cwd: worktreePath });
}

/**
 * The merge base of `ref` and `HEAD` in `dir`, or null when git finds none or fails.
 *
 * @remarks `git merge-base` takes no `--`, so a ref that starts with `-` answers null instead.
 */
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

/** True for a commit id that is safe as a git argv value. */
function isSha(sha: string): boolean {
  return SHA_RE.test(sha);
}

/** True when the commit `sha` is in the object store of `dir`. */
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
 * @remarks A commit that a force push removed can be gone from the remote, so a failed fetch is a
 * normal answer and not an error.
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

/** True when the commit `ancestor` is an ancestor of `head` (or the same commit); false on any failure. */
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

/** The commits of `from..to`, newest first, or an empty list when git fails. */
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

/** The names of the files that `from..to` changed, or an empty list when git fails. */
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

/** The commit `HEAD` names in `dir`. */
export async function headSha(dir: string): Promise<string> {
  return (await run("git", ["rev-parse", "HEAD"], { cwd: dir })).stdout.trim();
}

/**
 * True if a LOCAL branch named `branch` exists. Uses `rev-parse --verify refs/heads/<branch>`;
 * swallows the failure into `false` (never rethrows) — this is a probe, not an operation.
 */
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

/**
 * True if an arbitrary ref resolves (same swallow-pattern as branchExists).
 * Used for the local-base fallback check when `git fetch origin <base>` fails.
 */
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
 * The default branch name from `origin/HEAD` (e.g. `refs/remotes/origin/main` -> `main`), or null.
 * `origin/HEAD` is frequently unset on local clones, so a missing symref swallows into null (never
 * rethrows) — this is a probe, not an operation. The caller owns the fallback order.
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
 * @remarks Reads the configured URL, not `git remote get-url`, which applies `insteadOf` rewrites and
 * would hide the GitHub name of a mirrored remote. Any failure swallows into null so a broken
 * repository is skipped instead of failing the poll.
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
 * The currently checked-out branch name — the reliable final fallback when no default branch can
 * be detected from the remote or the conventional names.
 * @remarks Tries `symbolic-ref` first: it reads `.git/HEAD`'s symbolic target without resolving to
 * a commit, so it works on an unborn HEAD (a freshly-`git init`'d repo with zero commits), where
 * `rev-parse --abbrev-ref HEAD` fatals with "ambiguous argument 'HEAD'". Falls back to
 * `rev-parse --abbrev-ref HEAD` on failure, preserving the existing detached-HEAD behavior
 * (`symbolic-ref` fails there too, and the fallback returns the literal string `"HEAD"`).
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
 * True if `worktreePath` is ALREADY registered as a worktree of `repoPath` (restart idempotency,
 * 05-RESEARCH Probe 4: `git worktree add` on an existing path fails fatal exit 128). Parses
 * `git worktree list --porcelain`, whose per-worktree stanza opens with a literal
 * `worktree <absolute-path>` line. git records worktree paths realpath-resolved
 * (`real_pathdup`), while `worktreePath` is built by `path.join` from the CONFIGURED
 * `workspaceRoot` — which `path.join` normalizes but does NOT symlink-resolve. On macOS a
 * `/tmp`/`/var` root (→ `/private/…`) or any user symlink makes a raw string compare miss,
 * returning false, re-running `git worktree add` into the existing path, and failing fatal
 * exit 128 (the exact failure this probe exists to prevent). So realpath-resolve BOTH sides
 * before comparing (falling back to the raw path when it doesn't exist on disk). Same
 * swallow-to-boolean shape as revParseVerify: any subprocess failure returns false ("not
 * registered"), so the normal add path runs and surfaces a real error there rather than here.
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

/**
 * Create a NEW branch and attach a worktree in one step, cut from `baseRef`:
 *   `git worktree add -b <branch> <worktreePath> <baseRef>`
 * (git also sets up tracking automatically when baseRef is `origin/<base>`).
 */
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

/**
 * Attach a worktree onto an EXISTING branch (the locked "reuse" path):
 *   `git worktree add <worktreePath> <branch>`
 *
 * If that branch is already checked out in a live worktree, git fails (post-prune, so it's
 * genuinely live) with the fatal:  `is already used by worktree at`
 * The saga (Plan 03) string-matches that stderr fragment to pick the `branch-conflict` variant.
 */
export async function worktreeAddExistingBranch(
  repoPath: string,
  worktreePath: string,
  branch: string,
): Promise<void> {
  await run("git", ["worktree", "add", END_OF_OPTIONS, worktreePath, branch], {
    cwd: repoPath,
  });
}

/** Attach a worktree with a detached `HEAD` at `ref`: `git worktree add --detach <worktreePath> <ref>`. */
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
 * `git worktree remove --force <worktreePath>` — rollback compensation. Unregisters and
 * deletes the worktree dir; the branch SURVIVES (rollback deletes saga-created branches
 * separately via branchDelete). Never `rm -rf` a worktree dir (leaves prunable registrations).
 */
export async function worktreeRemove(
  repoPath: string,
  worktreePath: string,
): Promise<void> {
  await run(
    "git",
    ["worktree", "remove", "--force", END_OF_OPTIONS, worktreePath],
    {
      cwd: repoPath,
    },
  );
}

/**
 * `git branch -D <branch>` — rollback compensation for a SAGA-CREATED branch only.
 * A reused pre-existing branch must never reach here (ctx bookkeeping enforces that in Plan 03).
 */
export async function branchDelete(
  repoPath: string,
  branch: string,
): Promise<void> {
  await run("git", ["branch", "-D", END_OF_OPTIONS, branch], { cwd: repoPath });
}

/**
 * Read HEAD's committer time in `worktreePath` as epoch ms, or null when it is not a readable repo.
 *
 * @remarks Never throws: a probe failure reads as null.
 */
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

/**
 * True when `dir` is the main checkout of its repo rather than a worktree of it.
 *
 * @remarks A main checkout's git dir IS the common dir, while a worktree's git dir sits under
 * `<common dir>/worktrees/`. Asking git keeps the answer off the filesystem API.
 */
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
 * @remarks A folder inside another repository answers false, so a board subfolder under a parent
 * repository still gets its own repository. `--show-cdup` is empty at the top, so no path compare
 * is needed.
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
 * @remarks A new repository needs a commit before a worktree can be cut from its branch. The commit
 * uses the git identity of the user, and git fails when none is set. Signing and hooks are off,
 * so a signing prompt or a hook cannot fail this local init commit.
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
