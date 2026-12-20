import {
  DEFAULT_POLL_INTERVAL_MS,
  type SourceIssue,
  type TrackedRefresh,
} from "../../shared/types.js";
import { store } from "../store/board.store.js";
import { enabledSources } from "../sources/registry.js";
import { RateLimited, type TicketSource } from "../sources/ticket.source.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

const MAX_BACKOFF_MS = 15 * 60_000;
const CATCH_UP_MS = 30_000;

interface Loop {
  source: TicketSource;
  generation: number;
  timer: ReturnType<typeof setTimeout> | null;
  wakeCheck: ReturnType<typeof setInterval> | null;
  backoffMs: number;
  inFlight: boolean;
  rerun: boolean;
  catchUpUsed: boolean;
  lastRunAt: number;
  stopped: boolean;
}

const loops = new Map<string, Loop>();

const resolveListeners: ((sourceId: string) => void)[] = [];

/**
 * Register a listener that runs after a poll marks rows of a source done because the source dropped them.
 *
 * @remarks A listener that throws is logged and skipped, so the poll still stores its cursors.
 */
export function onItemsResolved(listener: (sourceId: string) => void): void {
  resolveListeners.push(listener);
}

const MAX_TIMER_MS = 2 ** 31 - 1;

function baseInterval(source: TicketSource): number {
  return source.pollIntervalMs > 0
    ? Math.min(source.pollIntervalMs, MAX_TIMER_MS)
    : DEFAULT_POLL_INTERVAL_MS;
}

/**
 * Refresh by id the source's cards past To Do that the main pull did not return.
 *
 * @remarks Undefined keeps the plain gone rule (no by-id support, or a truncated pull whose
 * absences prove nothing anyway). A failure requests nothing, so no card past To Do is flagged gone.
 */
async function fetchTracked(
  source: TicketSource,
  issues: SourceIssue[],
  truncated: boolean,
): Promise<TrackedRefresh | undefined> {
  if (truncated || !source.fetchByIds) return undefined;
  const ids = store.trackedIssueIds(
    ALL_BOARDS,
    source.id,
    new Set(issues.map((i) => i.id)),
  );
  if (ids.length === 0) return { issues: [], requested: new Set() };
  try {
    return { issues: await source.fetchByIds(ids), requested: new Set(ids) };
  } catch (err) {
    console.warn(
      `[poller] ${source.id} tracked refresh failed, no card past To Do is flagged gone this cycle: ${(err as Error).message}`,
    );
    return { issues: [], requested: new Set() };
  }
}

/**
 * Run one poll of a source, then reschedule that source's next tick.
 *
 * @remarks The captured `gen` is the race guard: `pollNow` bumps the loop's generation and starts
 * its own poll, so an older in-flight fetch that settles afterwards neither applies its stale
 * result nor reschedules. A poll requested while one is in flight only sets `rerun`, and the
 * in-flight poll runs once more when it settles, so the same source never has two fetches open.
 * An items-only source (the calendar) never writes the board sync status, which reports card sources.
 */
