import type { SessionTurnState } from "../../../shared/types.js";
import { capturePane } from "../../shared/tmux/index.js";
import { permissionHeld, questionOpen } from "../../modules/questions/index.js";
import { parseLimitSurface } from "../domain/limit-surface.js";
import { boardRepository as store } from "../../store/board-repository.js";
import { getHooksRuntime } from "../../shared/config/index.js";

const BUSY_PANE = /esc to interrupt/;

const recorded = new Map<string, SessionTurnState>();
const paneLimited = new Set<string>();
const relaunched = new Set<string>();
const stopped = new Set<string>();
const cleared = new Set<string>();

const keyOf = (cardId: string, sessionId: string): string =>
  `${cardId}:${sessionId}`;

type LimitListener = (
  cardId: string,
  sessionId: string,
  pane: string | null,
) => void;

const limitListeners: LimitListener[] = [];

/**
 * Register a listener for each limit signal.
 *
 * @remarks A signal is a rate limit `StopFailure` (pane `null`) or a pane check that first shows a
 * limit surface for a session. A listener must not throw; it runs inside the turn state read.
 */
export function onLimitSignal(listener: LimitListener): void {
  limitListeners.push(listener);
}

function signalLimit(
  cardId: string,
  sessionId: string,
  pane: string | null,
): void {
  for (const listener of limitListeners) listener(cardId, sessionId, pane);
}

/**
 * Record the turn state one hook event implies for a session; other events change nothing.
 *
 * @remarks A `StopFailure` for any error other than a rate limit still ends the turn, so it reads
 * as idle.
 */
export function recordTurnEvent(
  cardId: string,
  sessionId: string,
  event: unknown,
  error: unknown,
): void {
  let next: SessionTurnState | undefined;
  if (event === "UserPromptSubmit") next = "busy";
  else if (event === "Stop") next = "idle";
  else if (event === "StopFailure")
    next = error === "rate_limit" ? "limit" : "idle";
  if (next !== undefined) {
    recorded.set(keyOf(cardId, sessionId), next);
    relaunched.delete(keyOf(cardId, sessionId));
    if (event === "UserPromptSubmit") {
      clearTurnStopped(cardId, sessionId);
      clearSessionCleared(cardId, sessionId);
    }
  }
  if (next === "limit") signalLimit(cardId, sessionId, null);
}

/**
 * Record a turn that ended with no `Stop` hook, as a pane interrupt does, in the hook state and the card state.
 *
 * @remarks Escape fires no `Stop` hook, so the supervisor would need three idle samples 60 s apart
 * before the card leaves `working`. The stop mark lets it read a pane with no busy sign as idle at
 * once, until the next send or a busy pane.
 */
export async function recordTurnStopped(
  cardId: string,
  sessionId: string,
): Promise<void> {
  recordTurnEvent(cardId, sessionId, "Stop", undefined);
  stopped.add(keyOf(cardId, sessionId));
  await store.setSessionStateIfSession(cardId, sessionId, "idle");
}

/** True while a recorded stop has not yet met a send or a busy pane. */
export function turnStopped(cardId: string, sessionId: string): boolean {
  return stopped.has(keyOf(cardId, sessionId));
}

/** Drop the stop mark of a session. */
export function clearTurnStopped(cardId: string, sessionId: string): void {
  stopped.delete(keyOf(cardId, sessionId));
}

/** A clear confirms an idle turn, but a later draft belongs to the user. */
export async function recordSessionCleared(
  cardId: string,
  sessionId: string,
): Promise<void> {
  recordTurnEvent(cardId, sessionId, "Stop", undefined);
  clearTurnStopped(cardId, sessionId);
  cleared.add(keyOf(cardId, sessionId));
  await store.setSessionStateIfSession(cardId, sessionId, "idle");
}

export function sessionCleared(cardId: string, sessionId: string): boolean {
  return cleared.has(keyOf(cardId, sessionId));
}

export function clearSessionCleared(cardId: string, sessionId: string): void {
  cleared.delete(keyOf(cardId, sessionId));
}

/** Note that Dispatch relaunched a session's Claude and saw it ready for input. */
export function markRelaunched(cardId: string, sessionId: string): void {
  relaunched.add(keyOf(cardId, sessionId));
}

/**
 * True when Dispatch knows that the session has no running turn.
 *
 * @remarks No hook reports a turn right after a relaunch, so the relaunch itself is the evidence
 * until the first hook event.
 */
export function turnKnownEnded(cardId: string, sessionId: string): boolean {
  const key = keyOf(cardId, sessionId);
  return recorded.get(key) === "idle" || relaunched.has(key);
}

/**
 * Read the state the hooks last recorded for a session; `unknown` before the first event since boot.
 */
export function recordedTurnState(
  cardId: string,
  sessionId: string,
): SessionTurnState {
  return recorded.get(keyOf(cardId, sessionId)) ?? "unknown";
}

/**
 * Drop a session's recorded state when its hook channel dies.
 */
export function forgetTurnState(
  cardId: string,
  sessionId: string | undefined,
): void {
  if (sessionId === undefined) return;
  recorded.delete(keyOf(cardId, sessionId));
  paneLimited.delete(keyOf(cardId, sessionId));
  relaunched.delete(keyOf(cardId, sessionId));
  clearTurnStopped(cardId, sessionId);
  clearSessionCleared(cardId, sessionId);
}

/** Read the turn state a Claude pane shows. */
export function paneTurnState(pane: string): SessionTurnState {
  if (BUSY_PANE.test(pane)) return "busy";
  if (parseLimitSurface(pane) !== null) return "limit";
  return "idle";
}

/** Combine the hook state with the pane check, where a busy or limit pane wins. */
export function resolveTurnState(
  hook: SessionTurnState,
  pane: string,
  paneOnly: boolean,
): SessionTurnState {
  const seen = paneTurnState(pane);
  if (paneOnly || hook === "unknown" || seen !== "idle") return seen;
  return hook;
}

/**
 * Resolve the turn state of a session whose pane runs Claude, given the pane text just captured.
 *
 * @remarks A limit signal goes out only when the pane itself enters a limit surface, so a hook
 * `limit` on an idle pane or a surface left on screen never signals again. A held question reads as
 * busy, because the turn waits for it under a normal input box.
 */
export function turnStateOf(
  cardId: string,
  sessionId: string,
  pane: string,
): SessionTurnState {
  const key = keyOf(cardId, sessionId);
  if (paneTurnState(pane) !== "limit") paneLimited.delete(key);
  else if (!paneLimited.has(key)) {
    paneLimited.add(key);
    signalLimit(cardId, sessionId, pane);
  }
  if (questionOpen(sessionId) || permissionHeld(sessionId)) return "busy";
  return resolveTurnState(
    recordedTurnState(cardId, sessionId),
    pane,
    getHooksRuntime()?.statusChannel === "pane",
  );
}

/**
 * Read the turn state of a live session from a fresh pane capture; `unknown` when the capture fails.
 */
export async function liveTurnState(
  cardId: string,
  sessionId: string,
  tmuxSession: string,
): Promise<SessionTurnState> {
  try {
    return turnStateOf(
      cardId,
      sessionId,
      await capturePane(`=${tmuxSession}:`),
    );
  } catch {
    return "unknown";
  }
}
