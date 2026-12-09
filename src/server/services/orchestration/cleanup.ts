import path from "node:path";
import fsp from "node:fs/promises";
import { boardRepository as store } from "../../store/board-repository.js";
import { killTtyd } from "../../adapters/ttyd.js";
import { killSession } from "../../adapters/tmux.js";
import {
  worktreeRemove,
  worktreePrune,
  worktreeStatus,
} from "../../adapters/git.js";
import { worktreePath as buildWorktreePath } from "../domain/workspace-paths.js";
import { continueSession } from "./pause-card.js";
import { sendStream, stopStream, streamBusy } from "./stream-session.js";

/**
 * Env-gated measurement instrumentation for the perf-cleanup harness (PERF-01), dead on every
 * normal path: `perfCleanup` is the only allocation that exists when `DISPATCH_PERF_CLEANUP` is
 * unset, and it is read nowhere else in {@link cleanupWorkspace} besides the timing brackets and
 * the final stderr dump, both of which are no-ops when it is `false`.
 * @remarks Mirrors `src/server/adapters/exec.ts`'s `DISPATCH_PERF_EXEC`/`DISPATCH_PERF_EXEC_DUMP`
 * shape exactly, so `scripts/perf-cleanup.mjs` can reuse the same stderr-dump-line idiom
 * `scripts/perf-subproc.mjs` already parses for that sibling harness.
 */
const perfCleanup = process.env.DISPATCH_PERF_CLEANUP === "1";

export const streamTools = {
  stop: stopStream,
  send: sendStream,
  busy: streamBusy,
};

/**
 * Kill a session's ttyd, then its tmux session by exact name (`NEW-14` order).
 * @remarks Idempotent: an untracked ttyd or an already-gone tmux session is a no-op.
 */
export async function killSessionProcesses(
  tmuxSession: string | undefined,
): Promise<void> {
  if (!tmuxSession) return;
  await continueSession(tmuxSession);
  killTtyd(tmuxSession);
  await killSession(`=${tmuxSession}`);
}

/**
 * The dirty-worktree preflight (CLEAN-07): which repos still hold uncommitted work.
 * @remarks Fanned out across repos with `Promise.allSettled`. A missing worktree is clean; a
 * status probe that throws or reports an error is flagged as `nonOrphanError`, never as clean.
 */
export async function dirtyRepos(
  workspacePath: string,
  repoPaths: string[],
): Promise<{
  blocked: { repo: string; count: number }[];
  nonOrphanError: boolean;
}> {
  const blocked: { repo: string; count: number }[] = [];
  let nonOrphanError = false;
  const results = await Promise.allSettled(
    repoPaths.map(async (repoPath) => {
      const worktreePath = buildWorktreePath(workspacePath, repoPath);
      const exists = await fsp.stat(worktreePath).then(
        () => true,
        () => false,
      );
      if (!exists) return null;
      return worktreeStatus(worktreePath);
    }),
  );
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      nonOrphanError = true;
      return;
    }
    const st = r.value;
    if (!st) return;
    if (st.kind === "dirty") {
      blocked.push({ repo: path.basename(repoPaths[i]), count: st.count });
    } else if (st.kind === "error") {
      nonOrphanError = true;
    }
  });
  return { blocked, nonOrphanError };
}

/**
 * Remove a workspace's worktrees, then its folder, then prune, in the locked `NEW-14` order.
 * @remarks Branches are never touched. Timings are populated only under `DISPATCH_PERF_CLEANUP`.
 * @returns the basenames that failed, with `"workspace folder"` standing for the rm step.
 */
