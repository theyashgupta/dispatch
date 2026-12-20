import { basename, sep } from "node:path";
import type { Card, Session } from "../../shared/types.js";
import {
  probePrsForBranch,
  pruneGhReliability,
  type GhProbeResult,
} from "./gh-reliability.js";
import { store } from "../store/board.store.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

/**
 * Detection tick cadence. Replaces the 60s Linear-poll piggyback (F-01/F-02) with a dedicated
 * timer so the probe runs regardless of Linear configuration or health.
 */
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

/**
 * Exponential backoff bounds for retrying a card's PR fan-out after a tick in which NO repo
 * answered, doubling from `ARTIFACT_DETECT_INTERVAL_MS` up to `PR_RETRY_MAX_MS`.
 *
 * @remarks
 * The 10s cadence exists for the healthy path's recovery latency (F-08), but it also means a
 * card with two repos issues one authenticated `gh pr list` per repo every 10s — 12/min per card,
 * unchanged whether `gh` has failed once or a hundred times in a row. A dropped connection or
 * GitHub secondary rate limiting therefore retried at full rate while every retry drove the
 * `RESIL-02` counter toward wiping the card's PR state, and the raised call rate made throttling
 * likelier in the first place: the cadence fed the mechanism that destroyed the signal.
 *
 * Backoff engages only when NO repo answered, so a workspace with one permanently unresolvable
 * repo (the everyday multi-account case) keeps polling its healthy siblings at full cadence, and
 * any repo answering resets the delay immediately.
 */
const PR_RETRY_MAX_MS = 60_000;

/**
 * Consecutive PR-probe tool-failure count per SESSION id (`ARTIFACT-01`), pruned every tick to
 * live sessions. Keyed per session rather than per card so a failing sibling's streak can never
 * consume the budget of another live session the same card owns.
 */
const prFailureCounts = new Map<string, number>();

/**
 * Earliest epoch ms at which a session's own PR fan-out may run again, set only after a tick in
 * which no repo answered. Pruned every tick to live sessions, like the counter maps. Keyed per
 * session id, same reasoning as `prFailureCounts`.
 */
const prRetryNotBefore = new Map<string, number>();

let artifactDetectInFlight: Promise<void> | null = null;

/**
 * Every live-session PAIR ELIGIBLE for this tick's PR probe fan-out, every column
 * `sessionsWithTmux()` returns except Done.
 *
 * @remarks
 * Phase 81 keeps a Done card's tmux session alive for days awaiting deferred cleanup, so
 * `sessionsWithTmux()` alone is no longer naturally bounded by "how many agents are actively
 * working" — it grows with the retained-Done population instead (SIG-02/03 x CLEAN-01 x
 * SCALE-01: measured at 60 concurrent `gh pr list` subprocess spawns per ~10s tick for 60
 * awaiting-cleanup cards, with zero cap). Done is a parked column: it has no Restart affordance,
 * and per `docs/superpowers/specs/2026-07-03-agent-kanban-design.md` the card's work is finished
 * there; nothing about a finished card's PR state can change from further
 * probing (a PR that merges after Done still doesn't gate anything for a card no further work
 * touches), so continuing to spend a subprocess on it every tick buys nothing. Excluding it here
 * is therefore the correct SIGNAL semantics, not just a scale workaround. `gh.ts`'s `-4/-3`
 * session-lost handling in `reconcile.ts` already draws the identical Done-is-different line for
 * a different purpose (`IN-03`), so this is a precedented distinction in this codebase, not a new
 * one. Every OTHER live column (To Do never carries a `tmuxSession` so is never in the input set;
 * in_progress / needs_input / agent_done) keeps probing exactly as before — SIG-02/03/04 and the
 * unknown-vs-confirmed-negative distinction are unchanged for those columns.
 * @remarks (`ARTIFACT-01`) The probed UNIT is now a SESSION, not a card: `sessionsWithTmux()`
 * yields one pair per live session a card owns, so a card with two live siblings is probed twice
 * this tick (once per branch) and a card with none is probed zero times — the same unit shift
 * `reconcile.ts`/`watcher.ts` already made in Phase 91, documented here rather than silently
 * changing what this function's name counts.
 */
