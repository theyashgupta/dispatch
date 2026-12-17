import {
  markerKey,
  parseLastMarker,
  sameMarkerKey,
  type Marker,
} from "../../adapters/markers/parse.js";
import { PAUSE_TOOL_NAMES } from "../../shared/config/index.js";
import {
  findCard,
  forgetMarker,
  forgetNotice,
  moveToAttention,
  moveToWork,
} from "./data/index.js";
import type { ListedSession } from "./session-list.service.js";
import {
  decideColumn,
  endedReason,
  isUserReply,
  noticeOf,
  type PendingEntry,
  type SessionFacts,
} from "./utils/index.js";

const IDLE_DELAY_MS = 5_000;
const HOLD_MS = 5 * 60_000;

export interface SessionRef {
  cardId: string;
  sessionId: string;
}

export interface TurnEnd {
  text: string | undefined;
  promptId: string | undefined;
  claudeSessionId: string | undefined;
  tasks: readonly PendingEntry[] | undefined;
  wakes: readonly PendingEntry[] | undefined;
}

export interface CardStatusParts {
  readSession: (
    ref: SessionRef,
    claudeSessionId: string,
  ) => Promise<ListedSession | null>;
  dispatchWorks: (cardId: string, sessionId: string) => boolean;
  dialogWaits?: (cardId: string, sessionId: string) => boolean;
  delayMs?: number;
}

interface Tracked {
  facts: SessionFacts;
  lastWord: { key: string; promptId: string | undefined } | null;
  check: NodeJS.Timeout | null;
}

const tracked = new Map<string, Tracked>();
let parts: CardStatusParts | null = null;
let queue: Promise<unknown> = Promise.resolve();

const keyOf = (ref: SessionRef): string => `${ref.cardId}:${ref.sessionId}`;

function trackedOf(ref: SessionRef): Tracked {
  const key = keyOf(ref);
  let found = tracked.get(key);
  if (found === undefined) {
    found = {
      facts: {
        turn: "unknown",
        waits: null,
        word: null,
        pending: null,
        idle: false,
        endedReason: "",
        dispatchWorks: false,
      },
      lastWord: null,
      check: null,
    };
    tracked.set(key, found);
  }
  return found;
}

function cancelCheck(session: Tracked): void {
  if (session.check !== null) clearTimeout(session.check);
  session.check = null;
}

/**
 * Run one report after all earlier reports have written their column.
 *
 * @remarks A decision reads the live column, so a prompt that reads it before the write of the turn
 * end before it would see no change to make, and leave a working card in Needs Input.
 */
function inOrder<T>(report: () => Promise<T>): Promise<T> {
  const next = queue.then(report);
  queue = next.catch(() => undefined);
  return next;
}

/**
 * Decide the column from the facts and write it; true when a move was sent and not refused.
 *
 * @remarks A permission dialog that another writer holds keeps the card in Needs Input, so no
 * report moves it to work while that dialog waits.
 */
async function move(
  ref: SessionRef,
  session: Tracked,
  marker: { key: string; again?: boolean; grown?: boolean },
): Promise<boolean> {
  const card = findCard(ref.cardId);
  if (!card) return false;
  const decision = decideColumn(card.column, session.facts);
  if (decision === null) return false;
  const { column, reason } = decision;
  if (
    column === "in_progress" &&
    parts?.dialogWaits?.(ref.cardId, ref.sessionId) === true
  )
    return false;
  if (column === "in_progress") return moveToWork(ref.cardId, ref.sessionId);
  const notice = noticeOf(card.notice, decision);
  await moveToAttention(ref, {
    column,
    reason,
    key: marker.key,
    again: marker.again === true,
    notice: marker.grown === true ? { ...notice, repeat: true } : notice,
  });
  return true;
}

const stamped = (source: string): { key: string } => ({
  key: `${source}:${new Date().toISOString()}`,
});

/** Record that a turn runs again, which ends each dialog and each status word before it. */
function turnRuns(session: Tracked, turn: "prompted" | "running"): void {
  cancelCheck(session);
  session.lastWord = null;
  Object.assign(session.facts, {
    turn,
    waits: null,
    word: null,
    idle: false,
    dispatchWorks: false,
  });
}

/**
 * Cancel the idle check of a session as soon as the main session shows life.
 *
 * @remarks Synchronous, so a hook event cancels the check before its own first store write.
 */