export async function removeWorkspaceFiles(
  workspacePath: string,
  repoPaths: string[],
): Promise<{
  failures: string[];
  worktreeRemoveMs: number;
  fsRmMs: number;
  pruneMs: number;
}> {
  const failures: string[] = [];
  const removeT0 = perfCleanup ? performance.now() : 0;
  const removeResults = await Promise.allSettled(
    repoPaths.map(async (repoPath) => {
      const worktreePath = buildWorktreePath(workspacePath, repoPath);
      const exists = await fsp.stat(worktreePath).then(
        () => true,
        () => false,
      );
      if (!exists) return;
      await worktreeRemove(repoPath, worktreePath);
    }),
  );
  removeResults.forEach((r, i) => {
    if (r.status === "rejected") failures.push(path.basename(repoPaths[i]));
  });
  const worktreeRemoveMs = perfCleanup ? performance.now() - removeT0 : 0;

  const rmT0 = perfCleanup ? performance.now() : 0;
  await fsp
    .rm(workspacePath, { recursive: true, force: true })
    .catch(() => failures.push("workspace folder"));
  const fsRmMs = perfCleanup ? performance.now() - rmT0 : 0;

  const pruneT0 = perfCleanup ? performance.now() : 0;
  await Promise.allSettled(
    repoPaths.map((repoPath) => worktreePrune(repoPath)),
  );
  const pruneMs = perfCleanup ? performance.now() - pruneT0 : 0;
  return { failures, worktreeRemoveMs, fsRmMs, pruneMs };
}

/**
 * Tear down ONE session's workspace: kill ttyd + the tmux session, remove each repo's worktree, and
 * remove the per-ticket workspace folder — ALWAYS keeping branches. Idempotent / no-op tolerant: a
 * session with no tmux and no workspace skips every step and still calls finishCleanup (quiet 202).
 * On any partial failure records a muted cleanupWarning instead of finishing quietly.
 * @remarks Session-addressed (`LIFE-01`): `sessionId` names the target explicitly, resolved ONCE —
 * `resolvedId = sessionId ?? card.activeSessionId`, `target = card.sessions?.find(s => s.id ===
 * resolvedId)`, `src = target ?? card`. An EXPLICIT `sessionId` that does not resolve refuses before
 * any destructive step (before even `clearCleanupBlocked`) — a stale caller-supplied id must never
 * fall back to the card's active projection and tear down a sibling's worktrees. The `target ?? card`
 * fallback applies only when `sessionId` was `undefined`, the legacy/synthetic path for a card
 * holding flat fields with no resolvable record. Every field this function reads —
 * `src.tmuxSession`, `src.workspacePath`, `src.workspace?.repos`, `isLegacyWorkspace` — comes off
 * `src`, never off `card` directly, so a sibling's worktrees are, by construction, never in
 * `repoPaths` for this call.
 * @remarks NEW-14 delete-before-kill ordering holds PER SESSION: killTtyd deletes the tracked entry
 * BEFORE killing so the orphan-sweep cannot re-adopt it, then killSession, then per-repo
 * worktreeRemove, then fs.rm the workspace folder, then worktreePrune last (once the directories are
 * gone). The prune runs once per session teardown, inside this function — it is never hoisted to a
 * caller-level loop. Every step is idempotent and no-op tolerant, and branches are ALWAYS kept.
 * @remarks Preflight (PRE-01/PRE-03/PRE-04): unless `force`, a read-only `git status` probes each
 * repo's worktree ABOVE any destructive step — a dirty repo refuses with zero teardown (records
 * cleanupBlocked, keeps the session/ttyd/worktrees alive), a non-orphan git error refuses with a
 * muted warning, and orphan/clean/missing repos fall through to the unchanged NEW-14 teardown.
 * `force: true` skips the probe entirely and tears down byte-identically to the pre-preflight path.
 * @remarks Per-step timing (PERF-01, `DISPATCH_PERF_CLEANUP=1`): five `performance.now()` brackets —
 * preflight, the kill pair, worktree-remove, fs.rm, and prune — plus a total spanning the whole
 * function body, dumped as one `DISPATCH_PERF_CLEANUP_STEPS` stderr line right before the terminal
 * decision below, so `scripts/perf-cleanup.mjs` can answer whether fs.rm or the git loops dominate
 * teardown latency without guessing. `docs/BASELINES.md`'s `## Cleanup` section recorded the git
 * loops dominating fs.rm by ~294x at this project's worktree sizes, which is why the fan-out below
 * is scoped to the three git loops and `fs.rm` stays a single call.
 * @remarks Cross-repo concurrency (PERF-01): all three per-repo loops (preflight `worktreeStatus`,
 * teardown `worktreeRemove`, `worktreePrune`) fan out ACROSS repos via `Promise.allSettled` — never
 * `Promise.all`, which would abort every sibling repo's teardown on the first rejection. Each
 * repo's OWN step order (kill → worktree-remove → fs.rm → prune, NEW-14) is untouched; only the
 * scheduling across DIFFERENT repos' independent `.git` directories changes from sequential to
 * concurrent. Every settled-results reduction walks the positional index against the SAME
 * `repoPaths` array the `.map()` was built from, so a rejected entry still resolves to the correct
 * repo's basename (`results.forEach((r, i) => ... repoPaths[i] ...)`) — this keeps `failures[]` and
 * `blocked[]` byte-identical in shape to the old sequential accumulators, just computed
 * concurrently. No store mutator (`recordCleanupBlocked`/`noteCleanupWarning`/
 * `recordCleanupWarning`/`finishCleanup`) is ever called from inside a mapped closure — each stays
 * outside the fan-out, called exactly once after the results settle, so one card-level outcome still
 * produces exactly one SSE-visible mutation. No same-repo guard is added: every entry in
 * `card.workspace.repos` is, by construction, a distinct `.git` directory (folder-discovery mints
 * one `DiscoveredRepo` per discovered root), so there is no shared git lock two concurrent repos
 * could contend on.
 * @see docs/ARCHITECTURE.md#cleanup-lifecycle
 */