function probedSessions(): {
  card: Card;
  session: Session & { tmuxSession: string };
}[] {
  return store
    .sessionsWithTmux(ALL_BOARDS)
    .filter(({ card }) => card.column !== "done");
}

/**
 * The most segments a de-collided repo label may carry: the basename plus one parent, so no
 * wire-bound label can ever hold more than one path separator.
 */
const QUALIFIED_LABEL_MAX_SEGMENTS = 2;

/**
 * The display name to stamp onto `PrInfo.repo`, keyed by repo path, de-collided across every path
 * given.
 *
 * @remarks
 * A bare basename is the whole identity on the wire (T-98-01) and the only thing the chip tag and
 * the panel's grouping disambiguate by, so two registered repos named `api` under different
 * parents collapsed into one: `new Set(prs.map((pr) => pr.repo)).size > 1` read false, the tag was
 * suppressed as a single-repo card, and `PrList` merged two distinct repos into one ungrouped
 * list, failing in exactly the case the tag exists for.
 * @remarks The caller must pass every path the CARD owns across ALL its sessions, never one
 * session's `workspace.repos`: `cardPrs` unions `card.prs` with every `sessionSummaries[].prs` and
 * all three render sites compute their tag and their grouping over THAT union, so a per-session
 * pass sees no duplicate for two sessions each holding one `api` and stamps both the same name.
 * @remarks A colliding basename is qualified with ONE parent segment at most
 * ({@link QUALIFIED_LABEL_MAX_SEGMENTS}), falling back to a numeric suffix whenever that single
 * segment does not separate the paths, so the returned names stay unique by construction. The cap
 * is load-bearing, not cosmetic: without it, two paths that normalize to the same segment list
 * (`/Users/x/code/api` and `/Users/x/code/api/`, both of which the start route accepts) exhausted
 * the loop and emitted the whole path minus its leading slash, putting the home directory and the
 * username on the wire through `PrInfo.repo`, the exact leak T-98-01 forbids. A non-colliding
 * repo keeps the short basename the
 * board's density budget was measured against, and no absolute path reaches the wire either way.
 */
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

/**
 * Fan out the per-session PR detection across every PROBED live session (see
 * {@link probedSessions}, every live column except Done), driven by this module's own
 * self-rescheduling ~10s loop.
 *
 * @remarks
 * The single-flight guard enforces nothing on the timer path and is kept for future callers.
 * `scheduleNext()` runs in the awaited tick's `finally`, so a slow tick delays the next one rather
 * than overlapping it, and `tick()` is the only caller — `artifactDetectInFlight` is therefore never
 * non-`null` when tested today. It survives because a non-timer trigger is the obvious next step (a
 * "refresh signals now" route, the shape `pollNow()` already has for the Linear poller) and because
 * the earlier `pollOnce()`-driven design genuinely did re-enter. Such a caller must know what it
 * gets: the promise of the tick ALREADY in flight, NOT a fresh scan.
 */
async function detectCardArtifacts(): Promise<void> {
  if (artifactDetectInFlight != null) return artifactDetectInFlight;

  artifactDetectInFlight = runArtifactDetection().finally(() => {
    artifactDetectInFlight = null;
  });
  return artifactDetectInFlight;
}

