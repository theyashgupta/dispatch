import { sleep } from "../../shared/exec/index.js";
import { boardRepository as store } from "../../store/board-repository.js";

const inFlight = new Set<string>();

export const cardLockTiming = { waitMs: 10_000, pollMs: 50 };

/** True while a relaunch, move, view change or pause holds the card lock. */
export function cardLocked(cardId: string): boolean {
  return inFlight.has(cardId);
}

/**
 * Resolve once no one holds the card lock, or after `cardLockTiming.waitMs`.
 *
 * @remarks A start in flight and a pause are not waited for, since they can last for minutes. The
 * caller still handles `busy`, because the wait can run out.
 */
export async function cardLockFree(cardId: string): Promise<void> {
  const deadline = Date.now() + cardLockTiming.waitMs;
  while (inFlight.has(cardId) && Date.now() < deadline) {
    await sleep(cardLockTiming.pollMs);
  }
}

/**
 * Run `fn` under the card lock, or return `busy` while a start, relaunch, move or pause holds it
 * or the card is paused.
 *
 * @remarks Run Claude and the account move share it because two overlapping `send-keys -l`
 * interleave on one shell line, and a paused pane must never receive typed input. Only pause and
 * unpause pass `allowPaused`.
 */
export async function withCardLock<T>(
  cardId: string,
  fn: () => Promise<T>,
  opts: { allowPaused?: boolean } = {},
): Promise<T | "busy"> {
  if (inFlight.has(cardId) || store.isStarting(cardId)) return "busy";
  if (!opts.allowPaused && store.getCard(cardId)?.paused) return "busy";
  inFlight.add(cardId);
  try {
    return await fn();
  } finally {
    inFlight.delete(cardId);
  }
}

const resumes = new Map<string, Promise<void>>();

/** A notice may be replaced while the process still waits for readiness. */
export function isResuming(cardId: string): boolean {
  return resumes.has(cardId);
}

/** A send can join a launch even after the active session has changed state. */
export function pendingResume(cardId: string): Promise<void> | undefined {
  return resumes.get(cardId);
}

/** A send and an explicit resume must observe the same readiness result. */
export function withResume(
  cardId: string,
  start: () => Promise<void>,
): Promise<void> {
  const pending = resumes.get(cardId);
  if (pending) return pending;
  const launch = start().finally(() => resumes.delete(cardId));
  resumes.set(cardId, launch);
  return launch;
}
