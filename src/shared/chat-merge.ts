import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "./transcript-events.js";

/**
 * Upsert the events of a stream delta into the loaded pages, newest page first.
 *
 * @remarks
 * A known id is replaced in the page that holds it, so a tool event gains its result in place.
 * A new event goes into the newest page in seq order, unless it is older than the loaded window
 * while older pages exist, because the next "Load earlier" fetch brings it. Returns null when the
 * delta is of another generation, which means the caller must refetch.
 */
export function mergeTranscriptDelta(
  pages: TranscriptPage[],
  delta: TranscriptDelta,
): TranscriptPage[] | null {
  const newest = pages[0];
  if (newest === undefined || newest.generation !== delta.generation) {
    return null;
  }
  const oldest = pages[pages.length - 1];
  const oldestSeq = oldest.events[0]?.seq;
  const next = pages.map((page) => ({ ...page, events: [...page.events] }));
  const added: ChatEvent[] = [];
  for (const event of delta.events) {
    const page = next.find((p) => p.events.some((e) => e.id === event.id));
    if (page !== undefined) {
      page.events = page.events.map((e) => (e.id === event.id ? event : e));
      continue;
    }
    if (oldest.hasOlder && oldestSeq !== undefined && event.seq < oldestSeq) {
      continue;
    }
    added.push(event);
  }
  const head = next[0];
  head.events = [...head.events, ...added].sort((a, b) => a.seq - b.seq);
  head.rev = Math.max(head.rev, delta.rev);
  head.format = delta.format;
  head.usage = delta.usage ?? head.usage;
  head.found = head.found || added.length > 0;
  return next;
}

/** All loaded events in seq order, oldest first, from pages stored newest first. */
export function chatEvents(pages: readonly TranscriptPage[]): ChatEvent[] {
  return [...pages].reverse().flatMap((page) => page.events);
}
