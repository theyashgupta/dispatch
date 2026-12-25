import type { Session, StatusChannel } from "../../../shared/types.js";
import { store } from "../../store/board.store.js";
import {
  publishActiveActivity,
  publishActivity,
} from "../../shared/session-activity.js";
import {
  CODEX_VIEW_PREFIX,
  capturePane,
  paneSize,
  parseStatusLine,
} from "../../shared/tmux/index.js";
import { killTtyd, trackedTtydSessions } from "../ttyd.js";
import { isPrReviewTmuxName } from "../../../shared/pr-review.js";
import {
  agentOutputView,
  diffFingerprint,
  isRecapOverlay,
} from "./pane-view.js";
import {
  decideScan,
  paneNeedsSize,
  type Decision,
  type ScanInput,
  type SessionState,
} from "./scan-decision.js";
import { ALL_BOARDS } from "../../../shared/board-key.js";
import { PERMISSION_MARKER_PREFIX } from "../../../shared/marker-key.js";

const sessions = new Map<
  string,
  { baseline: string; width: number; height: number; divergentTicks: number }
>();

const agentViews = new Map<string, string>();

const warnedCaptures = new Set<string>();

const markerFreeTicks = new Map<string, number>();

const captureFailures = new Map<string, number>();

const lastMeters = new Map<string, string>();

export interface PaneSample {
  cardId: string;
  sessionId: string;
  tmuxSession: string;
  pane: string;
}

type PaneSink = (sample: PaneSample) => void | Promise<void>;

let paneSink: PaneSink | null = null;

/**
 * Register the one consumer of each captured pane, or clear it with null.
 *
 * @remarks An adapter cannot import orchestration, so bootstrap registers the supervisor here and
 * the 2 s capture stays the only capture.
 */
export function setPaneSink(sink: PaneSink | null): void {
  paneSink = sink;
}

let sweepViews: (() => Promise<void>) | null = null;

/** The stream owns the view and its ttyd, so only it can detach them together. */
export function setViewSweep(sweep: (() => Promise<void>) | null): void {
  sweepViews = sweep;
}

export interface PaneStatusSink {
  markerSeen: (
    ref: { cardId: string; sessionId: string },
    marker: Omit<Extract<Decision, { kind: "applyMarker" }>, "kind"> & {
      reason: string | undefined;
    },
  ) => Promise<void>;
  markerGone: (ref: { cardId: string; sessionId: string }) => Promise<void>;
  outputSeen: (ref: { cardId: string; sessionId: string }) => Promise<boolean>;
}

let statusSink: PaneStatusSink | null = null;

/**
 * Register the one consumer of the pane status decisions, or clear it with null.
 *
 * @remarks The card status module owns the column and an adapter cannot import a module, so bootstrap
 * registers it here. With no sink the scan decides and writes nothing.
 */
export function setPaneStatusSink(sink: PaneStatusSink | null): void {
  statusSink = sink;
}

function feedPaneSink(sample: PaneSample): void {
  if (paneSink === null) return;
  const warn = (err: unknown) =>
    console.warn(`[watcher] pane sink failed: ${(err as Error).message}`);
  try {
    void Promise.resolve(paneSink(sample)).catch(warn);
  } catch (err) {
    warn(err);
  }
}

/**
 * Parse the pane's status line and write the meters to the session record.
 *
 * @remarks Runs before the channel gate so meters stay current on every status channel. Skips the
 * store call when the parsed meters equal the last ones written for that tmux session. A refused
 * or failed write clears that record so the next tick retries.
 */
export function recordSessionMeters(
  cardId: string,
  tmuxSession: string,
  pane: string,
): void {
  const meters = parseStatusLine(pane);
  if (meters === null) return;
  const serialized = JSON.stringify(meters);
  if (lastMeters.get(tmuxSession) === serialized) return;
  void store
    .setSessionMetersIfSession(cardId, tmuxSession, meters)
    .then((written) => {
      if (written) lastMeters.set(tmuxSession, serialized);
      else lastMeters.delete(tmuxSession);
    })
    .catch((err: unknown) => {
      lastMeters.delete(tmuxSession);
      console.warn(`[watcher] meters write failed: ${(err as Error).message}`);
    });
}