export function sessionActive(cardId: string, sessionId: string): void {
  const session = tracked.get(keyOf({ cardId, sessionId }));
  if (session !== undefined) cancelCheck(session);
}

/**
 * Report a submitted prompt, which starts a turn.
 *
 * @remarks A prompt that the user queued while a dialog waits changes nothing, because the agent
 * stays blocked until the dialog tool ends.
 */
export function turnStarted(
  ref: SessionRef,
  prompt: string | undefined,
): Promise<void> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    if (session.facts.waits?.kind === "dialog") return;
    turnRuns(session, "prompted");
    await move(ref, session, stamped("turn"));
    if (isUserReply(prompt) && findCard(ref.cardId)?.notice !== undefined)
      await forgetNotice(ref.cardId);
    session.facts.turn = "running";
  });
}

/**
 * Tell whether a card sits in Needs Input only for a pause tool of this session.
 *
 * @remarks The stored marker key still tells it after a server restart, when the facts are gone.
 */
function heldByPauseTool(ref: SessionRef): boolean {
  const card = findCard(ref.cardId);
  if (card?.column !== "needs_input") return false;
  const key = card.sessions?.find((s) => s.id === ref.sessionId)?.lastMarker;
  return [...PAUSE_TOOL_NAMES].some((name) =>
    key?.startsWith(
      markerKey({ kind: "NEEDS_INPUT", reason: `waiting on ${name} (` }),
    ),
  );
}

/**
 * Report a finished tool of the main session.
 *
 * @remarks It moves the card only as proof that a dialog closed or that a turn runs after a seen
 * turn end, so a card that the user moved in the middle of a turn stays where it is. The end of a pause
 * tool clears the notice after the move, so the next dialog notifies again and no snapshot shows a
 * waiting card with a fresh notice.
 */
export function toolFinished(
  ref: SessionRef,
  tool: { pause: boolean; failed: boolean },
): Promise<void> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    const { turn, waits } = session.facts;
    if (
      !tool.pause &&
      turn !== "ended" &&
      waits?.kind !== "dialog" &&
      !heldByPauseTool(ref)
    )
      return;
    turnRuns(session, tool.pause ? "prompted" : "running");
    await move(ref, session, stamped("tool"));
    if (tool.pause) await forgetNotice(ref.cardId);
    session.facts.turn = "running";
  });
}

/**
 * Report a pause tool that opened a dialog.
 *
 * @remarks `discriminator` goes into the marker key only, so a second dialog of the same tool is a new
 * marker and the card shows a clean reason.
 */
export function dialogOpened(
  ref: SessionRef,
  toolName: string,
  discriminator: string,
): Promise<void> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    const reason = `waiting on ${toolName}`;
    turnRuns(session, "running");
    session.facts.waits = { kind: "dialog", reason };
    await move(ref, session, {
      key: markerKey({
        kind: "NEEDS_INPUT",
        reason: `${reason} (${discriminator})`,
      }),
    });
  });
}

/** Report a stop of the supervisor that waits for a person. */
export function supervisorStopped(
  ref: SessionRef,
  evidence: string,
): Promise<void> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    cancelCheck(session);
    session.facts.waits = { kind: "supervisor", reason: evidence };
    await move(ref, session, stamped("supervisor"));
  });
}

/**
 * Report the end of a main session turn, and return the status word that its text holds.
 *
 * @remarks A word applies at once, also over pending work. With no word, two empty lists start the
 * idle check, and a missing list keeps the column. A supervisor stop outlives a turn end with no word.
 */
export function turnEnded(
  ref: SessionRef,
  end: TurnEnd,
): Promise<Marker | null> {
  const marker = parseLastMarker(end.text ?? "");
  return inOrder(async () => {
    const session = trackedOf(ref);
    const { facts } = session;
    cancelCheck(session);
    if (
      marker !== null ||
      facts.waits?.kind === "dialog" ||
      findCard(ref.cardId)?.column !== "needs_input"
    )
      facts.waits = null;
    const tasks = end.tasks ?? [];
    const wakes = end.wakes ?? [];
    Object.assign(facts, {
      turn: "ended",
      word: marker,
      idle: false,
      endedReason: endedReason(end.text),
      pending:
        tasks.length + wakes.length > 0
          ? { tasks, wakes, receivedAt: new Date().toISOString() }
          : null,
    } satisfies Partial<SessionFacts>);

    if (marker !== null) {
      const key = markerKey(marker);
      const last = session.lastWord;
      session.lastWord = { key, promptId: end.promptId };
      const duplicate =
        end.promptId !== undefined &&
        last?.key === key &&
        last.promptId === end.promptId;
      if (!duplicate) await move(ref, session, { key, again: true });
      return marker;
    }
    session.lastWord = null;
    if (facts.waits !== null) return null;
    if (facts.pending !== null) await move(ref, session, stamped("pending"));
    else if (end.tasks !== undefined && end.wakes !== undefined)
      armCheck(ref, session, end.claudeSessionId, true);
    return null;
  });
}

