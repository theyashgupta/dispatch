import path from "node:path";
import {
  branchExists,
  fetchBase,
  resolveCommit,
  revParseVerify,
  worktreeAddExistingBranch,
  worktreeAddNewBranch,
  worktreeRegistered,
  worktreePrune,
} from "./git.js";

const repoLocks = new Map<string, Promise<void>>();

/**
 * Run `fn` after every earlier holder of `key` has settled.
 *
 * @remarks Concurrent `git worktree add -b` calls in one repository fail on the lock of
 * `.git/config`. A failed holder does not block the next one. A second Dispatch process on the
 * same repository is not covered.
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

function stderrOf(err: unknown): string {
  const e = err as Error & { stderr?: string };
  return e.stderr && e.stderr.length > 0 ? e.stderr : e.message;
}

export class WorktreeCutError extends Error {
  readonly stderr: string;
  readonly variant: "generic" | "config" | "branch-conflict" | "branch-exists";
  /** Only a failed add for a previously absent chat branch can authorize cleanup by commit. */
  readonly newBranchBase?: string;
  constructor(
    stderr: string,
    variant: WorktreeCutError["variant"],
    newBranchBase?: string,
  ) {
    super(stderr);
    this.newBranchBase = newBranchBase;
    this.stderr = stderr;
    this.variant = variant;
    this.name = "WorktreeCutError";
  }
}

interface CutOptions {
  repoPath: string;
  worktreePath: string;
  base: string;
  branch: string;
  inheritBaseRef?: string;
  onExistingBranch: "attach" | "refuse";
  warn: (message: string) => void;
}

export async function cutWorktree({
  repoPath,
  worktreePath,
  branch,
  base,
  inheritBaseRef,
  onExistingBranch,
  warn,
}: CutOptions): Promise<"registered" | "created" | "attached"> {
  await worktreePrune(repoPath);
  if (await worktreeRegistered(repoPath, worktreePath)) return "registered";
  if (onExistingBranch === "refuse" && (await branchExists(repoPath, branch)))
    throw new WorktreeCutError("The branch already exists.", "branch-exists");
  let baseRef: string;
  if (
    inheritBaseRef != null &&
    (await revParseVerify(repoPath, "refs/heads/" + inheritBaseRef))
  ) {
    baseRef = inheritBaseRef;
  } else {
    if (inheritBaseRef != null) {
      warn(
        `inherited branch ${inheritBaseRef} not found in ${path.basename(repoPath)}, cut from ${base}`,
      );
    }
    try {
      await fetchBase(repoPath, base);
      baseRef = "origin/" + base;
    } catch (err) {
      warn(
        `git fetch origin ${base} failed in ${path.basename(repoPath)}, cut from local ${base}`,
      );
      const hasLocalBase = await revParseVerify(repoPath, "refs/heads/" + base);
      if (!hasLocalBase) {
        throw new WorktreeCutError(stderrOf(err), "config");
      }
      baseRef = base;
    }
  }

  if (await branchExists(repoPath, branch)) {
    if (onExistingBranch === "refuse")
      throw new WorktreeCutError("The branch already exists.", "branch-exists");
    try {
      await worktreeAddExistingBranch(repoPath, worktreePath, branch);
    } catch (err) {
      const raw = stderrOf(err);
      if (raw.includes("is already used by worktree at")) {
        throw new WorktreeCutError(
          `Branch ${branch} is attached to another worktree.\n${raw}`,
          "branch-conflict",
        );
      }
      throw new WorktreeCutError(raw, "generic");
    }
    return "attached";
  } else {
    const newBranchBase =
      onExistingBranch === "refuse"
        ? await resolveCommit(repoPath, baseRef)
        : undefined;
    try {
      await worktreeAddNewBranch(repoPath, worktreePath, branch, baseRef);
    } catch (err) {
      const raw = stderrOf(err);
      if (
        onExistingBranch === "refuse" &&
        /a branch named .* already exists/i.test(raw) &&
        !(await worktreeRegistered(repoPath, worktreePath))
      )
        throw new WorktreeCutError(raw, "branch-exists");
      throw new WorktreeCutError(raw, "generic", newBranchBase);
    }
    return "created";
  }
}
