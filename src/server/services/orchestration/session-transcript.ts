import { matchAttachments } from "../../modules/chat-attachments/index.js";
import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import { isDeepStrictEqual } from "node:util";
import {
  contextUsed,
  emptySessionUsage,
  type SessionUsage,
} from "../../../shared/session-usage.js";
import {
  type MapperState,
  type TranscriptMapper,
  type TranscriptChunk,
  NO_SESSION_PROVIDER_ID,
  getProvider,
  getHistory,
} from "../../modules/providers/index.js";
import { randomUUID } from "node:crypto";
import fsp from "node:fs/promises";
import nodePath from "node:path";
import type { Card, Session } from "../../../shared/types.js";
import { CLAUDE_SESSION_ID } from "../../../shared/claude-session-id.js";
import { hasLiveSession } from "../../../shared/stream-session.js";
import type {
  ChatEvent,
  TranscriptDelta,
  TranscriptPage,
} from "../../../shared/transcript-events.js";
import { clearedFrom } from "../../modules/providers/index.js";
import { boardRepository } from "../../store/board-repository.js";
import { ConflictError } from "../../shared/errors/index.js";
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
  agentSteps: 500,
};

const CACHE_MAX = 8;
const AGENTS_MAX = 64;
const CLEARED_MAX = 5;
const HEAD_BYTES = 64 * 1024;

export type TranscriptCursor = { generation: string; since: number };

export type TranscriptFrame =
  | { kind: "delta"; delta: TranscriptDelta }
  | { kind: "reset"; generation: string; rev: number }
  | { kind: "end" };

interface Mark {
  file: string;
  offset: number;
  state: MapperState;
}

interface EarlierFile {
  path: string;
  ino: number;
  end: number;
}

type TaskEvent = Extract<ChatEvent, { type: "tool" }> & {
  detail: { kind: "task" };
};

interface AgentReader {
  toolUseId: string;
  path: string;
  offset: number;
  ino: number | null;
  mapper: TranscriptMapper;
  drained: boolean;
  steps: number;
  dropped: WeakSet<ChatEvent>;
  lastAt?: string;
}