/**
 * Arm one idle check of a session whose turn ended with no word and no pending work.
 *
 * @remarks `mayHold` is false for the second look, when planned work of Dispatch no longer counts, so
 * a duty that never comes cannot hold the card.
 */
function armCheck(
  ref: SessionRef,
  session: Tracked,
  claudeSessionId: string | undefined,
  mayHold: boolean,
): void {
  if (parts === null || claudeSessionId === undefined) return;
  const wired = parts;
  const delay = mayHold ? (wired.delayMs ?? IDLE_DELAY_MS) : HOLD_MS;
  const timer = setTimeout(() => {
    void checkIdle().catch((err: unknown) => {
      console.warn(
        `[card-status] idle check failed for card ${ref.cardId}: ${(err as Error).message}`,
      );
    });
  }, delay);
  timer.unref();
  session.check = timer;

  const checkIdle = async (): Promise<void> => {
    const listed = await wired.readSession(ref, claudeSessionId);
    if (listed?.status !== "idle" && listed?.status !== "waiting") return;
    await inOrder(async () => {
      if (session.check !== timer) return;
      session.check = null;
      const { facts } = session;
      facts.idle = true;
      facts.dispatchWorks =
        mayHold && wired.dispatchWorks(ref.cardId, ref.sessionId);
      const held = facts.dispatchWorks;
      try {
        await move(ref, session, stamped("turn-ended"));
      } finally {
        facts.dispatchWorks = false;
      }
      if (held && session.check === null && facts.turn === "ended") {
        facts.idle = false;
        armCheck(ref, session, claudeSessionId, false);
      }
    });
  };
}

/** Report a status line that the pane watcher read. */
export function paneMarkerSeen(
  ref: SessionRef,
  seen: {
    column: "needs_input" | "agent_done";
    reason: string | undefined;
    key: string;
  },
): Promise<void> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    cancelCheck(session);
    const card = findCard(ref.cardId);
    const last = card?.sessions?.find(
      (s) => s.id === ref.sessionId,
    )?.lastMarker;
    Object.assign(session.facts, {
      turn: "ended",
      waits: null,
      word: {
        kind: seen.column === "agent_done" ? "DONE" : "NEEDS_INPUT",
        reason: seen.reason ?? "",
      },
    } satisfies Partial<SessionFacts>);
    const same = card?.column === seen.column && sameMarkerKey(seen.key, last);
    if (same && last !== undefined && seen.key.length <= last.length) return;
    await move(ref, session, { key: seen.key, grown: same });
  });
}

/** Report that the consumed status line left the pane. */
export function paneMarkerGone(ref: SessionRef): Promise<void> {
  return inOrder(() => forgetMarker(ref.cardId, ref.sessionId));
}

/** Report new agent output on the pane of a waiting card; false when the card did not move. */
export function paneOutputSeen(ref: SessionRef): Promise<boolean> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    if (session.facts.waits?.kind === "dialog") return false;
    turnRuns(session, "running");
    return move(ref, session, stamped("pane"));
  });
}

/** Drop the facts of a session when its hook token is released. */
export function forgetCardStatus(
  cardId: string,
  sessionId: string | undefined,
): void {
  if (sessionId === undefined) return;
  sessionActive(cardId, sessionId);
  tracked.delete(keyOf({ cardId, sessionId }));
}

/**
 * Wire the idle check and return a function that stops it.
 *
 * @remarks Before this call no timer runs and no CLI starts, so an unwired test is safe.
 */
export function startCardStatus(wired: CardStatusParts): () => void {
  parts = wired;
  return () => {
    parts = null;
    for (const session of tracked.values()) cancelCheck(session);
  };
}
