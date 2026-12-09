import { randomUUID } from "node:crypto";
import type { Card } from "../../../shared/types.js";
import { hasLiveSession } from "../../../shared/stream-session.js";
import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "../../../shared/transcript-events.js";
import { readTranscriptFrom } from "../../adapters/transcript.js";
import { boardRepository } from "../../store/board-repository.js";
import {
  createTranscriptMapper,
  type MapperState,
  type TranscriptMapper,
} from "../domain/transcript-events.js";
import { rootOf } from "./supervisor-record.js";
import { sessionTranscriptPath } from "./supervisor-transcript.js";

export const transcriptTiming = {
  pollMs: 1_000,
  chunkBytes: 4 * 1024 * 1024,
};

export const transcriptLimits = {
  windowEvents: 1_000,
  markEvery: 200,
  marksMax: 512,
  resultSlack: 200,
};

const CACHE_MAX = 8;

export type TranscriptCursor = { generation: string; since: number };

export type TranscriptFrame =
  | { kind: "delta"; delta: TranscriptDelta }
  | { kind: "reset"; generation: string; rev: number }
  | { kind: "end" };

interface Mark {
  offset: number;
  state: MapperState;
}

interface Cache {
  path: string | null;
  sessionId: string | null;
  cwd: string;
  offset: number;
  floor: number;
  evictedRev: number;
  marks: Mark[];
  ino: number | null;
  mapper: TranscriptMapper;
  events: ChatEvent[];
  revs: Map<string, number>;
  rev: number;
  generation: string;
  refreshing: Promise<void> | null;
  listeners: Set<(end?: boolean) => void>;
  poll: object | null;
  timer: NodeJS.Timeout | undefined;
}

const caches = new Map<string, Cache>();

/** The empty file state of a cache pointed at a file and session, with a new generation. */
function fresh(path: string | null, sessionId: string | null, cwd: string) {
  return {
    path,
    sessionId,
    cwd,
    offset: 0,
    floor: 0,
    evictedRev: 0,
    marks: [] as Mark[],
    ino: null as number | null,
    mapper: createTranscriptMapper({ cwd }),
    events: [] as ChatEvent[],
    revs: new Map<string, number>(),
    rev: 0,
    generation: randomUUID(),
  };
}

/**
 * The cache of a card, moved to the most recent end, with the oldest unwatched caches evicted.
 *
 * @remarks A cache with a stream subscriber is never evicted, so the map can exceed the cap while
 * more than eight cards are watched.
 */
function cacheOf(cardId: string): Cache {
  let cache = caches.get(cardId);
  if (cache) caches.delete(cardId);
  else {
    cache = {
      ...fresh(null, null, ""),
      refreshing: null,
      listeners: new Set(),
      poll: null,
      timer: undefined,
    };
  }
  caches.set(cardId, cache);
  for (const [id, c] of caches) {
    if (caches.size <= CACHE_MAX) break;
    if (c.listeners.size === 0 && c !== cache) caches.delete(id);
  }
  return cache;
}

