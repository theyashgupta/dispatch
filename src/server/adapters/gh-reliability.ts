import { run } from "../shared/exec/index.js";
import { listPrsForBranch, type PrProbeResult } from "../shared/git/index.js";
import type { ProbeFailureCategory } from "../../shared/types.js";

const MAX_CONCURRENT = 4;

const NEGATIVE_CACHE_TTL_MS = 10 * 60_000;

const RATE_LIMIT_FLOOR = 50;

const RATE_LIMIT_RECHECK_MS = 60_000;

const MAX_PAUSE_MS = 60 * 60_000;

const DETERMINISTIC: ReadonlySet<ProbeFailureCategory> = new Set([
  "gh not authenticated",
  "gh repo not accessible",
  "gh unavailable",
  "repo path missing",
]);

export type GhProbeResult = PrProbeResult & { skipped?: true };

const negativeCache = new Map<
  string,
  { category: ProbeFailureCategory; cachedUntil: number }
>();

let pausedUntil = 0;

let rateLimitCheckInFlight: Promise<void> | null = null;

let rateLimitRecheckAt = 0;

let inFlight = 0;
const queue: (() => void)[] = [];

function acquire(): Promise<() => void> {
  return new Promise((resolve) => {
    const tryAcquire = () => {
      if (inFlight < MAX_CONCURRENT) {
        inFlight++;
        resolve(() => {
          inFlight--;
          queue.shift()?.();
        });
      } else {
        queue.push(tryAcquire);
      }
    };
    tryAcquire();
  });
}

interface GhRateLimitBody {
  resources?: {
    core?: { remaining?: number; reset?: number };
    graphql?: { remaining?: number; reset?: number };
  };
}

/**
 * Call `gh api rate_limit` once. See docs/adr/pr-probes.md.
 *
 * @remarks Never throws and never sets a pause on a parse failure, a non-finite `remaining`, or a thrown
 * call because a misbehaving `gh` must not be able to wedge PR probing (T-98-03).
 * Cap the pause by `MAX_PAUSE_MS`, whatever `reset` reports.
 * The response body and any stderr are never logged (T-98-01).
 */
async function tripBreakerIfRateLimited(): Promise<void> {
  if (Date.now() < pausedUntil) return;
  if (Date.now() < rateLimitRecheckAt) return;
  if (rateLimitCheckInFlight != null) return rateLimitCheckInFlight;
  rateLimitCheckInFlight = (async () => {
    try {
      const { stdout } = await run("gh", ["api", "rate_limit"], {
        timeout: 8000,
      });
      const body = JSON.parse(stdout) as GhRateLimitBody;
      const buckets = [body.resources?.core, body.resources?.graphql];
      let earliestReset: number | null = null;
      for (const bucket of buckets) {
        const remaining = bucket?.remaining;
        const reset = bucket?.reset;
        if (
          typeof remaining === "number" &&
          Number.isFinite(remaining) &&
          remaining < RATE_LIMIT_FLOOR &&
          typeof reset === "number" &&
          Number.isFinite(reset)
        ) {
          const resetMs = reset * 1000;
          if (earliestReset == null || resetMs < earliestReset) {
            earliestReset = resetMs;
          }
        }
      }
      if (earliestReset != null) {
        pausedUntil = Math.max(
          Date.now(),
          Math.min(earliestReset, Date.now() + MAX_PAUSE_MS),
        );
      }
    } catch {}
  })();
  try {
    await rateLimitCheckInFlight;
  } finally {
    rateLimitCheckInFlight = null;
    if (Date.now() >= pausedUntil) {
      rateLimitRecheckAt = Date.now() + RATE_LIMIT_RECHECK_MS;
    }
  }
}

/**
 * The two "do not ask" gates, in order: a live negative-cache entry for this repo, then a standing breaker pause.
 *
 * @remarks Both gates must be re-tested AFTER the semaphore hands out a slot, not only before
 * queueing for one.
 */
function skipReasonFor(repoPath: string): GhProbeResult | null {
  const cached = negativeCache.get(repoPath);
  if (cached != null) {
    if (Date.now() < cached.cachedUntil) {
      return { ok: false, category: cached.category, skipped: true };
    }
    negativeCache.delete(repoPath);
  }
  if (Date.now() < pausedUntil) {
    return { ok: false, category: "gh rate limited", skipped: true };
  }
  return null;
}

/** Gate every `gh pr list` spawn. See docs/adr/pr-probes.md. */
export async function probePrsForBranch(
  repoPath: string,
  branch: string,
  repo: string,
): Promise<GhProbeResult> {
  const skip = skipReasonFor(repoPath);
  if (skip != null) return skip;

  const release = await acquire();
  let result: PrProbeResult;
  try {
    const skipNow = skipReasonFor(repoPath);
    if (skipNow != null) return skipNow;
    result = await listPrsForBranch(repoPath, branch, repo);
  } finally {
    release();
  }

  if (!result.ok) {
    if (DETERMINISTIC.has(result.category)) {
      negativeCache.set(repoPath, {
        category: result.category,
        cachedUntil: Date.now() + NEGATIVE_CACHE_TTL_MS,
      });
    } else if (result.category === "gh rate limited") {
      await tripBreakerIfRateLimited();
    }
  }
  return result;
}

/**
 * Evict every negative-cache entry not in `liveRepoPaths`.
 *
 * @remarks T-98-04: prune each tick. This cache is keyed by repo path rather than session id. A
 * deleted or renamed repo would otherwise leave a permanent entry behind, since nothing else in
 * this module ever visits a path that stopped being probed.
 */
export function pruneGhReliability(liveRepoPaths: Set<string>): void {
  for (const path of negativeCache.keys()) {
    if (!liveRepoPaths.has(path)) negativeCache.delete(path);
  }
}
