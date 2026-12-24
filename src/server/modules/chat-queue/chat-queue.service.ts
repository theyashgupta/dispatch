import { messageQueue, type QueueMessage } from "./data/index.js";

const pending = new Map<string, string[]>();

/** A failed hold must be saved before another send can erase the running text. */
function flush(sessionId: string) {
  const ids = pending.get(sessionId);
  if (!ids) return;
  dropMessages(sessionId, ids, true);
  pending.delete(sessionId);
}

export function addMessage(input: QueueMessage) {
  flush(input.sessionId);
  return messageQueue().addMessage(input);
}

export function finishTurn(
  sessionId: string,
  current: string | null,
  next?: string,
) {
  flush(sessionId);
  if (current === null && next !== undefined)
    return messageQueue().claimMessage(sessionId, next);
  return messageQueue().finishTurn(sessionId, next);
}

export function dropMessages(
  sessionId: string,
  ids: readonly string[],
  keep: boolean,
) {
  if (ids.length) messageQueue().dropMessages(sessionId, ids, keep);
}

export function unsentText(sessionId: string) {
  try {
    flush(sessionId);
  } catch {
    console.warn("[stream] message queue retry failed");
  }
  try {
    return messageQueue().unsentText(sessionId);
  } catch {
    console.warn("[stream] message queue read failed");
    return null;
  }
}

export function sweepQueue() {
  messageQueue().sweepQueue();
  pending.clear();
}

export function endMessage(
  sessionId: string,
  current: string | null,
  next?: string,
): boolean {
  if (current === null && next === undefined) return true;
  try {
    flush(sessionId);
    return messageQueue().finishTurn(sessionId, next);
  } catch {
    console.warn("[stream] message queue write failed");
    return false;
  }
}

export function settleMessages(
  sessionId: string,
  ids: readonly string[],
  keep: boolean,
) {
  try {
    dropMessages(sessionId, ids, keep);
  } catch {
    console.warn("[stream] message queue write failed");
    if (keep)
      pending.set(sessionId, [...(pending.get(sessionId) ?? []), ...ids]);
  }
}