async function pollOnce(loop: Loop): Promise<void> {
  if (loop.stopped) return;
  if (loop.inFlight) {
    loop.rerun = true;
    return;
  }
  loop.inFlight = true;
  clearTimers(loop);
  const gen = loop.generation;
  const source = loop.source;
  try {
    const fetchStartedAt = Date.now();
    const { issues, items, truncated, cursors } = await source.fetch({
      cursors: store.getSourceCursors(source.id),
    });
    if (gen !== loop.generation) return;
    if (truncated) {
      console.warn(
        source.itemsOnly === true
          ? `[poller] partial ${source.id} pull, applying upserts only, skipping auto-resolve this cycle.`
          : `[poller] partial ${source.id} pull (pages remained beyond the source page cap or the cursor was missing), applying upserts only, skipping removals/gone-flags this cycle.`,
      );
    }
    if (source.itemsOnly !== true) {
      const tracked = await fetchTracked(source, issues, truncated);
      if (gen !== loop.generation) return;
      await store.applyIssues(issues, new Date().toISOString(), {
        partial: truncated,
        source: source.id,
        kind: source.kind,
        tracked,
      });
    }
    if (items !== undefined) {
      const { resolved } = await store.upsertItems(source.id, items, {
        kind: source.kind,
        partial: truncated,
        fetchStartedAt,
      });
      if (resolved > 0) {
        for (const fn of resolveListeners) {
          try {
            fn(source.id);
          } catch (err) {
            console.warn(
              `[poller] ${source.id} resolve listener failed: ${(err as Error).message}`,
            );
          }
        }
      }
    }
    if (cursors !== undefined) await store.setSourceCursors(source.id, cursors);
    if (gen !== loop.generation) return;
    loop.backoffMs = baseInterval(source);
    loop.catchUpUsed = false;
    scheduleNext(loop, loop.backoffMs);
  } catch (err) {
    if (gen !== loop.generation) return;
    if (err instanceof RateLimited) {
      loop.backoffMs = Math.min(loop.backoffMs * 2, MAX_BACKOFF_MS);
      console.warn(
        `[poller] ${source.id} rate-limited, backing off ${Math.round(loop.backoffMs / 1000)}s, keeping last-known-good.`,
      );
      if (source.itemsOnly !== true) void store.setSyncUnreachable(false);
      scheduleNext(loop, loop.backoffMs);
    } else if (
      err instanceof TypeError &&
      (err as { cause?: unknown }).cause != null
    ) {
      console.error(
        `[poller] ${source.id} network-level poll failure, keeping last-known-good: ${err.message}`,
      );
      if (source.itemsOnly !== true) void store.setSyncUnreachable(true);
      scheduleRetry(loop);
    } else {
      console.error(
        `[poller] ${source.id} poll failed, keeping last-known-good: ${(err as Error).message}`,
      );
      if (source.itemsOnly !== true) void store.setSyncUnreachable(false);
      scheduleRetry(loop);
    }
  } finally {
    loop.inFlight = false;
    loop.lastRunAt = Date.now();
    const rerun = loop.rerun;
    loop.rerun = false;
    if (rerun && !loop.stopped) void pollOnce(loop);
  }
}

/**
 * Arm a loop's next tick and its wake check, both stamped with its current generation.
 *
 * @remarks A Node timer does not count time while the Mac sleeps, so every `CATCH_UP_MS` the wake
 * check compares the wall clock with the time the last run settled and runs the source at once when
 * the gap is more than two intervals (the backoff while rate-limited). LOCAL-207 limits: at most one
 * fetch in flight per source, as a starting run clears both timers, and at most one catch-up per gap,
 * as the settled run restamps the time. The stamp aborts a tick queued before pollNow bumps it.
 */
function scheduleNext(loop: Loop, delayMs: number): void {
  const gen = loop.generation;
  const tick = () => {
    if (gen === loop.generation) void pollOnce(loop);
  };
  loop.timer = setTimeout(tick, delayMs);
  loop.wakeCheck = setInterval(() => {
    if (Date.now() - loop.lastRunAt > 2 * loop.backoffMs) tick();
  }, CATCH_UP_MS);
  loop.timer.unref?.();
  loop.wakeCheck.unref?.();
}

/**
 * Arm the tick after a failed poll: one catch-up run soon, then the regular interval.
 *
 * @remarks CPU limit: at most one fetch in flight per source and at most one catch-up run per
 * failure streak, so a source that keeps failing falls back to one poll per interval. The next
 * success clears the streak. A rate limit takes the backoff path instead and never catches up.
 */
function scheduleRetry(loop: Loop): void {
  const interval = baseInterval(loop.source);
  if (loop.catchUpUsed) {
    scheduleNext(loop, interval);
    return;
  }
  loop.catchUpUsed = true;
  scheduleNext(loop, Math.min(CATCH_UP_MS, interval));
}

function clearTimers(loop: Loop): void {
  if (loop.timer) clearTimeout(loop.timer);
  if (loop.wakeCheck) clearInterval(loop.wakeCheck);
  loop.timer = null;
  loop.wakeCheck = null;
}

