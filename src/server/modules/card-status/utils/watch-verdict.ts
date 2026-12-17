import {
  paneBusy,
  paneDialog,
  paneReady,
  paneTrustDialog,
} from "../../../services/domain/supervisor-state.js";
import type { SessionFacts } from "./decide-column.js";

export interface Verdict {
  state: "busy" | "idle" | "dialog" | "stopped";
  reason: string;
  listed?: true;
}

export interface WatchReading {
  lost: boolean;
  paneGone: boolean;
  listed: boolean;
  entry: {
    status?: string | undefined;
    waitingFor?: string | undefined;
  } | null;
  pane: string | null;
  shellAtPrompt: boolean;
  hook: {
    turn: SessionFacts["turn"];
    pending: boolean;
    checkArmed: boolean;
  };
}

const MAX_REASON = 200;

const STOPPED: Verdict = { state: "stopped", reason: "Claude is not running" };

/**
 * Read the state of one session from the proofs of a tick, or null when this tick proves nothing.
 *
 * @remarks The first proof that matches wins: a dead process, an open dialog, the session list, the
 * last hook event, then the terminal text. The terminal text alone never gives idle. A null
 * process read arrives as `paneGone: false`, so it is never read as a dead session.
 */
export function verdictOf(reading: WatchReading): Verdict | null {
  const { entry, pane, hook } = reading;
  if (reading.lost || reading.paneGone) return STOPPED;

  const paneDialogOpen =
    entry === null &&
    pane !== null &&
    !paneBusy(pane) &&
    (paneDialog(pane) || (hook.turn === "unknown" && paneTrustDialog(pane)));
  if (entry === null && reading.listed && reading.shellAtPrompt) return STOPPED;

  if (entry?.status === "waiting") {
    const asked = (entry.waitingFor ?? "a dialog")
      .replace(/[\s\p{Cc}]+/gu, " ")
      .trim();
    return {
      state: "dialog",
      reason: Array.from(`Waiting: ${asked}`).slice(0, MAX_REASON).join(""),
    };
  }
  if (paneDialogOpen)
    return { state: "dialog", reason: "Dialog open in the terminal" };

  if (entry !== null) {
    if (entry.status === "busy")
      return { state: "busy", reason: "Session list: busy" };
    if (entry.status === "idle")
      return { state: "idle", reason: "Session list: idle", listed: true };
    return null;
  }

  let idleCandidate = false;
  if (!reading.listed) {
    if (hook.turn === "prompted" || hook.turn === "running")
      return { state: "busy", reason: "Last hook event: turn runs" };
    idleCandidate = hook.turn === "ended" && !hook.pending && !hook.checkArmed;
  }

  if (pane === null) return null;
  if (paneBusy(pane)) return { state: "busy", reason: "Terminal shows work" };
  if (idleCandidate && paneReady(pane))
    return { state: "idle", reason: "Last hook event: turn ended" };
  return null;
}
