import type { ChatEvent, SubagentState } from "./transcript-events.js";

export interface SubagentSummary {
  total: number;
  running: number;
  label: string;
}

export type TaskEvent = Extract<ChatEvent, { type: "tool" }> & {
  detail: { kind: "task" };
};

/** True when an event is a top level Task or Agent call that runs a subagent. */
export function isSubagentCall(event: ChatEvent): event is TaskEvent {
  return (
    event.type === "tool" &&
    event.detail.kind === "task" &&
    event.parent === undefined
  );
}

/**
 * The state a subagent row shows.
 *
 * @remarks A run that still reads running once the session has no live process can never finish, so
 * it shows as failed.
 */
export function subagentState(event: TaskEvent, live: boolean): SubagentState {
  const state =
    event.detail.agent?.state ??
    (event.result === undefined
      ? "running"
      : event.result.isError
        ? "failed"
        : "done");
  return state === "running" && !live ? "failed" : state;
}

function newestCalls(events: readonly ChatEvent[], end = events.length) {
  const calls: TaskEvent[] = [];
  for (let i = end - 1; i >= 0; i--) {
    const event = events[i];
    if (event.parent !== undefined) continue;
    if (event.type === "user" || event.type === "turn") break;
    if (isSubagentCall(event)) calls.push(event);
  }
  return calls.reverse();
}

interface StripRow {
  event: TaskEvent;
  state: SubagentState;
  observedEnd?: number;
}

/** A turn marker can arrive with the last result, before its grace period expires. */
export function subagentStrip(
  events: readonly ChatEvent[],
  live: boolean,
  now: number,
  observedEnds: ReadonlyMap<string, number> = new Map(),
  wasLive = false,
) {
  const running: StripRow[] = [];
  const ended: StripRow[] = [];
  const last = events.at(-1);
  const closed = last?.type === "turn" && last.parent === undefined;
  for (const event of newestCalls(
    events,
    closed ? events.length - 1 : events.length,
  )) {
    const state = subagentState(event, live);
    if (state === "running") {
      if (!closed) running.push({ event, state });
      continue;
    }
    const inferred = subagentState(event, true) === "running";
    if (inferred && !wasLive && !observedEnds.has(event.id)) continue;
    const end = inferred
      ? null
      : epoch(event.detail.agent?.endedAt ?? event.result?.at);
    const observedEnd = observedEnds.get(event.id) ?? now;
    if (now - (end ?? observedEnd) >= 5000) continue;
    ended.push({
      event,
      state,
      observedEnd: end === null ? observedEnd : undefined,
    });
  }
  if (!running.length && !ended.length) return null;
  const rows = [...running, ...ended];
  const label = subagentGroupLabel(rows.map((row) => row.state));
  return { rows, running: running.length, label };
}

export interface SubagentStripClock {
  active: boolean;
  pausedAt: number | null;
  live: boolean;
  observed: ReadonlyMap<string, number>;
}

/**
 * Closed running rows need no ticks until an end arrives.
 *
 * @remarks On waking, the clock still holds the paused tick. Keep the live transition pending until a fresh tick can date the failure.
 */
export function subagentStripFrame(
  events: readonly ChatEvent[],
  live: boolean,
  now: number,
  open: boolean,
  previous?: SubagentStripClock,
) {
  const observed = previous?.observed ?? new Map<string, number>();
  const strip = subagentStrip(events, live, now, observed, previous?.live);
  const active = strip !== null && (open || strip.running < strip.rows.length);
  const waking = active && previous?.pausedAt === now;
  const pausedAt = active && !waking ? null : now;
  const currentLive = waking && previous ? previous.live : live;
  let next: Map<string, number> | undefined;
  for (const row of strip?.rows ?? []) {
    const id = row.event.id;
    if (row.state === "running" && observed.has(id)) {
      next ??= new Map(observed);
      next.delete(id);
    } else if (!waking && row.observedEnd !== undefined && !observed.has(id)) {
      next ??= new Map(observed);
      next.set(id, row.observedEnd);
    }
  }
  const clock =
    previous &&
    previous.active === active &&
    previous.pausedAt === pausedAt &&
    previous.live === currentLive &&
    !next
      ? previous
      : { active, pausedAt, live: currentLive, observed: next ?? observed };
  return { strip, clock };
}

/**
 * The live summary of the subagents of the newest turn, such as "3 subagents, 2 working", or null.
 *
 * @remarks Null once none of them runs, so the summary only shows while work is in flight.
 */
export function subagentSummary(
  events: readonly ChatEvent[],
  live: boolean,
): SubagentSummary | null {
  const calls = newestCalls(events);
  const running = calls.filter(
    (e) => subagentState(e, live) === "running",
  ).length;
  if (running === 0) return null;
  const total = calls.length;
  const label =
    total === 1
      ? "1 subagent working"
      : `${String(total)} subagents, ${String(running)} working`;
  return { total, running, label };
}

/** Milliseconds from an ISO time, or null when it is missing or unreadable. */
function epoch(iso: string | undefined): number | null {
  if (iso === undefined) return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * How long a subagent ran, or ran so far, in milliseconds, or null when its start or end is unknown.
 *
 * @remarks `agent.endedAt` comes before `result.at`, because a background agent's result lands when it launches.
 */
export function subagentElapsedMs(
  event: TaskEvent,
  state: SubagentState,
  now: number,
): number | null {
  const start = epoch(event.at);
  const end =
    state === "running"
      ? now
      : epoch(event.detail.agent?.endedAt ?? event.result?.at);
  return start === null || end === null ? null : Math.max(0, end - start);
}

/**
 * The span of a run of subagents, from the first start to the last end, or null when an end is unknown.
 */
export function subagentGroupElapsedMs(
  calls: readonly { event: TaskEvent; state: SubagentState }[],
  now: number,
): number | null {
  let start: number | null = null;
  let end = 0;
  for (const { event, state } of calls) {
    const at = epoch(event.at);
    const stop =
      state === "running"
        ? now
        : epoch(event.detail.agent?.endedAt ?? event.result?.at);
    if (at === null || stop === null) return null;
    start = start === null ? at : Math.min(start, at);
    end = Math.max(end, stop);
  }
  return start === null ? null : Math.max(0, end - start);
}

export const subagentStateWord: Record<SubagentState, string> = {
  running: "working",
  done: "done",
  failed: "failed",
};

/** The count and the state counts of a run of subagents, such as "3 subagents · 1 working · 2 done". */
export function subagentGroupLabel(states: readonly SubagentState[]): string {
  const noun = states.length === 1 ? "subagent" : "subagents";
  return `${String(states.length)} ${noun} · ${subagentStatusLine(states)}`;
}

/** The state counts of a run of subagents, such as "2 working · 1 done". */
export function subagentStatusLine(states: readonly SubagentState[]): string {
  return (["running", "done", "failed"] as const)
    .map((state) => [state, states.filter((s) => s === state).length] as const)
    .filter(([, count]) => count > 0)
    .map(([state, count]) => `${String(count)} ${subagentStateWord[state]}`)
    .join(" · ");
}