/**
 * Scan one session's visible pane and apply at most ONE decision this tick. This is the I/O SHELL:
 * it owns capture, the lazy `paneSize` fetch, the capture-failure dead-session detector, the
 * per-session channel gate, and the report of the pure `decideScan` decision to the status sink. All decision logic lives in `scan-decision.ts`; the two per-session baselines
 * (`sessions` flip-back and `agentViews` dot) are threaded through `SessionState` and written back
 * here without ever being merged. The channel gate demotes everything BELOW it — marker scan,
 * flip-back, and dot pane-diffing — per session, while capture and its 3-strike dead-session
 * detector above the gate stay unconditional on every channel: capture IS the RESIL-01 probe and
 * must run for hook-routed sessions too.
 * @remarks (`WR-05`) Under `auto` the gate demotes this channel ONLY on `card.hookRoutedAt`, which
 * is stamped exclusively by an authenticated hook event. That asymmetry is deliberate: because
 * everything below the gate is this session's LAST status channel, the gate must never close on a
 * prediction (a CLI version parse) that a hook POST will one day arrive — a hook script whose
 * `curl` is missing from the session's PATH fails silently by design, and a predicted latch would
 * leave such a card with no marker scan, no flip-back and no activity dot for the rest of its life.
 * Erring the other way costs at most a brief overlap where both channels are live, which
 * `lastMarker` dedup and the single-writer queue already absorb.
 * @remarks A tick spans several awaits (the pane capture, the lazy size probe, the dot stamp) and
 * `card` is the store's LIVE Map entry, so the hooks channel can mutate it after `decideScan` has
 * already ruled on a now-stale pair of inputs. The dangerous shape is a hook-driven `flipBack` out
 * of `agent_done`/`in_review`, which clears `lastMarker` — the level-triggered scan's only defence
 * against re-firing a marker that is still physically on the pane — so the tick would re-apply the
 * consumed DONE and snap the card the user just re-prompted straight back to Agent Done with a
 * stale summary. Re-comparing the card's `column` and `lastMarker` against the values the decision
 * was computed from, immediately before dispatching, makes the mutation compare-and-swap: a
 * changed card skips this tick and the next one re-decides from the new state. The per-session
 * baselines are still written back, because they describe the pane, not the card. This guard
 * stands on its own — it must not be traded away on the assumption that the channel gate above
 * already excludes hook-routed sessions, since under `auto` a session is pane-routed until its
 * first hook event proves otherwise.
 * @remarks (Phase 91) Driven per-session: the tick loop calls this once for every
 * `store.sessionsWithTmux()` pair, so a card with N live siblings receives N calls per tick, each
 * addressing its OWN session record's `tmuxSession`/`lastMarker`/`hookRoutedAt` — never the card's
 * flat mirror. Reading the mirror here would let one session's hook traffic silence the pane scan
 * of a sibling with no hook channel of its own, or let a sibling's marker write masquerade as a
 * change to THIS session's own compare-and-swap inputs below.
 * @remarks (`CR-01`) `decideScan` CONSUMES the flip-back baseline on the tick it decides
 * `flipBack` (`nextFlip` becomes `undefined`), which is correct only when the store actually
 * moved the card. The sink's `outputSeen` reports whether it did, and a suppressed move RETAINS the
 * existing baseline instead of deleting it — otherwise the evidence for a refused move is thrown
 * away and the retry needs two fresh divergent ticks, which an agent that has already finished
 * replying never produces. Retaining the baseline keeps the retry level-triggered: the next
 * divergent tick re-fires immediately.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
async function scanSession(
  card: { id: string; column: string },
  session: Session,
  channel: StatusChannel,
): Promise<void> {
  const tmuxName = session.tmuxSession;
  if (!tmuxName) return;

  if (card.column === "todo") {
    publishActivity(card.id, null);
    return;
  }

  let pane: string;
  try {
    pane = await capturePane(`=${tmuxName}:`, { join: true });
    warnedCaptures.delete(tmuxName);
    captureFailures.delete(tmuxName);
  } catch (err) {
    if (store.isCleaningUp(card.id)) {
      publishActivity(card.id, null);
      return;
    }
    const fails = (captureFailures.get(tmuxName) ?? 0) + 1;
    if (fails >= 3) {
      captureFailures.delete(tmuxName);
      publishActiveActivity(
        card.id,
        session.id,
        store.getCard(card.id)?.activeSessionId,
        null,
      );
      if (session.runtime === "stream") {
        await store.detachSessionTerminal(card.id, session.id);
      } else {
        await store.markSessionLost(card.id, session.id);
      }
      return;
    }
    captureFailures.set(tmuxName, fails);
    if (!warnedCaptures.has(tmuxName)) {
      warnedCaptures.add(tmuxName);
      console.warn(
        `[watcher] capture failed for a session, skipping until it recovers: ${(err as Error).message}`,
      );
    }
    return;
  }

  recordSessionMeters(card.id, tmuxName, pane);
  feedPaneSink({
    cardId: card.id,
    sessionId: session.id,
    tmuxSession: tmuxName,
    pane,
  });

  const paneRouted =
    channel === "pane" || (channel === "auto" && session.hookRoutedAt == null);
  if (!paneRouted) return;

  if (isRecapOverlay(pane)) return;

  const prev: SessionState = {
    flip: sessions.get(tmuxName),
    agentView: agentViews.get(tmuxName),
    markerFreeStreak: markerFreeTicks.get(tmuxName) ?? 0,
  };

  let width = Number.NaN;
  let height = Number.NaN;
  const probe: ScanInput = {
    pane,
    width,
    height,
    column: card.column,
    lastMarker: session.lastMarker,
  };
  if (paneNeedsSize(probe)) {
    try {
      ({ width, height } = await paneSize(`=${tmuxName}:`));
    } catch {}
  }

  const input: ScanInput = {
    pane,
    width,
    height,
    column: card.column,
    lastMarker: session.lastMarker,
  };
  if (input.lastMarker?.startsWith(PERMISSION_MARKER_PREFIX)) return;
  const { decision, next } = decideScan(input, prev);

  if (prev.agentView !== undefined && next.agentView !== prev.agentView) {
    await store.setOutputChanged(card.id, new Date().toISOString());
  }

  if (
    process.env.AK_WATCH_DEBUG &&
    card.column === "needs_input" &&
    prev.flip &&
    Number.isFinite(width) &&
    width === prev.flip.width &&
    height === prev.flip.height
  ) {
    const view = agentOutputView(pane);
    if (view !== prev.flip.baseline) {
      const divergentTicks = prev.flip.divergentTicks + 1;
      console.warn(
        `[watcher] agent-output divergence tick ${divergentTicks}/2: ${diffFingerprint(prev.flip.baseline, view)}`,
      );
    }
  }

  const decisionInputsStillLive =
    card.column === input.column && session.lastMarker === input.lastMarker;

  const ref = { cardId: card.id, sessionId: session.id };
  let flipSuppressed = false;
  if (decisionInputsStillLive) {
    switch (decision.kind) {
      case "nothing":
      case "setOutputChanged":
        break;
      case "clearLastMarker":
        await statusSink?.markerGone(ref);
        break;
      case "applyMarker":
        await statusSink?.markerSeen(ref, {
          column: decision.column,
          reason: decision.reason,
          key: decision.key,
        });
        break;
      case "flipBack":
        flipSuppressed = (await statusSink?.outputSeen(ref)) !== true;
        break;
    }
  }

  if (next.flip) sessions.set(tmuxName, next.flip);
  else if (!flipSuppressed) sessions.delete(tmuxName);
  if (next.agentView !== undefined) agentViews.set(tmuxName, next.agentView);
  else agentViews.delete(tmuxName);
  if (next.markerFreeStreak > 0)
    markerFreeTicks.set(tmuxName, next.markerFreeStreak);
  else markerFreeTicks.delete(tmuxName);
}

/**
 * Answer the tracked sessions whose pane no card owns any more.
 *
 * @remarks A pull request review session has no card, and the review service owns its ttyd, so it is
 * never an orphan here.
 */
