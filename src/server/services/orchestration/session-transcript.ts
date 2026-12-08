import { randomUUID } from "node:crypto";
import type { Card } from "../../../shared/types.js";
import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "../../../shared/transcript-events.js";
import { readTranscriptFrom } from "../../adapters/transcript.js";
import { boardRepository } from "../../store/board-repository.js";
import {
  createTranscriptMapper,
  type TranscriptMapper,
} from "../domain/transcript-events.js";
import { rootOf } from "./supervisor-record.js";
import { sessionTranscriptPath } from "./supervisor-transcript.js";

export const transcriptTiming = {
  pollMs: 1_000,
  chunkBytes: 4 * 1024 * 1024,
};

const CACHE_MAX = 8;

export type TranscriptCursor = { generation: string; since: number };

export type TranscriptFrame =
  | { kind: "delta"; delta: TranscriptDelta }
  | { kind: "reset"; generation: string; rev: number };

interface Cache {
  path: string | null;
  sessionId: string | null;
  offset: number;
  ino: number | null;
  mapper: TranscriptMapper;
  events: ChatEvent[];
  revs: Map<string, number>;
  rev: number;
  generation: string;
  refreshing: Promise<void> | null;
  listeners: Set<() => void>;
  poll: object | null;
  timer: NodeJS.Timeout | undefined;
}

const caches = new Map<string, Cache>();

/** The empty file state of a cache pointed at a file and session, with a new generation. */
function fresh(path: string | null, sessionId: string | null, cwd: string) {
  return {
    path,
    sessionId,
    offset: 0,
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
    for (const line of chunk.lines) {
      for (const event of cache.mapper.push(line)) {
        if (!cache.revs.has(event.id)) cache.events.push(event);
        cache.revs.set(event.id, ++cache.rev);
      }
    }
    const advanced = chunk.nextOffset > cache.offset;
    cache.offset = chunk.nextOffset;
    if (!advanced || cache.offset >= chunk.size) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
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

/** The delta of a cache after a cursor, a reset when the generation differs, or null when nothing changed. */
function frameFor(
  cache: Cache,
  cursor: TranscriptCursor,
): TranscriptFrame | null {
  if (cursor.generation !== cache.generation)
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
 * @remarks `found` is false, with no events, when the card has no active session or no transcript.
 */
export async function transcriptPage(
  card: Card,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  const cache = await refresh(card);
  const before = opts.before;
  const found =
    before === undefined ? -1 : cache.events.findIndex((e) => e.seq >= before);
  const end = found === -1 ? cache.events.length : found;
  const start = Math.max(0, end - opts.limit);
  return {
    found: cache.path !== null,
    sessionId: cache.sessionId,
    generation: cache.generation,
    rev: cache.rev,
    events: cache.events.slice(start, end),
    hasOlder: start > 0,
    format: cache.mapper.format(),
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

/** Refresh a watched cache, tell its listeners, and schedule the next poll while the loop is current. */
async function tick(cardId: string, cache: Cache, poll: object): Promise<void> {
  const card = boardRepository.getCard(cardId);
  if (card) {
    try {
      await refresh(card);
    } catch {}
    if (cache.poll !== poll) return;
    for (const listener of cache.listeners) {
      try {
        listener();
      } catch {}
    }
  }
  if (cache.poll !== poll) return;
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
  const listener = (): void => {
    const frame = frameFor(cache, at);
    if (frame === null) return;
    at.generation =
      frame.kind === "reset" ? frame.generation : frame.delta.generation;
    at.since = frame.kind === "reset" ? frame.rev : frame.delta.rev;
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
