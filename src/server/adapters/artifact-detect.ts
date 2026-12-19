import { basename, sep } from "node:path";
import type { Card, Session } from "../../shared/types.js";
import {
  probePrsForBranch,
  pruneGhReliability,
  type GhProbeResult,
} from "./gh-reliability.js";
import { store } from "../store/board.store.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

const ARTIFACT_DETECT_INTERVAL_MS = 10_000;

/**
 * Bounded ceiling on consecutive detection-tool failures before a signal stops holding
 * last-known-good and falls to "could not check" (`RESIL-02`).
 *
 * @remarks
 * The same threshold `RESIL-01` already uses for three consecutive capture failures, applied here
 * to a second signal. A counter increments ONLY on a genuine detection-tool failure: a
 * non-skipped `{ ok: false }` result from `probePrsForBranch` (PRLINK-05). The unknown status is
 * set on the first failure so a silent tooling failure is visible at once; the data field is
 * cleared only once the ceiling is reached, so a single blip never
 * wipes last-known-good. The ceiling exists to stop advertising STALE data, so it never applies to
 * a signal some source answered successfully in the same tick — a permanently-failing sibling repo
 * must not delete a live PR its neighbour just fetched.
 * @see docs/ARCHITECTURE.md#resilience-and-reconcile
 */
const PROBE_FAILURE_CEILING = 3;

const PR_RETRY_MAX_MS = 60_000;

const prFailureCounts = new Map<string, number>();

const prRetryNotBefore = new Map<string, number>();

let artifactDetectInFlight: Promise<void> | null = null;

/** Every live-session PAIR ELIGIBLE for this tick's PR probe fan-out. See docs/adr/pr-probes.md. */
function probedSessions(): {
  card: Card;
  session: Session & { tmuxSession: string };
}[] {
  return store
    .sessionsWithTmux(ALL_BOARDS)
    .filter(({ card }) => card.column !== "done");
}

const QUALIFIED_LABEL_MAX_SEGMENTS = 2;

/** The display name to stamp onto `PrInfo.repo`. See docs/adr/pr-probes.md. */
function repoDisplayNames(repoPaths: string[]): Map<string, string> {
  const unique = [...new Set(repoPaths)];
  const byBasename = new Map<string, string[]>();
  for (const path of unique) {
    const key = basename(path);
    const group = byBasename.get(key);
    if (group) group.push(path);
    else byBasename.set(key, [path]);
  }
  const names = new Map<string, string>();
  for (const [key, paths] of byBasename) {
    if (paths.length === 1) {
      names.set(paths[0], key);
      continue;
    }
    const segments = paths.map((path) =>
      path.split(sep).filter((part) => part !== ""),
    );
    const maxDepth = Math.max(...segments.map((parts) => parts.length));
    let depth = 2;
    while (
      depth <= maxDepth &&
      new Set(segments.map((parts) => parts.slice(-depth).join("/"))).size <
        paths.length
    ) {
      depth++;
    }
    const cap = Math.min(maxDepth, QUALIFIED_LABEL_MAX_SEGMENTS);
    paths.forEach((path, i) => {
      const label = segments[i].slice(-Math.min(depth, cap)).join("/");
      names.set(path, depth <= cap ? label : `${label} (${i + 1})`);
    });
  }
  return names;
}

/** Fan out the per-session PR detection. See docs/adr/pr-probes.md. */
async function detectCardArtifacts(): Promise<void> {
  if (artifactDetectInFlight != null) return artifactDetectInFlight;

  artifactDetectInFlight = runArtifactDetection().finally(() => {
    artifactDetectInFlight = null;
  });
  return artifactDetectInFlight;
}

