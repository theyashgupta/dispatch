import { RESUMING_TEXT } from "../../shared/session-park.js";
import { isResuming } from "../modules/sessions/index.js";
import { store } from "../store/board.store.js";
import { listSessions } from "../shared/tmux/index.js";
import { adoptAndSweep } from "../adapters/ttyd.js";
import { registerHookToken } from "../services/orchestration/hook-tokens.js";
import { ALL_BOARDS } from "../../shared/board-key.js";

/**
 * Reconcile persisted card state against live tmux reality once at boot: mark every SESSION a
 * card owns whose tmux pane has vanished as session-lost, re-register the persisted hook token
 * of every still-live session (sessions deliberately outlive backend restarts; a memory-only
 * token registry would silently 401 their hook POSTs), and adopt-then-sweep ttyd processes
 * (ROBU-01) — re-adopting a live, port-confirmed ttyd instead of unconditionally reaping it, so a
 * restart never drops the user's open terminal iframe. Tolerant of every tmux error.
 * Dead sessions flow through the store's session-lost mutator, which clears AND unregisters the
 * hook token (the store's clearHookToken chokepoint), so no stale registration is possible.
 * Logs counts only, never token values, ports, or PIDs (T-04-04).
 * @remarks IN-01 compares each session's own PERSISTED `tmuxSession`, with no derived-name
 * fallback (Phase 91 removed the `"dsp-" + card.identifier` guess — it was provably unreachable
 * once the iteration source already filters on a non-null `tmuxSession`, and keeping it would let
 * two sibling sessions collide on one derived name at N greater than 1) and no null-guard either:
 * `sessionsWithTmux()` now carries the non-null `tmuxSession` in its RETURN TYPE, so the
 * narrowing costs no dead runtime branch — the same justification that removed the fallback; IN-02 empty-map baseline
 * recovery (a dead server degrades to an empty live Set, never a crash); IN-03 skips ONLY To Do
 * for session-lost marking. Done is marked lost like any live column: a Done card whose tmux
 * died while the backend was down must offer Resume, not a stale `tmuxSession` whose Reconnect
 * dead-ends on a vanished pane (the deferred-cleanup case is guarded by `isCleaningUp`, not by
 * column); IN-04 orphaned-ttyd teardown, now
 * adopt-then-narrow-sweep rather than reap-everything; tolerant swallow-to-default (NEW-10) via
 * `listSessions`; a session whose adoption attempt fails clears its own stale `ttydPort` and
 * degrades to exactly the pre-ROBU-01 reap+respawn behavior.
 * @remarks (Phase 91, RECON-01) Iterates `store.sessionsWithTmux()` — every session a card owns,
 * not only its active projection — against the SAME single `listSessions` read taken once before
 * the loop. A card with some sessions live and some dead has the dead ones marked lost
 * individually (the store derives the card-level lost flag and repairs the active pointer if it
 * named a dead session), the live ones untouched: a card is never swept because a sibling of the
 * same ticket died. The four counters below now count SESSIONS, not cards, and the log line says
 * so (`IN-03`): keeping a "cards" label that had become false is what would actually shift an
 * operator's mental model silently, since at N greater than 1 a session count read as a card count
 * is simply wrong.
 * @see docs/ARCHITECTURE.md#resilience-and-reconcile
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
export async function reconcileSessions(): Promise<void> {
  for (const card of store.listCards(ALL_BOARDS)) {
    if (card.statusReason === RESUMING_TEXT && !isResuming(card.id))
      await store.setStatusReason(card.id, null, RESUMING_TEXT);
  }
  const live = await listSessions();
  let lost = 0;
  let rebuilt = 0;
  const candidates: {
    session: string;
    port: number;
    cardId: string;
    sessionId: string;
  }[] = [];
  for (const { card, session } of store.sessionsWithTmux(ALL_BOARDS)) {
    const sessionName = session.tmuxSession;
    if (!live.has(sessionName)) {
      if (session.runtime === "stream") {
        await store.detachSessionTerminal(card.id, session.id);
      } else if (card.column !== "todo") {
        await store.markSessionLost(card.id, session.id);
        lost++;
      }
      continue;
    }
    if (session.hookToken) {
      registerHookToken(session.hookToken, card.id, session.id);
      rebuilt++;
    }
    if (session.ttydPort != null) {
      candidates.push({
        session: sessionName,
        port: session.ttydPort,
        cardId: card.id,
        sessionId: session.id,
      });
    }
  }
  const adopted = await adoptAndSweep(candidates);
  for (const c of candidates) {
    if (!adopted.has(c.session))
      await store.clearStaleTtydPort(c.cardId, c.sessionId);
  }
  console.log(
    `[reconcile] session-lost sessions: ${lost}; hook tokens rebuilt: ${rebuilt}; ttyd adopted: ${adopted.size}; ttyd candidates not adopted: ${candidates.length - adopted.size}`,
  );
  await markStreamTurnsLost();
}

const TURN_STATES: ReadonlySet<string | undefined> = new Set([
  "working",
  "permission_prompt",
  "needs_input",
]);

/**
 * Set every stream session that was mid-turn at the last shutdown to `idle` with `turn_lost`.
 *
 * @remarks The stream child dies with Dispatch, so its turn and any open request are gone. Nothing
 * is spawned here: the next message starts the process with `--resume`. A session with its
 * terminal still open is skipped, because that state belongs to the live tmux Claude.
 */
export async function markStreamTurnsLost(): Promise<number> {
  let marked = 0;
  for (const card of store.listCards(ALL_BOARDS)) {
    if (card.sessionLost === true) continue;
    for (const session of card.sessions ?? []) {
      if (
        session.runtime !== "stream" ||
        session.tmuxSession != null ||
        !TURN_STATES.has(session.state)
      ) {
        continue;
      }
      if (
        await store.setSessionStateIfSession(
          card.id,
          session.id,
          "idle",
          "turn_lost",
        )
      ) {
        marked++;
      }
    }
  }
  return marked;
}