function stopLoop(loop: Loop): void {
  loop.generation += 1;
  clearTimers(loop);
}

/**
 * Stop a loop and keep it in the map as `stopped`.
 *
 * @remarks A retired loop is never deleted, so a source re-added while its old fetch is still in
 * flight revives the same object and shares its in-flight guard.
 */
function retireLoop(loop: Loop): void {
  stopLoop(loop);
  loop.stopped = true;
  loop.rerun = false;
}

/**
 * Start (or restart) one poll loop per source and stop loops whose source is gone.
 *
 * @remarks SYNC-01: the I/O half only. Each loop drives its source's fetch() and hands the raw list
 * to the single-writer store, which runs the pure reconcile() inside its mutation queue and applies
 * the source's kind. Calling this again with a rebuilt source replaces the loop's source object and
 * polls at once; it never leaves two loops for one id.
 * @see docs/ARCHITECTURE.md#linear-sync
 */
export function startPollers(sources: readonly TicketSource[]): void {
  const keep = new Set(sources.map((s) => s.id));
  for (const [id, loop] of loops) {
    if (!keep.has(id)) retireLoop(loop);
  }
  for (const source of sources) {
    const existing = loops.get(source.id);
    if (existing) {
      stopLoop(existing);
      existing.stopped = false;
      existing.source = source;
      existing.backoffMs = baseInterval(source);
      existing.catchUpUsed = false;
      void pollOnce(existing);
      continue;
    }
    const loop: Loop = {
      source,
      generation: 0,
      timer: null,
      wakeCheck: null,
      backoffMs: baseInterval(source),
      inFlight: false,
      rerun: false,
      catchUpUsed: false,
      lastRunAt: Date.now(),
      stopped: false,
    };
    loops.set(source.id, loop);
    void pollOnce(loop);
  }
}

/**
 * Start the loops for every enabled source in the registry (boot and first-run setup).
 *
 * @remarks Also stamps the store with the enabled ids and the slowest interval, so the Inbox
 * empty state and the stale banner follow the registry after a first-run setup as well as at boot.
 */
export function startEnabledPollers(): void {
  const sources = enabledSources();
  store.setEnabledSources(sources.map((s) => s.id));
  if (sources.length > 0) {
    store.setPollInterval(Math.max(...sources.map(baseInterval)));
  }
  startPollers(sources);
}

/**
 * Stop every loop; the test teardown path.
 *
 * @public The poller and board route specs are the callers.
 */
export function stopPollers(): void {
  for (const loop of loops.values()) retireLoop(loop);
}

/**
 * Poll one source now, discarding any in-flight fetch of that source.
 *
 * @remarks A false return lets a route refuse instead of starting a loop the registry never
 * enabled.
 */
export function pollNow(sourceId: string): boolean {
  return startPoll(sourceId) !== null;
}

/**
 * Poll one source now and wait for that fetch up to `waitMs`.
 *
 * @remarks A fetch slower than the wait keeps running; the caller only stops waiting for it.
 */
export async function pollNowAndWait(
  sourceId: string,
  waitMs: number,
): Promise<boolean> {
  const poll = startPoll(sourceId);
  if (poll === null) return false;
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    poll,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs);
    }),
  ]);
  clearTimeout(timer);
  return true;
}

function startPoll(sourceId: string): Promise<void> | null {
  const loop = loops.get(sourceId);
  if (!loop || loop.stopped) return null;
  stopLoop(loop);
  return pollOnce(loop);
}

/**
 * Per-source loop state for diagnostics and tests.
 *
 * @public The poller specs are the callers.
 */
export function pollerDiagnostics(): {
  id: string;
  backoffMs: number;
  inFlight: boolean;
}[] {
  return [...loops.values()]
    .filter((l) => !l.stopped)
    .map((l) => ({
      id: l.source.id,
      backoffMs: l.backoffMs,
      inFlight: l.inFlight,
    }));
}