export function orphanedSessions(
  tracked: Iterable<string>,
  live: ReadonlySet<string>,
): string[] {
  return [...tracked].filter(
    (session) =>
      !live.has(session) &&
      !isPrReviewTmuxName(session) &&
      !session.startsWith(CODEX_VIEW_PREFIX),
  );
}

/** End-of-tick reaping. See docs/adr/pane-baselines.md. */
function reapDeadSessions(): void {
  const liveSessions = new Set(
    store
      .sessionsWithTmux(ALL_BOARDS)
      .map((pair) => pair.session.tmuxSession)
      .filter(Boolean),
  );
  const tracked = new Set<string>([
    ...sessions.keys(),
    ...warnedCaptures,
    ...markerFreeTicks.keys(),
    ...captureFailures.keys(),
    ...lastMeters.keys(),
    ...agentViews.keys(),
    ...trackedTtydSessions(),
  ]);
  for (const session of orphanedSessions(tracked, liveSessions)) {
    sessions.delete(session);
    warnedCaptures.delete(session);
    markerFreeTicks.delete(session);
    captureFailures.delete(session);
    lastMeters.delete(session);
    agentViews.delete(session);
    killTtyd(session);
  }
}

/** Start the fire-and-forget 2s pane watcher. See docs/adr/adapter-timers.md. */
export function startMarkerWatcher(statusChannel: StatusChannel): void {
  async function tick(): Promise<void> {
    try {
      for (const { card, session } of store.sessionsWithTmux(ALL_BOARDS)) {
        await scanSession(card, session, statusChannel);
      }
      reapDeadSessions();
      await sweepViews?.();
    } catch (err) {
      console.error(
        `[watcher] tick failed, continuing: ${(err as Error).message}`,
      );
    } finally {
      scheduleNext();
    }
  }

  function scheduleNext(): void {
    const timer = setTimeout(() => void tick(), 2000);
    timer.unref?.();
  }

  void tick();
}
