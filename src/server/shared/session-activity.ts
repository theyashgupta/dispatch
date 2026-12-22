import {
  TRANSCRIPT_TEXT_MAX,
  type ChatEvent,
} from "../../shared/transcript-events.js";
import type { SessionActivity } from "../../shared/session-activity.js";

const current = new Map<string, { json: string; activity: SessionActivity }>();
const subscribers = new Map<string, Set<(a: SessionActivity) => void>>();

export function currentActivity(key: string): SessionActivity | undefined {
  return current.get(key)?.activity;
}

/**
 * Carry the `startedAt` of an item that is still live.
 *
 * @remarks The pane gives the elapsed time in whole seconds, so a start derived from it moves by
 * a second between ticks. Keeping the first value stops the dedupe from seeing a change on each
 * tick.
 */
function keepStartedAt(
  next: SessionActivity,
  prev: SessionActivity | undefined,
): SessionActivity {
  if (!prev) return next;
  const items = next.items.map((item) => {
    const same = prev.items.find(
      (p) => p.kind === item.kind && p.label === item.label && p.startedAt,
    );
    return item.startedAt && same
      ? { ...item, startedAt: same.startedAt }
      : item;
  });
  return { ...next, items };
}

/**
 * Publish the activity of a session.
 *
 * @remarks The dedupe compares the items only, since `at` changes on every watcher tick. A clear
 * is sent to subscribers as an empty items list, and it is skipped when nothing was live.
 */
export function publishActivity(
  key: string,
  activity: SessionActivity | null,
): void {
  const had = current.get(key);
  const next = activity
    ? keepStartedAt(activity, had?.activity)
    : { items: [], at: new Date().toISOString() };
  const json = JSON.stringify(next.items);
  if (activity === null) {
    if (!had) return;
    current.delete(key);
  } else if (had?.json === json) return;
  else current.set(key, { json, activity: next });
  for (const fn of subscribers.get(key) ?? []) fn(next);
}

/**
 * Publish or clear the activity of a card only when the sample comes from its active session.
 *
 * @remarks The hub is keyed by card, so a sibling session of the same card would otherwise
 * overwrite the active one.
 */
export function publishActiveActivity(
  key: string,
  sessionId: string,
  activeSessionId: string | undefined,
  activity: SessionActivity | null,
): void {
  if (sessionId === activeSessionId) publishActivity(key, activity);
}

export function subscribeActivity(
  key: string,
  fn: (activity: SessionActivity) => void,
): () => void {
  const set = subscribers.get(key) ?? new Set();
  set.add(fn);
  subscribers.set(key, set);
  return () => {
    set.delete(fn);
    if (set.size === 0) subscribers.delete(key);
  };
}

type AssistantEvent = Extract<ChatEvent, { type: "assistant" }>;
type ChatListener = (event: AssistantEvent) => void;
const answers = new Map<string, AssistantEvent>();
const listeners = new Map<string, Set<ChatListener>>();

export function subscribeChat(session: string, fn: ChatListener): () => void {
  const set = listeners.get(session) ?? new Set<ChatListener>();
  listeners.set(session, set);
  set.add(fn);
  const event = answers.get(session);
  if (event) fn(event);
  return () => {
    set.delete(fn);
    if (!set.size && listeners.get(session) === set) listeners.delete(session);
  };
}

const pending = new Map<string, () => void>();

export function liveChatId(session: string) {
  return answers.get(session)?.id ?? null;
}

export function forgetChat(session: string) {
  pending.get(session)?.();
  answers.delete(session);
  displays.delete(session);
  listeners.delete(session);
}

/** The first timestamp lets a reconnect distinguish two answers with identical text. */
function publishAnswer(
  session: string,
  id: string,
  text: string,
  at: string,
  ended = false,
) {
  const event: AssistantEvent = {
    type: "assistant",
    id,
    seq: 0,
    text,
    partial: true,
    at,
    ...(ended ? { ended: true } : {}),
  };
  answers.set(session, event);
  for (const fn of listeners.get(session) ?? []) fn(event);
}

function endAnswer(session: string) {
  const last = answers.get(session);
  if (last && !last.ended)
    publishAnswer(
      session,
      last.id,
      last.text,
      last.at ?? new Date().toISOString(),
      true,
    );
}

/** Each text block has its own transcript row, including blocks in one model message. */
export function streamAnswer(session: string) {
  let messageId = "";
  let id = "";
  let text = "";
  let at = "";
  let timer: ReturnType<typeof setTimeout> | undefined;
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
    pending.delete(session);
  }
  function flush(ended = false) {
    if (!timer) return;
    cancel();
    publishAnswer(session, id, text, at, ended);
  }
  return {
    start(message: string) {
      messageId = message;
    },
    append(part: string, index = 0) {
      if (!messageId) messageId = crypto.randomUUID();
      const next = messageId + ":" + String(index);
      if (id !== next) {
        flush();
        id = next;
        text = "";
        at = new Date().toISOString();
      }
      if (text.length >= TRANSCRIPT_TEXT_MAX) return;
      text += part.slice(0, TRANSCRIPT_TEXT_MAX - text.length);
      if (!timer) {
        timer = setTimeout(flush, 80);
        pending.set(session, cancel);
      }
    },
    stop() {
      flush();
    },
    clear() {
      flush(true);
      endAnswer(session);
      messageId = "";
      id = "";
      text = "";
    },
  };
}

interface DisplayBatch {
  id: string;
  turn: string;
  index: number;
  final: boolean;
  text: string;
}

interface DisplayState {
  id: string;
  turn: string;
  next: number;
  parts: Map<number, DisplayBatch>;
  previousTurn?: string;
  retired: Set<string>;
  done: boolean;
}

const displays = new Map<string, DisplayState>();

export function clearDisplay(session: string, turn?: string | null) {
  const state = displays.get(session);
  if (state && turn === state.turn) return;
  if (state && turn != null) {
    state.parts.clear();
    state.done = true;
    state.previousTurn = state.turn;
    state.retired.clear();
  }
  endAnswer(session);
}

/** A final batch can arrive first, so only advance over consecutive indices. */
export function displayBatch(session: string, batch: DisplayBatch) {
  let state = displays.get(session);
  if (state?.previousTurn === batch.turn) return;
  if (!state || state.id !== batch.id || state.turn !== batch.turn) {
    const retired =
      state?.turn === batch.turn ? state.retired : new Set<string>();
    if (retired.has(batch.id)) return;
    if (state?.turn === batch.turn) retired.add(state.id);
    state = {
      id: batch.id,
      turn: batch.turn,
      previousTurn:
        state?.turn === batch.turn ? state.previousTurn : state?.turn,
      next: 0,
      parts: new Map(),
      retired,
      done: false,
    };
    displays.set(session, state);
  }
  if (state.done || batch.index < state.next) return;
  state.parts.set(batch.index, batch);
  if (batch.index !== state.next) return;
  const last = answers.get(session);
  const previous = last?.id === batch.id ? last : undefined;
  let text = previous?.text ?? "";
  while (!state.done) {
    const part = state.parts.get(state.next);
    if (!part) break;
    text += part.text.slice(0, TRANSCRIPT_TEXT_MAX - text.length);
    state.parts.delete(state.next++);
    state.done = part.final;
  }
  if (state.done) state.parts.clear();
  if (text && text !== previous?.text)
    publishAnswer(
      session,
      batch.id,
      text,
      previous?.at ?? new Date().toISOString(),
    );
}