/** Read the new complete lines of the card's transcript into its cache, 4 MiB at a time. */
async function load(cache: Cache, card: Card): Promise<void> {
  const session = card.sessions?.find((s) => s.id === card.activeSessionId);
  const path = session ? await sessionTranscriptPath(card, session) : null;
  const sessionId = session?.id ?? null;
  const cwd = session ? rootOf(card, session) : "";
  if (path !== cache.path || sessionId !== cache.sessionId)
    Object.assign(cache, fresh(path, sessionId, cwd));
  if (path === null) return;
  for (;;) {
    const chunk = await readTranscriptFrom(
      path,
      cache.offset,
      transcriptTiming.chunkBytes,
    );
    if (chunk === null) return;
    if (
      chunk.size < cache.offset ||
      (cache.ino !== null && chunk.ino !== cache.ino)
    ) {
      Object.assign(cache, fresh(path, sessionId, cwd));
      continue;
    }
    cache.ino = chunk.ino;
    for (const [i, line] of chunk.lines.entries()) {
      const state = cache.mapper.state();
      const last = cache.marks.at(-1);
      if (!last || state.seq - last.state.seq >= transcriptLimits.markEvery)
        addMark(cache, { offset: chunk.starts[i], state });
      for (const event of cache.mapper.push(line)) {
        if (event.seq < cache.floor) continue;
        if (!cache.revs.has(event.id)) cache.events.push(event);
        cache.revs.set(event.id, ++cache.rev);
      }
    }
    trim(cache);
    const advanced = chunk.nextOffset > cache.offset;
    cache.offset = chunk.nextOffset;
    if (!advanced || cache.offset >= chunk.size) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Record a re-read point, dropping every other older mark once the list is full.
 *
 * @remarks Thinning keeps the first mark, so any seq stays reachable while the gap between marks grows.
 */
function addMark(cache: Cache, mark: Mark): void {
  cache.marks.push(mark);
  if (cache.marks.length > transcriptLimits.marksMax)
    cache.marks = cache.marks.filter((_, i) => i % 2 === 0);
}

/** Drop the oldest events of a cache beyond the window cap. */
function trim(cache: Cache): void {
  const over = cache.events.length - transcriptLimits.windowEvents;
  if (over <= 0) return;
  for (const event of cache.events.splice(0, over)) {
    cache.evictedRev = Math.max(
      cache.evictedRev,
      cache.revs.get(event.id) ?? 0,
    );
    cache.revs.delete(event.id);
  }
  cache.floor = cache.events[0]?.seq ?? cache.floor + over;
}

/**
 * Re-read the events with a seq in `[start, end)` from the file, from the last mark at or before `start`.
 *
 * @remarks
 * Reading goes on for `resultSlack` events past `end`, so a tool result written after its call still
 * attaches. It stops at the offset the cache has read, or when the file is replaced.
 */
async function readOlder(
  cache: Cache,
  start: number,
  end: number,
): Promise<ChatEvent[]> {
  const { path, ino, offset: limit } = cache;
  const mark = [...cache.marks].reverse().find((m) => m.state.seq <= start);
  if (path === null || mark === undefined) return [];
  const mapper = createTranscriptMapper({ cwd: cache.cwd, from: mark.state });
  const stop = end + transcriptLimits.resultSlack;
  const found = new Map<string, ChatEvent>();
  let offset = mark.offset;
  while (offset < limit && mapper.state().seq < stop) {
    const chunk = await readTranscriptFrom(
      path,
      offset,
      transcriptTiming.chunkBytes,
    );
    if (chunk === null || chunk.ino !== ino || chunk.nextOffset <= offset)
      break;
    for (const [i, line] of chunk.lines.entries()) {
      if (chunk.starts[i] >= limit || mapper.state().seq >= stop) break;
      for (const event of mapper.push(line)) {
        if (event.seq >= start && event.seq < end) found.set(event.id, event);
      }
    }
    offset = chunk.nextOffset;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return [...found.values()].sort((a, b) => a.seq - b.seq);
}

/** Bring a card's cache up to date, sharing one read between concurrent callers. */
async function refresh(card: Card): Promise<Cache> {
  const cache = cacheOf(card.id);
  cache.refreshing ??= load(cache, card).finally(() => {
    cache.refreshing = null;
  });
  await cache.refreshing;
  return cache;
}

/**
 * The delta of a cache after a cursor, a reset when the cursor cannot be served, or null when nothing changed.
 *
 * @remarks A cursor behind an event the window evicted gets a reset, because its delta would have a hole.
 */
function frameFor(
  cache: Cache,
  cursor: TranscriptCursor,
): Exclude<TranscriptFrame, { kind: "end" }> | null {
  if (cursor.generation !== cache.generation || cursor.since < cache.evictedRev)
    return { kind: "reset", generation: cache.generation, rev: cache.rev };
  if (cache.rev <= cursor.since) return null;
  return {
    kind: "delta",
    delta: {
      generation: cache.generation,
      rev: cache.rev,
      events: cache.events.filter(
        (e) => (cache.revs.get(e.id) ?? 0) > cursor.since,
      ),
      format: cache.mapper.format(),
    },
  };
}

/**
 * The last `limit` chat events of the card's active session before the seq `before`.
 *
 * @remarks
 * `found` is false, with no events, when the card has no active session or no transcript. A page
 * older than the cached window is re-read from the file.
 */
export async function transcriptPage(
  card: Card,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  const cache = await refresh(card);
  const { generation, rev, sessionId, floor } = cache;
  const next = cache.mapper.state().seq;
  const end = Math.min(opts.before ?? next, next);
  const start = Math.max(0, end - opts.limit);
  const format = cache.mapper.format();
  const found = cache.path !== null;
  const events =
    start >= floor
      ? cache.events.filter((e) => e.seq >= start && e.seq < end)
      : await readOlder(cache, start, end);
  return {
    found,
    sessionId,
    generation,
    rev,
    events,
    hasOlder: start > 0,
    format,
  };
}

/**
 * The events that changed after `since`, or "reset" when the generation no longer matches.
 *
 * @public The session transcript specs are the callers.
 */
export async function transcriptDelta(
  card: Card,
  generation: string,
  since: number,
): Promise<TranscriptDelta | "reset"> {
  const cache = await refresh(card);
  const frame = frameFor(cache, { generation, since });
  if (frame?.kind === "reset") return "reset";
  return (
    frame?.delta ?? {
      generation,
      rev: cache.rev,
      events: [],
      format: cache.mapper.format(),
    }
  );
}

/**
 * Refresh a watched cache, tell its listeners, and schedule the next poll while the loop is current.
 *
 * @remarks When the card is gone or its session no longer runs, the listeners get a last delta and an end frame, and the poller stops.
 */
async function tick(cardId: string, cache: Cache, poll: object): Promise<void> {
  const card = boardRepository.getCard(cardId);
  if (card) {
    try {
      await refresh(card);
    } catch {}
  }
  if (cache.poll !== poll) return;
  const live = card !== undefined && hasLiveSession(card);
  for (const listener of cache.listeners) {
    try {
      if (card) listener();
      if (!live) listener(true);
    } catch {}
  }
  if (!live) {
    cache.poll = null;
    cache.listeners.clear();
    if (!card) caches.delete(cardId);
    return;
  }
  cache.timer = setTimeout(
    () => void tick(cardId, cache, poll),
    transcriptTiming.pollMs,
  );
}

/**
 * Follow a card's transcript from a cursor, calling `send` with each delta or reset frame.
 *
 * @remarks
 * One poller runs per card while it has subscribers, and it stops with the last unsubscribe. After
 * a reset the cursor moves to the new generation at its current rev, so the stream keeps going and
 * the client refetches the page.
 */
export function subscribeTranscript(
  cardId: string,
  cursor: TranscriptCursor,
  send: (frame: TranscriptFrame) => void,
): () => void {
  const cache = cacheOf(cardId);
  const at = { ...cursor };
  const listener = (end?: boolean): void => {
    if (end) {
      send({ kind: "end" });
      return;
    }
    const frame = frameFor(cache, at);
    if (frame === null) return;
    at.generation =
      frame.kind === "delta" ? frame.delta.generation : frame.generation;
    at.since = frame.kind === "delta" ? frame.delta.rev : frame.rev;
    send(frame);
  };
  cache.listeners.add(listener);
  if (cache.poll === null) {
    const poll = {};
    cache.poll = poll;
    void tick(cardId, cache, poll);
  } else {
    const card = boardRepository.getCard(cardId);
    if (card)
      refresh(card).then(
        () => cache.listeners.has(listener) && listener(),
        () => {},
      );
  }
  return () => {
    cache.listeners.delete(listener);
    if (cache.listeners.size > 0) return;
    cache.poll = null;
    clearTimeout(cache.timer);
    cache.timer = undefined;
  };
}

/**
 * The number of cards with a running transcript poller.
 *
 * @public The session transcript and route specs are the callers.
 */
export function transcriptPollerCount(): number {
  return [...caches.values()].filter((c) => c.poll !== null).length;
}
