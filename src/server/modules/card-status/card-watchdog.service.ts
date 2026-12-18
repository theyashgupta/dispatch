import { readProcessTable, treeOf } from "../../shared/exec/index.js";
import {
  capturePane,
  paneAtPrompt,
  panePidsBySession,
  sessionEnvHas,
  SHELL_SESSION_ENV,
} from "../../shared/tmux/index.js";
import type { Card, Column, Session } from "../../../shared/types.js";
import { liveSessions, lostCards, supervisorOn } from "./data/index.js";
import {
  dispatchWorksOf,
  factsSeq,
  hookViewOf,
  sessionObserved,
  type SessionRef,
} from "./card-status.service.js";
import { readSessionList, type ListedSession } from "./session-list.service.js";
import { verdictOf, type Verdict } from "./utils/index.js";

const TICK_MS = 20_000;
const HOLD_MS = 5 * 60_000;
const WATCHED: readonly Column[] = ["in_progress", "needs_input", "agent_done"];

export interface WatchdogDeps {
  configDirOf: (cardId: string, sessionId: string) => string;
  readList?: (configDir: string) => Promise<ListedSession[] | null>;
  panePids?: () => Promise<Map<string, number[]> | null>;
  processTable?: () => Promise<Map<number, number[]> | null>;
  capture?: (target: string, opts?: { join?: boolean }) => Promise<string>;
  atPrompt?: (tmuxSession: string) => Promise<boolean>;
  clock?: () => number;
}

interface Streak {
  state: Verdict["state"];
  seq: number;
  count: number;
}

export interface WatchdogMemory {
  streaks: Map<string, Streak>;
  holds: Map<string, number>;
  last: number;
}

interface Watched {
  ref: SessionRef;
  session: (Session & { tmuxSession: string }) | null;
}

interface Reads {
  lists: Map<string, ListedSession[] | null>;
  pids: Map<string, number[]> | null;
  table: Map<number, number[]> | null;
}

const DEFAULT_DEPS = {
  readList: readSessionList,
  panePids: panePidsBySession,
  processTable: readProcessTable,
  capture: capturePane,
  atPrompt: async (tmuxSession: string): Promise<boolean> =>
    (await sessionEnvHas(`=${tmuxSession}`, SHELL_SESSION_ENV)) &&
    (await paneAtPrompt(`=${tmuxSession}:`)),
};

type WiredDeps = WatchdogDeps & typeof DEFAULT_DEPS;

/** Start an empty watchdog memory whose last tick was at `now`. */
export function initialWatchdogMemory(now: number): WatchdogMemory {
  return { streaks: new Map(), holds: new Map(), last: now };
}

/**
 * List the sessions a tick looks at.
 *
 * @remarks A lost card on a board with the supervisor on is left out, because the supervisor resumes
 * it and a notice from here would come first. Only the active session of a card counts, because the
 * column follows that session and a sibling must not move it.
 */
function watchedSessions(): Watched[] {
  const live = liveSessions()
    .filter(
      ({ card, session }) =>
        session.state !== "released" &&
        session.runtime !== "stream" &&
        WATCHED.includes(card.column) &&
        (card.activeSessionId != null
          ? session.id === card.activeSessionId
          : (card.sessions?.length ?? 1) <= 1),
    )
    .map(({ card, session }) => ({
      ref: { cardId: card.id, sessionId: session.id },
      session,
    }));
  const lost = lostCards()
    .filter((card: Card) => {
      const active = card.sessions?.find((s) => s.id === card.activeSessionId);
      return (
        !supervisorOn(card) &&
        card.activeSessionId != null &&
        active?.state !== "released" &&
        active?.runtime !== "stream"
      );
    })
    .map((card) => ({
      ref: { cardId: card.id, sessionId: card.activeSessionId as string },
      session: null,
    }));
  return [...live, ...lost];
}

/**
 * Pick the list entry whose pid is nearest to the pane in the process tree, or null for none.
 *
 * @remarks A tree can hold more than one listed pid, such as a Claude that a tool started, and the
 * process that the pane started is the one that owns the session.
 */
function nearestEntry(
  list: readonly ListedSession[],
  tree: readonly number[],
): ListedSession | null {
  let best: ListedSession | null = null;
  let bestAt = Infinity;
  for (const e of list) {
    const at = e.pid === undefined ? -1 : tree.indexOf(e.pid);
    if (
      at >= 0 &&
      (at < bestAt ||
        (at === bestAt && best?.status === "idle" && e.status !== "idle"))
    ) {
      best = e;
      bestAt = at;
    }
  }
  return best;
}

/**
 * Read one session of the tick and return its verdict, or null when the tick proves nothing.
 *
 * @remarks The pane is read only when the list has no entry for the session, and the shell prompt
 * only then too, so a healthy tick costs no tmux call for a session. A null list, pane pid or
 * process read is unknown, never a dead session.
 */