/**
 * @remarks
 * Per-repo PR outcomes (F-03/F-04): `finalPrs` flattens only the `ok: true` entries, while any
 * `ok: false` entry sets `prsUnknown` to the first failing repo's category and advances
 * `prFailureCounts` (`RESIL-02`) — reset to zero on a tick where every repo answers. Data a repo
 * returned `ok: true` in THIS tick is never discarded, whatever the counter says: it is freshly
 * fetched, not stale, so a session with one succeeding and one permanently-failing repo keeps
 * showing the succeeding repo's PRs alongside the unknown badge indefinitely. The ceiling
 * therefore only governs the case it was written for — NO repo answered — where `holdLastKnownPrs`
 * suppresses the write entirely below `PROBE_FAILURE_CEILING` (last-known-good survives a blip)
 * and lets the empty `finalPrs` through at or above it, so a totally dead probe cannot leave a
 * stale PR on the board forever. Both the `prs` and `prsUnknown` writes carry their own
 * write-skip diff so an unchanged tick never rebroadcasts. A tick where no repo answered also arms
 * `prRetryNotBefore` (see `PR_RETRY_MAX_MS`), which skips the whole PR block on later ticks until
 * the backoff expires — `prsUnknown` is deliberately left standing while skipping, since nothing
 * has been re-checked.
 *
 * A tick whose failures were ALL skips (`gh-reliability.ts` served a negative-cache hit or a
 * breaker pause, so no `gh` ran) spends no strike and arms no backoff, but still writes
 * `prsUnknown`. The negative cache is keyed by the SOURCE repo path that every card started from
 * one registered folder shares, so a card that never experienced the failure itself is served a
 * skip on its very first probe; without this write it would render an empty, unqualified PR list,
 * stating with full confidence that the ticket has no PR while `gh` was never asked. `checkedAt`
 * is carried over from the standing record rather than re-stamped, precisely because nothing was
 * re-checked.
 *
 * An idle board (no PROBED live session, all-Done or genuinely empty) returns early. The two
 * bookkeeping maps are cleared rather than left alone, because the per-tick prune at the bottom is
 * the only thing that normally evicts a torn-down session's streak and this return skips it.
 * @remarks (`ARTIFACT-01`) The unit throughout this function is a SESSION, not a card: the fan-out
 * iterates `probedSessions()` pairs, reads each pair's OWN `session.branch`/`session.workspace`
 * (never `card.branch`, which is only the ACTIVE session's projection), and keys both
 * bookkeeping maps by the session's own id rather than `card.id` — so a card with two live
 * siblings is probed twice, each against its own branch, and a failing sibling's retry backoff can
 * never consume the other session's `PROBE_FAILURE_CEILING` budget. `store.setPrsIfSession` and
 * `setPrsUnknownIfSession` take the tmux session NAME as their addressing argument and resolve
 * the record themselves; they write the session's own field always and mirror
 * onto the card only when that session is the active one, so a non-active sibling's PRs land on
 * its own record and never corrupt the active session's badge.
 */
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
        // A skip is "we did not ask", never a strike toward PROBE_FAILURE_CEILING (PRLINK-05).
        const realFailures = failed.filter((f) => f.skipped !== true);
        const skippedRepoNames = new Set(
          results.flatMap((r, i) =>
            !r.ok && r.skipped === true ? [repoNames[i]] : [],
          ),
        );
        // PRLINK-05: written list is answered repos PLUS last-known-good of every SKIPPED repo.
        // PRLINK-05: a skip spends no strike, so a sibling answering must not delete its PRs.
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
            // checkedAt bounds a standing failure to one broadcast per minute (PRLINK-05).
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
  // Negative cache is keyed by repo path, not session id, so liveIds is the wrong set (PRLINK-05).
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
 * Start the unconditional artifact-detection loop. Runs regardless of Linear configuration or
 * health (closes F-01/F-02), self-rescheduling on its own ~10s cadence rather than piggybacking on
 * the 60s Linear poll.
 * @remarks Mirrors `startMarkerWatcher`'s tick/scheduleNext/unref/immediate-first-run shape
 * exactly: a self-rescheduling `setTimeout` (never a fixed-interval timer, which could overlap a
 * slow tick), `timer.unref?.()` so it never pins the process, and a per-tick try/catch so one
 * failure never kills the loop.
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
