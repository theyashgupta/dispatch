import { messageQueue, type QueueMessage } from "./data/index.js";

export function addMessage(input: QueueMessage) {
  flush(input.sessionId);
  return messageQueue().addMessage(input);
}

export function finishTurn(
  sessionId: string,
  current: string | null,
  next?: string,
) {
  return messageQueue().finishTurn(sessionId, current, next);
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
  return messageQueue().unsentText(sessionId);
}

export function sweepQueue() {
  messageQueue().sweepQueue();
  pending.clear();
}

const pending = new Map<string, (() => void)[]>();

function flush(sessionId: string) {
  const writes = pending.get(sessionId);
  if (!writes) return;
  while (writes.length) {
    writes[0]();
    writes.shift();
  }
  pending.delete(sessionId);
}

/** An event cannot report a failed write to the sender. Retry only changes that cannot send a message. */
function defer(sessionId: string, write: () => void) {
  console.warn("[stream] message queue write failed");
  const writes = pending.get(sessionId) ?? [];
  writes.push(write);
  pending.set(sessionId, writes);
}

export function endMessage(
  sessionId: string,
  current: string | null,
  next?: string,
): boolean {
  if (current === null && next === undefined) return true;
  try {
    flush(sessionId);
    return finishTurn(sessionId, current, next);
  } catch {
    defer(sessionId, () => {
      if (current !== null) finishTurn(sessionId, current);
    });
    return false;
  }
}

export function settleMessages(
  sessionId: string,
  ids: readonly string[],
  keep: boolean,
) {
  if (!ids.length) return;
  const write = () => dropMessages(sessionId, ids, keep);
  try {
    flush(sessionId);
    write();
  } catch {
    defer(sessionId, write);
  }
}