async function verdictFor(
  item: Watched,
  reads: Reads,
  deps: WiredDeps,
  hook: ReturnType<typeof hookViewOf>,
): Promise<Verdict | null> {
  const { session, ref } = item;
  if (session === null)
    return verdictOf({
      lost: true,
      paneGone: false,
      listed: false,
      entry: null,
      pane: null,
      shellAtPrompt: false,
      hook,
    });
  const { tmuxSession } = session;
  const list = reads.lists.get(deps.configDirOf(ref.cardId, ref.sessionId));
  const usable = list != null && reads.pids !== null && reads.table !== null;
  const tree =
    reads.table === null
      ? []
      : treeOf(reads.table, reads.pids?.get(tmuxSession) ?? []);
  const entry = usable ? nearestEntry(list, tree) : null;
  const pane =
    entry === null
      ? await deps.capture(`=${tmuxSession}:`, { join: true }).catch(() => null)
      : null;
  const shellAtPrompt =
    usable && entry === null
      ? await deps.atPrompt(tmuxSession).catch(() => false)
      : false;
  return verdictOf({
    lost: false,
    paneGone: reads.pids !== null && !reads.pids.has(tmuxSession),
    listed: usable,
    entry:
      entry === null
        ? null
        : { status: entry.status, waitingFor: entry.waitingFor },
    pane,
    shellAtPrompt,
    hook,
  });
}

async function readAll(live: Watched[], deps: WiredDeps): Promise<Reads> {
  if (live.length === 0) return { lists: new Map(), pids: null, table: null };
  const dirs = new Set<string>();
  for (const i of live)
    try {
      dirs.add(deps.configDirOf(i.ref.cardId, i.ref.sessionId));
    } catch {
      continue;
    }
  const [pids, table, pairs] = await Promise.all([
    deps.panePids().catch(() => null),
    deps.processTable().catch(() => null),
    Promise.all(
      [...dirs].map(
        async (dir) =>
          [dir, await deps.readList(dir).catch(() => null)] as const,
      ),
    ),
  ]);
  return { lists: new Map(pairs), pids, table };
}

/**
 * Run one tick: read the proofs, update the streaks and report a verdict that held for two ticks.
 *
 * @remarks Each session fails alone. A tick that starts more than one period after the previous tick
 * ended means the Mac slept, so a slow tick is not read as a sleep. The facts counter is read before
 * the reads, so a hook event that arrives during them makes the verdict stale.
 */
export async function runWatchdogTick(
  memory: WatchdogMemory,
  deps: WatchdogDeps,
  now: number,
): Promise<void> {
  try {
    await tickOnce(memory, { ...DEFAULT_DEPS, ...deps }, now);
  } finally {
    memory.last = (deps.clock ?? Date.now)();
  }
}

async function tickOnce(
  memory: WatchdogMemory,
  wired: WiredDeps,
  now: number,
): Promise<void> {
  const late = now - memory.last - TICK_MS;
  if (late > TICK_MS) {
    memory.streaks.clear();
    console.log("[card-status] watchdog woke after sleep, streaks cleared");
  }

  const items = watchedSessions();
  const keyOf = (item: Watched): string =>
    `${item.ref.cardId}:${item.ref.sessionId}`;
  const inScope = new Set(items.map(keyOf));
  for (const map of [memory.streaks, memory.holds])
    for (const key of map.keys()) if (!inScope.has(key)) map.delete(key);
  if (items.length === 0) return;

  const before = items.map((item) => ({
    seq: factsSeq(item.ref),
    hook: hookViewOf(item.ref),
  }));
  const reads = await readAll(
    items.filter((item) => item.session !== null),
    wired,
  );

  for (const [i, item] of items.entries()) {
    const key = keyOf(item);
    const { seq, hook } = before[i];
    try {
      if (!dispatchWorksOf(item.ref)) memory.holds.delete(key);
      const verdict = await verdictFor(item, reads, wired, hook);
      if (verdict === null) {
        memory.streaks.delete(key);
        continue;
      }
      const prev = memory.streaks.get(key);
      const count =
        prev?.state === verdict.state && prev.seq === seq ? prev.count + 1 : 1;
      if (count < 2) {
        memory.streaks.set(key, { state: verdict.state, seq, count });
        continue;
      }
      memory.streaks.delete(key);
      let mayHold = true;
      if (verdict.state === "idle" && dispatchWorksOf(item.ref)) {
        const first = memory.holds.get(key) ?? now;
        memory.holds.set(key, first);
        mayHold = now - first < HOLD_MS;
      } else memory.holds.delete(key);
      await sessionObserved(item.ref, verdict, seq, mayHold);
    } catch (err) {
      console.warn(
        `[card-status] watchdog failed for card ${item.ref.cardId.slice(0, 8)}: ${(err as Error).message}`,
      );
    }
  }
}

/**
 * Start the watchdog and return a function that stops it.
 *
 * @remarks One timer serves all boards. It is unref'd, and the next one starts after a tick ends,
 * so a slow tick never overlaps the next one.
 */
export function startCardWatchdog(deps: WatchdogDeps): () => void {
  const memory = initialWatchdogMemory(Date.now());
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const run = async (): Promise<void> => {
    try {
      await runWatchdogTick(memory, deps, Date.now());
    } catch (err) {
      console.warn(
        `[card-status] watchdog tick failed: ${(err as Error).message}`,
      );
    } finally {
      if (!stopped) {
        timer = setTimeout(() => void run(), TICK_MS);
        timer.unref();
      }
    }
  };
  void run();
  return () => {
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
  };
}
