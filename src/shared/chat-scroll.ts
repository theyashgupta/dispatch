import type { ChatEvent } from "./transcript-events.js";

/** A shorter viewport can leave a gap at the bottom without firing a scroll event. */
export function scrollTopAfterResize(
  pinned: boolean,
  scrollTop: number,
  scrollHeight: number,
): number {
  return pinned ? scrollHeight : scrollTop;
}

export function newestTopSeq(events: readonly ChatEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (
      event.parent === undefined &&
      !(event.type === "assistant" && event.partial)
    )
      return event.seq;
  }
  return null;
}

/**
 * The count of top level user and assistant messages newer than the seq the reader left the bottom at.
 *
 * @remarks It counts by seq, not by list length, because Load earlier prepends events while the reader is away.
 */
export function newMessageCount(
  events: readonly ChatEvent[],
  sinceSeq: number,
): number {
  return events.filter(
    (e) =>
      e.parent === undefined &&
      e.seq > sinceSeq &&
      (e.type === "user" || (e.type === "assistant" && !e.partial)),
  ).length;
}

export function runningRowOffset(
  height: number,
  top: number,
  bottom: number,
  pinned = true,
): number {
  if (!pinned) return 0;
  if (top < 0 || bottom - top > height) return top;
  return Math.max(0, bottom - height);
}

export function groupScrollPinned(
  body: { scrollTop: number; clientHeight: number; scrollHeight: number },
  revealedTop: number | null,
): boolean {
  return (
    body.scrollTop === revealedTop ||
    body.scrollHeight - body.clientHeight - body.scrollTop <= 1
  );
}