export async function cleanupWorkspace(
  cardId: string,
  sessionId: string | undefined,
  opts: { force?: boolean } = {},
): Promise<void> {
  const totalT0 = perfCleanup ? performance.now() : 0;
  const card = store.getCard(cardId);
  if (!card) return;

  const resolvedId = sessionId ?? card.activeSessionId;
  const target = card.sessions?.find((s) => s.id === resolvedId);
  if (sessionId !== undefined && !target) {
    console.error(
      `[cleanup] card ${cardId}: cleanup target ${sessionId} does not resolve, refusing`,
    );
    return;
  }
  const src = target ?? card;

  const session = src.tmuxSession;
  const workspacePath = src.workspacePath;
  const repoPaths = src.workspace?.repos.map((r) => r.path) ?? [];
  const isLegacyWorkspace = Boolean(workspacePath) && !src.workspace;

  await store.clearCleanupBlocked(cardId, resolvedId);

  const preflightT0 = perfCleanup ? performance.now() : 0;
  if (!opts.force && workspacePath) {
    const { blocked, nonOrphanError } = await dirtyRepos(
      workspacePath,
      repoPaths,
    );
    if (blocked.length > 0) {
      await store.recordCleanupBlocked(cardId, resolvedId, blocked);
      return;
    }
    if (nonOrphanError) {
      await store.noteCleanupWarning(
        cardId,
        resolvedId,
        "Cleanup preflight failed. A worktree could not be checked.",
      );
      return;
    }
  }
  const preflightMs = perfCleanup ? performance.now() - preflightT0 : 0;

  const failures: string[] = [];

  const killT0 = perfCleanup ? performance.now() : 0;
  await killSessionProcesses(session);
  if (target?.runtime === "stream") await streamTools.stop(target.id);
  const killMs = perfCleanup ? performance.now() - killT0 : 0;

  let worktreeRemoveMs = 0;
  let fsRmMs = 0;
  let pruneMs = 0;
  if (workspacePath) {
    const removed = await removeWorkspaceFiles(workspacePath, repoPaths);
    failures.push(...removed.failures);
    worktreeRemoveMs = removed.worktreeRemoveMs;
    fsRmMs = removed.fsRmMs;
    pruneMs = removed.pruneMs;
  }

  if (perfCleanup) {
    const totalMs = performance.now() - totalT0;
    process.stderr.write(
      "DISPATCH_PERF_CLEANUP_STEPS " +
        JSON.stringify({
          repos: repoPaths.length,
          preflight_ms: preflightMs,
          kill_ms: killMs,
          worktree_remove_ms: worktreeRemoveMs,
          fs_rm_ms: fsRmMs,
          prune_ms: pruneMs,
          total_ms: totalMs,
        }) +
        "\n",
    );
  }

  if (failures.length > 0) {
    await store.recordCleanupWarning(
      cardId,
      resolvedId,
      "Cleanup incomplete. Some worktrees may remain.",
    );
  } else if (isLegacyWorkspace) {
    await store.recordCleanupWarning(
      cardId,
      resolvedId,
      "Cleanup kept worktree registrations. This ticket predates per-ticket workspaces.",
    );
  } else {
    await store.finishCleanup(cardId, resolvedId);
  }
}