/** Per-repo PR outcomes. See docs/adr/pr-probes.md. */
async function runArtifactDetection(): Promise<void> {
  const probed = probedSessions();
  if (probed.length === 0) {
    prFailureCounts.clear();
    prRetryNotBefore.clear();
    return;
  }

  await Promise.all(
    probed.map(async ({ card, session: rec }) => {
      const session = rec.tmuxSession;

      if (
        rec.branch != null &&
        rec.workspace != null &&
        Date.now() >= (prRetryNotBefore.get(rec.id) ?? 0)
      ) {
        const branch = rec.branch;
        const repos = rec.workspace.repos;
        const displayNames = repoDisplayNames([
          ...repos.map((repo) => repo.path),
          ...(card.sessions ?? [])
            .flatMap((s) => s.workspace?.repos ?? [])
            .map((repo) => repo.path),
        ]);
        const repoNames = repos.map(
          (repo) => displayNames.get(repo.path) ?? basename(repo.path),
        );
        const results = await Promise.all(
          repos.map((repo, i) =>
            probePrsForBranch(repo.path, branch, repoNames[i]),
          ),
        );
        const answered = results.filter(
          (r): r is Extract<GhProbeResult, { ok: true }> => r.ok,
        );
        const failed = results.filter(
          (r): r is Extract<GhProbeResult, { ok: false }> => !r.ok,
        );
        const realFailures = failed.filter((f) => f.skipped !== true);
        const skippedRepoNames = new Set(
          results.flatMap((r, i) =>
            !r.ok && r.skipped === true ? [repoNames[i]] : [],
          ),
        );
        const finalPrs = [
          ...answered.flatMap((r) => r.prs),
          ...(rec.prs ?? []).filter(
            (pr) => pr.repo != null && skippedRepoNames.has(pr.repo),
          ),
        ];
        let holdLastKnownPrs = false;

        if (failed.length > 0) {
          const category = failed[0].category;
          if (realFailures.length > 0) {
            const count = (prFailureCounts.get(rec.id) ?? 0) + 1;
            prFailureCounts.set(rec.id, count);
            const checkedAt = new Date(
              Math.floor(Date.now() / 60_000) * 60_000,
            ).toISOString();
            if (
              rec.prsUnknown?.category !== category ||
              rec.prsUnknown.checkedAt !== checkedAt
            ) {
              await store.setPrsUnknownIfSession(card.id, session, {
                category,
                checkedAt,
              });
            }
            holdLastKnownPrs =
              answered.length === 0 && count < PROBE_FAILURE_CEILING;
            if (answered.length === 0) {
              prRetryNotBefore.set(
                rec.id,
                Date.now() +
                  Math.min(
                    ARTIFACT_DETECT_INTERVAL_MS * 2 ** count,
                    PR_RETRY_MAX_MS,
                  ),
              );
            } else {
              prRetryNotBefore.delete(rec.id);
            }
          } else {
            const checkedAt = rec.prsUnknown?.checkedAt;
            if (rec.prsUnknown?.category !== category) {
              await store.setPrsUnknownIfSession(card.id, session, {
                category,
                ...(checkedAt != null ? { checkedAt } : {}),
              });
            }
            holdLastKnownPrs = answered.length === 0;
          }
        } else {
          prFailureCounts.delete(rec.id);
          prRetryNotBefore.delete(rec.id);
          if (rec.prsUnknown != null) {
            await store.setPrsUnknownIfSession(card.id, session, null);
          }
        }

        if (
          !holdLastKnownPrs &&
          JSON.stringify(rec.prs ?? []) !== JSON.stringify(finalPrs)
        ) {
          await store.setPrsIfSession(card.id, session, finalPrs);
        }
      }
    }),
  );

  const liveIds = new Set(probedSessions().map(({ session }) => session.id));
  const liveRepoPaths = new Set(
    probedSessions().flatMap(
      ({ session }) => session.workspace?.repos.map((r) => r.path) ?? [],
    ),
  );
  pruneGhReliability(liveRepoPaths);
  for (const id of prFailureCounts.keys()) {
    if (!liveIds.has(id)) prFailureCounts.delete(id);
  }
  for (const id of prRetryNotBefore.keys()) {
    if (!liveIds.has(id)) prRetryNotBefore.delete(id);
  }
}

/**
 * Start the unconditional artifact-detection loop.
 *
 * @remarks Runs regardless of Linear configuration or health.
 */
export function startArtifactDetectionLoop(): void {
  async function tick(): Promise<void> {
    try {
      await detectCardArtifacts();
    } catch (err) {
      console.error(
        `[artifact-detect] tick failed, continuing: ${(err as Error).message}`,
      );
    } finally {
      scheduleNext();
    }
  }

  function scheduleNext(): void {
    const timer = setTimeout(() => void tick(), ARTIFACT_DETECT_INTERVAL_MS);
    timer.unref?.();
  }

  void tick();
}
