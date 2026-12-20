import { boardRepository as store } from "../../store/board-repository.js";
import { cleanupWorkspace } from "./cleanup.js";
import { deleteArchivedGroup } from "../../modules/archive/index.js";
import { ALL_BOARDS } from "../../../shared/board-key.js";

const parsedTickMs = Number(process.env.DISPATCH_CLEANUP_TICK_MS) || 60_000;
const CLEANUP_TICK_MS =
  Number.isFinite(parsedTickMs) && parsedTickMs > 0
    ? Math.max(parsedTickMs, 250)
    : 60_000;

/** Tear down every past-due SESSION once. See docs/adr/cleanup-outcomes.md. */
async function runDueCleanups(): Promise<void> {
  const now = Date.now();
  for (const due of store.sessionsDueForCleanup(ALL_BOARDS, now)) {
    if (store.isCleaningUp(due.card.id)) continue;
    store.beginCleanup(due.card.id);
    try {
      await store.clearCleanupDue(due.card.id, due.sessionId);
      const fresh = store.getCard(due.card.id);
      if (!fresh || fresh.column !== "done") continue;
      if (
        due.sessionId !== undefined &&
        !fresh.sessions?.some((s) => s.id === due.sessionId)
      ) {
        continue;
      }
      if (store.isStarting(due.card.id)) {
        await store.restoreCleanupDue(due.card.id, due.sessionId, now);
        continue;
      }
      await cleanupWorkspace(due.card.id, due.sessionId, { force: false });
    } finally {
      store.endCleanup(due.card.id);
    }
  }
}

/**
 * Delete every archived group whose retention window has elapsed (LOCAL-17).
 * @remarks Sequential and never with `force`, so the dirty-worktree preflight still refuses
 * uncommitted work. A blocked or failed row records its reason and leaves the due set for good.
 * @see docs/ARCHITECTURE.md#unwind-and-archive
 */
export async function runArchiveSweep(): Promise<void> {
  const due = store.archiveDueForDelete(
    ALL_BOARDS,
    Date.now(),
    store.getArchiveRetentionDays(),
  );
  for (const row of due) {
    try {
      await deleteArchivedGroup(row.id, false);
    } catch (err) {
      console.error(
        `[cleanup-scheduler] archive delete failed for ${row.id}, continuing: ${(err as Error).message}`,
      );
    }
  }
}

/**
 * Start the services-tier, self-rescheduling due-cleanup loop (`LIFE-03`). Mirrors
 * `artifact-detect.ts#startArtifactDetectionLoop`'s tick/scheduleNext/unref shape exactly, but
 * lives in `services/orchestration/` rather than `adapters/` because it calls `cleanupWorkspace` —
 * an `adapters → services` import is a hard ESLint `boundaries/dependencies` error and a forbidden
 * back-edge in `docs/ARCHITECTURE.md`'s Do-Not-Change Contract #12.
 * @remarks The immediate `void tick()` below IS the boot sweep: any session whose `cleanupDueAt`
 * elapsed while the process was stopped is picked up by this first tick, so no separate catch-up
 * code path exists. A fixed-interval timer is deliberately avoided, since an overlapping tick would
 * be a double-teardown-dispatch risk this loop cannot tolerate the way the cheap-store-mutation-only
 * marker/artifact loops can.
 * @remarks `tick()` also runs `store.pruneStaleWarnedSessions` AFTER `runDueCleanups`, outside the
 * sweep's own `try`, so a session cleanly torn down this tick is removed by `finishCleanup` rather
 * than raced by the prune path, while a throw out of the sweep no longer takes the prune down with
 * it; the archive sweep (LOCAL-17) then runs in its own `try` after the prune for the same reason.
 * The ordering is a preference; the coupling would have been a defect, since the prune is the
 * recovery mechanism for FAILED teardowns and gating it on the sweep's success would run it least
 * often exactly when it is needed most. Either failure is logged and both are rescheduled. The
 * prune inherits the same one-minute cadence and boot catch-up as the sweep above, rather than a
 * second timer.
 * @see docs/ARCHITECTURE.md#cleanup-lifecycle
 */
export function startCleanupScheduler(): void {
  async function tick(): Promise<void> {
    try {
      try {
        await runDueCleanups();
      } catch (err) {
        console.error(
          `[cleanup-scheduler] due-cleanup sweep failed, continuing: ${(err as Error).message}`,
        );
      }
      await store.pruneStaleWarnedSessions(Date.now());
      try {
        await runArchiveSweep();
      } catch (err) {
        console.error(
          `[cleanup-scheduler] archive sweep failed, continuing: ${(err as Error).message}`,
        );
      }
    } catch (err) {
      console.error(
        `[cleanup-scheduler] prune failed, continuing: ${(err as Error).message}`,
      );
    } finally {
      scheduleNext();
    }
  }

  function scheduleNext(): void {
    const timer = setTimeout(() => void tick(), CLEANUP_TICK_MS);
    timer.unref?.();
  }

  void tick();
}