interface TimelineSegment {
  afterEventId?: string;
  afterEventOffset?: number;
  deliveryFailed?: boolean;
  blockId?: string;
  provider: string;
  nativeId: string;
  start: number;
  fromModel?: string;
  toModel?: string;
  path: string | null;
  root: string;
  userText: (text: string, seq: number) => string;
}
interface Range {
  segment: TimelineSegment;
  reader: Cache;
  offset: number;
  end: number;
  divider?: ChatEvent;
  failure?: ChatEvent;
}
interface Cache {
  boundaries?: Map<string, number | undefined>;
  userText?: TimelineSegment["userText"];
  ranges?: Range[];
  next?: number;
  provider: string;
  usage: SessionUsage;
  key: string;
  path: string | null;
  root: string | null;
  sessionId: string | null;
  cwd: string;
  offset: number;
  floor: number;
  evictedRev: number;
  marks: Mark[];
  earlier: EarlierFile[] | null;
  ino: number | null;
  mapper: TranscriptMapper;
  onUnknownType: (type: string) => void;
  agents: Map<string, AgentReader>;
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
const retracted = new Map<string, Set<string>>();

/** The retracted user line ids of a transcript key; the same set each time, so mappers see later additions. */
export function hiddenOf(key: string): Set<string> {
  let ids = retracted.get(key);
  if (!ids) {
    ids = new Set();
    retracted.set(key, ids);
  }
  return ids;
}

/** Hide one user line of a transcript from the chat view. See docs/adr/transcript-window.md. */
export function retractTranscriptLine(key: string, lineId: string): void {
  hiddenOf(key).add(lineId);
  const cache = caches.get(key);
  if (cache)
    Object.assign(
      cache,
      fresh(cache.provider, key, cache.path, cache.sessionId, cache.cwd),
    );
}

export function locateTranscript(
  key: string,
  sessionId?: string,
): Promise<TranscriptLocation & { provider: string }> | undefined {
  const owner = ownerOf(key, sessionId);
  return owner
    ?.locate()
    .then((location) => ({ ...location, provider: owner.provider }));
}

export interface TranscriptLocation {
  segments?: TimelineSegment[];
  contextMax?: number;
  path: string | null;
  sessionId: string | null;
  cwd: string;
  root?: string;
}

export interface TranscriptOwner {
  terminal?: boolean;
  provider: string;
  live: boolean;
  locate(): Promise<TranscriptLocation>;
}

const owners = new Map<string, (key: string) => TranscriptOwner | undefined>();

/**
 * Register how a transcript key that starts with `<prefix>:` finds its file and whether it is live.
 *
 * @remarks A card id is a UUID with no colon, so a card key always reads the board. An owner that
 * sets `root` gets each file it opens checked to be under that folder.
 */
export function setTranscriptOwner(
  prefix: string,
  resolve: (key: string) => TranscriptOwner | undefined,
): void {
  owners.set(prefix, resolve);
}

/**
 * The session with its stored hook path moved to the file of its Claude session id, when that file exists.
 *
 * @remarks A `/clear` in a stream session gives a new id in the `init` frame before any hook stores
 * the new path, and the old file stays, so the stored path alone would keep the old conversation.
 */
async function followClear(session: Session): Promise<Session> {
  const { transcriptPath } = session;
  const claudeSessionId = agentSessionId(session);
  if (
    transcriptPath === undefined ||
    claudeSessionId === undefined ||
    !CLAUDE_SESSION_ID.test(claudeSessionId)
  )
    return session;
  const named = nodePath.join(
    nodePath.dirname(transcriptPath),
    `${claudeSessionId}.jsonl`,
  );
  const exists = await fsp.stat(named).then(
    (s) => s.isFile(),
    () => false,
  );
  return exists ? { ...session, transcriptPath: named } : session;
}

/** Sends and transcript reads must agree on the file while the hook path lags a clear. */
export async function currentTranscriptPath(
  card: Card,
  session: Session,
): Promise<string | null> {
  if (session.runtime !== "stream") getProvider(sessionProvider(session));
  if (sessionProvider(session) === "codex")
    return sessionTranscriptPath(card, session);
  return sessionTranscriptPath(card, await followClear(session));
}

function cardOwner(
  card: Card,
  sessionId = card.activeSessionId,
): TranscriptOwner {
  const session = card.sessions?.find((s) => s.id === sessionId);
  return {
    provider: session ? sessionProvider(session) : NO_SESSION_PROVIDER_ID,
    terminal: session?.runtime !== "stream",
    live: hasLiveSession(card),
    async locate() {
      return {
        path: session ? await currentTranscriptPath(card, session) : null,
        sessionId: session?.id ?? null,
        contextMax: session?.contextMax,
        cwd: session ? rootOf(card, session) : "",
      };
    },
  };
}

/**
 * The owner of a transcript key, or undefined when its card or review is gone.
 *
 * @remarks The key comes from a request, so the registered prefixes are matched one by one and
 * never used to index the owner map with a name from the key.
 */
function ownerOf(key: string, sessionId?: string): TranscriptOwner | undefined {
  for (const [prefix, resolve] of owners) {
    if (key.startsWith(`${prefix}:`)) return resolve(key);
  }
  if (key.includes(":")) return undefined;
  const card = boardRepository.getCard(key);
  return card && cardOwner(card, sessionId);
}

/** Refuse a file of a rooted owner whose real path is outside the root. */
async function assertInside(cache: Cache, file: string): Promise<void> {
  if (
    cache.root !== null &&
    !(await getHistory(cache.provider).isInsideRoot(file, cache.root))
  ) {
    throw new ConflictError("transcript-outside-root", {
      message: "The transcript file is outside the session's folder.",
    });
  }
}

function attachmentMatcher(key: string, sessionId: string | null) {
  const session = key.includes(":") ? key : sessionId;
  return (text: string, digests: readonly string[]) =>
    session ? matchAttachments(session, text, digests) : undefined;
}

function fresh(
  providerId: string,
  key: string,
  path: string | null,
  sessionId: string | null,
  cwd: string,
  userText?: TimelineSegment["userText"],
) {
  const loggedTypes = new Set<string>();
  function onUnknownType(type: string): void {
    if (loggedTypes.has(type)) return;
    loggedTypes.add(type);
    console.warn(`[transcript] ${JSON.stringify(type)}`);
  }
  return {
    provider: providerId,
    key,
    path,
    sessionId,
    cwd,
    ranges: undefined as Range[] | undefined,
    next: undefined as number | undefined,
    userText,
    usage: emptySessionUsage(),
    offset: 0,
    floor: 0,
    evictedRev: 0,
    marks: [] as Mark[],
    earlier: null as EarlierFile[] | null,
    ino: null as number | null,
    onUnknownType,
    mapper: getHistory(providerId).mapper({
      cwd,
      clearedFrom,
      hidden: hiddenOf(key),
      userText,
      matchAttachments: attachmentMatcher(key, sessionId),
      onUnknownType,
    }),
    agents: new Map<string, AgentReader>(),
    events: [] as ChatEvent[],
    revs: new Map<string, number>(),
    rev: 0,
    generation: randomUUID(),
  };
}

/** The cache of a card. See docs/adr/transcript-window.md. */
function cacheOf(cardId: string, owner: TranscriptOwner | undefined): Cache {
  let cache = caches.get(cardId);
  if (cache) caches.delete(cardId);
  else {
    cache = {
      ...fresh(
        owner?.provider ?? NO_SESSION_PROVIDER_ID,
        cardId,
        null,
        null,
        "",
      ),
      root: null,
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

async function load(
  cache: Cache,
  owner: TranscriptOwner | undefined,
): Promise<void> {
  const {
    path,
    sessionId,
    cwd,
    root,
    contextMax,
    segments,
  }: TranscriptLocation = owner
    ? await owner.locate()
    : { path: null, sessionId: null, cwd: "", root: undefined };
  const provider = owner?.provider ?? NO_SESSION_PROVIDER_ID;
  if (
    path !== cache.path ||
    sessionId !== cache.sessionId ||
    provider !== cache.provider
  )
    Object.assign(cache, fresh(provider, cache.key, path, sessionId, cwd));
  cache.root = root ?? null;
  if (segments?.length) {
    await loadJoined(cache, segments, contextMax);
  } else if (path !== null) {
    await assertInside(cache, path);
    await loadMain(cache, path, sessionId, cwd);
  }
  if (contextMax !== undefined && cache.usage.contextMax !== contextMax) {
    cache.usage = { ...cache.usage, contextMax };
    cache.rev++;
  }
  if (path === null || segments?.length) return;
  await loadAgents(cache, path);
  trim(cache);
}

async function joinedEvents(ranges: Range[], start: number, end: number) {
  const events: ChatEvent[] = [];
  for (const {
    reader,
    segment,
    divider,
    failure,
    offset,
    end: limit,
  } of ranges) {
    if (divider && divider.seq >= start && divider.seq < end)
      events.push(divider);
    if (failure && failure.seq >= start && failure.seq < end)
      events.push(failure);
    const lower = Math.max(start - offset, segment.start);
    const upper = Math.min(end - offset, limit);
    if (lower >= upper) continue;
    const older =
      lower < reader.floor
        ? await readOlder(reader, lower, Math.min(reader.floor, upper))
        : [];
    for (const event of [...older, ...reader.events]) {
      if (event.seq < lower || event.seq >= upper) continue;
      const prefix = segment.nativeId + ":";
      events.push({
        ...event,
        seq: event.seq + offset,
        id: prefix + event.id,
        ...(event.parent !== undefined && { parent: prefix + event.parent }),
      });
    }
  }
  return events;
}

/** Keep marks in native sequence space so a resumed file can occupy disjoint pages. */
async function loadJoined(
  cache: Cache,
  segments: TimelineSegment[],
  contextMax?: number,
) {
  const readers = new Map<string, Cache>();
  const ranges: Range[] = [];
  let next = 0;
  for (const [index, segment] of segments.entries()) {
    const { nativeId, provider, path, root, fromModel, toModel, userText } =
      segment;
    let reader = readers.get(nativeId);
    if (!reader) {
      const previous = cache.ranges?.find(
        (r) =>
          r.segment.nativeId === nativeId &&
          r.segment.blockId === segment.blockId,
      )?.reader;
      reader =
        previous && previous.path === path
          ? previous
          : {
              ...fresh(
                provider,
                cache.key,
                path,
                nativeId,
                cache.cwd,
                userText,
              ),
              root,
              refreshing: null,
              listeners: new Set(),
              poll: null,
              timer: undefined,
            };
      reader.boundaries ??= new Map<string, number | undefined>();
      for (const row of segments) {
        if (
          row.nativeId === nativeId &&
          row.afterEventId &&
          !reader.boundaries.has(row.afterEventId)
        )
          reader.boundaries.set(row.afterEventId, undefined);
      }
      readers.set(nativeId, reader);
      if (path) {
        await assertInside(reader, path);
        reader.earlier ??= [];
        await loadMain(reader, path, nativeId, cache.cwd);
        await loadAgents(reader, path);
        trim(reader);
      }
    }
    const divider: ChatEvent | undefined =
      fromModel && toModel
        ? {
            type: "provider_switch",
            fromModel,
            toModel,
            id: "switch:" + index,
            seq: next++,
          }
        : undefined;
    const failure: ChatEvent | undefined = segment.deliveryFailed
      ? {
          type: "error",
          id: "handoff-error:" + index,
          text: "The provider could not receive the chat history. Send a new message to try again.",
          seq: next++,
        }
      : undefined;
    const boundaries = reader.boundaries;
    const boundary = (row: TimelineSegment) => {
      const anchor = row.afterEventId
        ? boundaries?.get(row.afterEventId)
        : undefined;
      return anchor === undefined
        ? row.start
        : anchor + (row.afterEventOffset ?? 0);
    };
    const start = boundary(segment);
    const following = segments
      .slice(index + 1)
      .find((s) => s.nativeId === nativeId);
    const end = Math.min(
      following ? boundary(following) : Infinity,
      reader.mapper.state().seq,
    );
    ranges.push({
      reader,
      segment: { ...segment, start },
      divider,
      failure,
      offset: next - start,
      end,
    });
    next += Math.max(0, end - start);
  }
  const current = ranges[ranges.length - 1].reader;
  const floor = Math.max(0, next - transcriptLimits.windowEvents);
  const events = structuredClone(await joinedEvents(ranges, floor, next));
  const previous = new Map(cache.events.map((e) => [e.id, e]));
  const revs = new Map<string, number>();
  for (const event of events) {
    const old = previous.get(event.id);
    revs.set(
      event.id,
      old && isDeepStrictEqual(old, event)
        ? (cache.revs.get(event.id) ?? ++cache.rev)
        : ++cache.rev,
    );
    previous.delete(event.id);
  }
  for (const id of previous.keys())
    cache.evictedRev = Math.max(cache.evictedRev, cache.revs.get(id) ?? 0);
  const usage =
    contextMax === undefined ? current.usage : { ...current.usage, contextMax };
  if (!isDeepStrictEqual(cache.usage, usage)) cache.rev++;
  cache.usage = usage;
  cache.mapper = current.mapper;
  cache.ranges = ranges;
  cache.next = next;
  cache.floor = floor;
  cache.events = events;
  cache.revs = revs;
}

/** The files a chain of `/clear` runs left before `file`. See docs/adr/transcript-window.md. */
async function clearedChain(
  cache: Cache,
  file: string,
): Promise<string[] | null> {
  const chain: string[] = [];
  const seen = new Set([file]);
  for (let at = file; chain.length < CLEARED_MAX;) {
    const head = await getHistory(cache.provider).readFrom(
      at,
      0,
      HEAD_BYTES,
      HEAD_BYTES,
    );
    if (head === null || head.nextOffset === 0)
      return at === file ? null : chain;
    const id = head.lines.map(clearedFrom).find((x) => x !== null);
    if (id === undefined) break;
    const before = nodePath.join(nodePath.dirname(file), `${id}.jsonl`);
    if (seen.has(before)) break;
    seen.add(before);
    if (
      cache.root !== null &&
      !(await getHistory(cache.provider).isInsideRoot(before, cache.root))
    )
      break;
    chain.unshift(before);
    at = before;
  }
  return chain;
}

function pushLines(cache: Cache, file: string, chunk: TranscriptChunk): void {
  for (const [i, line] of chunk.lines.entries()) {
    const state = cache.mapper.state();
    const last = cache.marks.at(-1);
    if (!last || state.seq - last.state.seq >= transcriptLimits.markEvery)
      addMark(cache, { file, offset: chunk.starts[i], state });
    for (const event of cache.mapper.push(line)) {
      if (cache.boundaries?.has(event.id))
        cache.boundaries.set(event.id, event.seq + 1);
      if (event.seq < cache.floor) continue;
      if (!cache.revs.has(event.id)) cache.events.push(event);
      cache.revs.set(event.id, ++cache.rev);
    }
  }
  trim(cache);
}

/** Read a whole earlier file of the chain into the cache. See docs/adr/transcript-window.md. */
async function loadEarlier(cache: Cache, file: string): Promise<void> {
  let offset = 0;
  let ino: number | null = null;
  for (;;) {
    const chunk = await getHistory(cache.provider).readFrom(
      file,
      offset,
      transcriptTiming.chunkBytes,
    );
    if (chunk === null || (ino !== null && chunk.ino !== ino)) break;
    ino = chunk.ino;
    pushLines(cache, file, chunk);
    const advanced = chunk.nextOffset > offset;
    offset = chunk.nextOffset;
    if (!advanced || offset >= chunk.size) break;
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (ino !== null) cache.earlier?.push({ path: file, ino, end: offset });
}

/** Read the new complete lines of the main transcript into the cache. See docs/adr/transcript-window.md. */
async function loadMain(
  cache: Cache,
  path: string,
  sessionId: string | null,
  cwd: string,
): Promise<void> {
  if (cache.earlier === null) {
    const chain = await clearedChain(cache, path);
    if (chain === null) return;
    cache.earlier = [];
    for (const file of chain) {
      await assertInside(cache, file);
      await loadEarlier(cache, file);
    }
  }
  for (;;) {
    const chunk = await getHistory(cache.provider).readFrom(
      path,
      cache.offset,
      transcriptTiming.chunkBytes,
    );
    if (chunk === null) return;
    if (
      chunk.size < cache.offset ||
      (cache.ino !== null && chunk.ino !== cache.ino)
    ) {
      Object.assign(
        cache,
        fresh(cache.provider, cache.key, path, sessionId, cwd, cache.userText),
      );
      return loadMain(cache, path, sessionId, cwd);
    }
    cache.ino = chunk.ino;
    for (const line of chunk.lines) {
      const patch = getHistory(cache.provider).usage(line, cache.usage);
      if (patch) {
        const { at, ...fields } = patch;
        const previous = cache.usage;
        const next = {
          ...previous,
          ...fields,
          startedAt: previous.startedAt ?? at ?? null,
          contextUsed: fields.tokens
            ? contextUsed(fields.tokens)
            : previous.contextUsed,
        };
        if (!isDeepStrictEqual(previous, next)) {
          cache.usage = next;
          cache.rev++;
        }
      }
    }
    pushLines(cache, path, chunk);
    const advanced = chunk.nextOffset > cache.offset;
    cache.offset = chunk.nextOffset;
    if (!advanced || cache.offset >= chunk.size) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Read the steps of each subagent whose Task or Agent call is in the window. See docs/adr/transcript-window.md. */
async function loadAgents(cache: Cache, path: string): Promise<void> {
  const parents = new Map<string, TaskEvent>();
  for (const event of cache.events) {
    if (
      event.type === "tool" &&
      event.detail.kind === "task" &&
      event.parent === undefined
    )
      parents.set(event.id, event as TaskEvent);
  }
  for (const [id, reader] of cache.agents)
    if (!parents.has(reader.toolUseId)) cache.agents.delete(id);
  if (parents.size === 0) return;
  const files = [...(cache.earlier ?? []).map((f) => f.path), path];
  const agents = await Promise.all(
    files.map((file) =>
      getHistory(cache.provider).subagents(file, cache.root ?? undefined),
    ),
  );
  for (const agent of agents.flat()) {
    const parent = parents.get(agent.toolUseId);
    if (!parent) continue;
    let reader = cache.agents.get(agent.agentId);
    if (!reader) {
      if (cache.agents.size >= AGENTS_MAX) continue;
      reader = {
        toolUseId: agent.toolUseId,
        path: agent.path,
        ...freshReader(cache),
        drained: false,
      };
      cache.agents.set(agent.agentId, reader);
    }
    if (!reader.drained) {
      const atEnd = await readAgent(cache, agent.agentId, reader, parent);
      reader.drained = agent.finished && atEnd;
    }
    settle(cache, parent, agent.agentId, reader, agent.finished);
  }
}

function freshReader(cache: Cache) {
  return {
    offset: 0,
    ino: null as number | null,
    mapper: getHistory(cache.provider).mapper({
      cwd: cache.cwd,
      sidechain: true,
      onUnknownType: cache.onUnknownType,
    }),
    steps: 0,
    dropped: new WeakSet<ChatEvent>(),
    lastAt: undefined as string | undefined,
  };
}

/** Read one chunk of new lines of a subagent file into the cache as steps of its parent call. See docs/adr/transcript-window.md. */
async function readAgent(
  cache: Cache,
  agentId: string,
  reader: AgentReader,
  parent: TaskEvent,
): Promise<boolean> {
  if (
    cache.root !== null &&
    !(await getHistory(cache.provider).isInsideRoot(reader.path, cache.root))
  )
    return true;
  let chunk = await getHistory(cache.provider).readFrom(
    reader.path,
    reader.offset,
    transcriptTiming.chunkBytes,
  );
  if (chunk === null) return false;
  if (
    chunk.size < reader.offset ||
    (reader.ino !== null && chunk.ino !== reader.ino)
  ) {
    cache.events = cache.events.filter((e) => {
      if (e.parent !== parent.id) return true;
      cache.revs.delete(e.id);
      return false;
    });
    cache.evictedRev = ++cache.rev;
    Object.assign(reader, freshReader(cache));
    chunk = await getHistory(cache.provider).readFrom(
      reader.path,
      0,
      transcriptTiming.chunkBytes,
    );
    if (chunk === null) return false;
  }
  reader.ino = chunk.ino;
  for (const line of chunk.lines) {
    for (const event of reader.mapper.push(line))
      addStep(cache, agentId, reader, parent, event);
  }
  const advanced = chunk.nextOffset > reader.offset;
  reader.offset = chunk.nextOffset;
  return !advanced || reader.offset >= chunk.size;
}

/** Put a subagent event in the cache right after its parent's other steps. See docs/adr/transcript-window.md. */
function addStep(
  cache: Cache,
  agentId: string,
  reader: AgentReader,
  parent: TaskEvent,
  event: ChatEvent,
): void {
  if (reader.dropped.has(event)) return;
  if (event.parent === undefined) {
    event.id = `${agentId}:${event.id}`;
    event.parent = parent.id;
  }
  event.seq = parent.seq;
  const at = event.type === "tool" ? (event.result?.at ?? event.at) : event.at;
  if (at !== undefined) reader.lastAt = at;
  if (!cache.revs.has(event.id)) {
    let i = cache.events.length;
    while (i > 0 && cache.events[i - 1].seq > event.seq) i--;
    cache.events.splice(i, 0, event);
    if (++reader.steps > transcriptLimits.agentSteps) {
      const oldest = cache.events.findIndex((e) => e.parent === parent.id);
      const [gone] = cache.events.splice(oldest, 1);
      cache.revs.delete(gone.id);
      reader.dropped.add(gone);
      reader.steps--;
    }
  }
  cache.revs.set(event.id, ++cache.rev);
}

/**
 * Set the run state of a subagent on its parent call, and bump the parent's rev when it changed.
 *
 * @remarks An error result fails the run. A finished meta file or a result that is not a background
 * launch ends it. `endedAt` is the time of its last step, else of the result.
 */
function settle(
  cache: Cache,
  parent: TaskEvent,
  agentId: string,
  reader: AgentReader,
  finished: boolean,
): void {
  const current = parent.detail.agent;
  const { result } = parent;
  const state = result?.isError
    ? "failed"
    : finished || (result !== undefined && current?.state !== "running")
      ? "done"
      : "running";
  const endedAt =
    state === "running"
      ? undefined
      : (reader.lastAt ?? current?.endedAt ?? result?.at);
  if (
    current?.id === agentId &&
    current.state === state &&
    current.endedAt === endedAt
  )
    return;
  parent.detail.agent = {
    id: agentId,
    state,
    ...(endedAt === undefined ? {} : { endedAt }),
  };
  cache.revs.set(parent.id, ++cache.rev);
}

/** Record a re-read point. See docs/adr/transcript-window.md. */
function addMark(cache: Cache, mark: Mark): void {
  cache.marks.push(mark);
  if (cache.marks.length > transcriptLimits.marksMax)
    cache.marks = cache.marks.filter((_, i) => i % 2 === 0);
}

/** Drop the oldest events of a cache beyond the window cap. See docs/adr/transcript-window.md. */
function trim(cache: Cache): void {
  let over = cache.events.length - transcriptLimits.windowEvents;
  if (over <= 0) return;
  let newest = cache.events.length - 1;
  while (newest >= 0 && cache.events[newest].parent !== undefined) newest--;
  while (over < newest && cache.events[over].parent !== undefined) over++;
  over = Math.min(over, newest);
  if (over <= 0) return;
  const evicted = cache.events.splice(0, over);
  for (const event of evicted) {
    cache.evictedRev = Math.max(
      cache.evictedRev,
      cache.revs.get(event.id) ?? 0,
    );
    cache.revs.delete(event.id);
  }
  cache.floor = cache.events[0]?.seq ?? evicted[evicted.length - 1].seq + 1;
}

/** Re-read the events with a seq in `[start, end)`. See docs/adr/transcript-window.md. */
async function readOlder(
  cache: Cache,
  start: number,
  end: number,
): Promise<ChatEvent[]> {
  if (cache.ranges) return joinedEvents(cache.ranges, start, end);
  if (cache.path === null) return [];
  const files = [
    ...(cache.earlier ?? []),
    { path: cache.path, ino: cache.ino, end: cache.offset },
  ];
  const mark = [...cache.marks].reverse().find((m) => m.state.seq <= start);
  let index = files.findIndex((f) => f.path === mark?.file);
  if (mark === undefined || index < 0) return [];
  const mapper = getHistory(cache.provider).mapper({
    cwd: cache.cwd,
    from: mark.state,
    hidden: hiddenOf(cache.key),
    userText: cache.userText,
    matchAttachments: attachmentMatcher(cache.key, cache.sessionId),
    clearedFrom,
  });
  const stop = end + transcriptLimits.resultSlack;
  const found = new Map<string, ChatEvent>();
  for (
    let offset = mark.offset;
    index < files.length && mapper.state().seq < stop;
    index++, offset = 0
  ) {
    const { path, ino, end: limit } = files[index];
    await assertInside(cache, path);
    while (offset < limit && mapper.state().seq < stop) {
      const chunk = await getHistory(cache.provider).readFrom(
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
  }
  return [...found.values()].sort((a, b) => a.seq - b.seq);
}

async function refresh(
  key: string,
  owner: TranscriptOwner | undefined,
): Promise<Cache> {
  const cache = cacheOf(key, owner);
  cache.refreshing ??= load(cache, owner).finally(() => {
    cache.refreshing = null;
  });
  await cache.refreshing;
  return cache;
}

/** The delta of a cache after a cursor. See docs/adr/transcript-window.md. */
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
      usage: cache.usage,
      generation: cache.generation,
      rev: cache.rev,
      events: cache.events.filter(
        (e) => (cache.revs.get(e.id) ?? 0) > cursor.since,
      ),
      format: cache.mapper.format(),
    },
  };
}

/** The last `limit` chat events of the card's active session before the seq `before`. See docs/adr/transcript-window.md. */
export function transcriptPage(
  card: Card,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  return pageOf(card.id, cardOwner(card), opts);
}

/**
 * The last `limit` chat events of the owner that a registered prefix resolves from `key`.
 *
 * @remarks The key comes from a request, so this entry never takes a card. CodeQL then sees no
 * path from the key to a card's working directory.
 */
export function ownedTranscriptPage(
  key: string,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  return pageOf(key, ownerOf(key), opts);
}

async function pageOf(
  key: string,
  owner: TranscriptOwner | undefined,
  opts: { before?: number; limit: number },
): Promise<TranscriptPage> {
  const cache = await refresh(key, owner);
  const { generation, rev, sessionId, floor } = cache;
  const next = cache.next ?? cache.mapper.state().seq;
  const end = Math.min(opts.before ?? next, next);
  const start = Math.max(0, end - opts.limit);
  const format = cache.mapper.format();
  const found = cache.path !== null || !!cache.ranges?.length;
  const older =
    start < floor ? await readOlder(cache, start, Math.min(end, floor)) : [];
  const events = [
    ...older,
    ...cache.events.filter(
      (e) => e.seq >= Math.max(start, floor) && e.seq < end,
    ),
  ];
  return {
    found,
    usage: cache.usage,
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
  const cache = await refresh(card.id, cardOwner(card));
  const frame = frameFor(cache, { generation, since });
  if (frame?.kind === "reset") return "reset";
  return (
    frame?.delta ?? {
      usage: cache.usage,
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
  const owner = ownerOf(cardId);
  if (owner) {
    try {
      await refresh(cardId, owner);
    } catch {}
  }
  if (cache.poll !== poll) return;
  const live = owner?.live === true;
  for (const listener of cache.listeners) {
    try {
      if (owner) listener();
      if (!live) listener(true);
    } catch {}
  }
  if (!live) {
    cache.poll = null;
    cache.listeners.clear();
    if (!owner) caches.delete(cardId);
    return;
  }
  cache.timer = setTimeout(
    () => void tick(cardId, cache, poll),
    transcriptTiming.pollMs,
  );
}

export function assertTranscriptProvider(key: string): void {
  const owner = ownerOf(key);
  if (!owner) return;
  if (owner.terminal || key.startsWith("review:")) getProvider(owner.provider);
  else getHistory(owner.provider);
}

/** Follow a card's transcript from a cursor. See docs/adr/transcript-window.md. */
export function subscribeTranscript(
  cardId: string,
  cursor: TranscriptCursor,
  send: (frame: TranscriptFrame) => void,
): () => void {
  const cache = cacheOf(cardId, ownerOf(cardId));
  const at = { ...cursor };
  let initial = true;
  const listener = (end?: boolean): void => {
    if (end) {
      send({ kind: "end" });
      return;
    }
    const frame = frameFor(cache, at);
    if (initial && frame?.kind === "delta") frame.delta.replay = true;
    initial = false;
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
    const owner = ownerOf(cardId);
    if (owner)
      refresh(cardId, owner).then(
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
