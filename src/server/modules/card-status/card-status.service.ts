import { isLiveAgentSession } from "../../../shared/stream-session.js";
import { ConflictError } from "../../shared/errors/index.js";
import {
  markerKey,
  parseLastMarker,
  sameMarkerKey,
  type Marker,
} from "../../adapters/markers/parse.js";
import { PAUSE_TOOL_NAMES } from "../../shared/config/index.js";
import {
  DONE_MARKER_PREFIX,
  NEEDS_INPUT_MARKER_PREFIX,
} from "../../../shared/marker-key.js";
import {
  findCard,
  clearCard,
  writeManualMove,
  startInFlight,
  forgetMarker,
  forgetNotice,
  moveToAttention,
  moveToWork,
  recordPendingWork,
  releasePause as clearPause,
} from "./data/index.js";
import type { Card, Column, Session } from "../../../shared/types.js";
import type { ListedSession } from "./session-list.service.js";
import {
  decideColumn,
  endedReason,
  isUserReply,
  noticeOf,
  type ColumnDecision,
  type PendingEntry,
  type SessionFacts,
  type Verdict,
  type WatchReading,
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
  seq: number;
}

const tracked = new Map<string, Tracked>();
let seqCounter = 0;

/**
 * Draw the next facts counter value.
 *
 * @remarks One counter serves all sessions, so an entry that is forgotten and created again never
 * reuses a value that an earlier reading holds.
 */
const nextSeq = (): number => ++seqCounter;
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
      seq: 0,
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
  const move = card.sessions?.find((s) => s.id === ref.sessionId)?.terminalMove;
  if (
    move &&
    move.phase !== "available" &&
    session.facts.waits?.kind !== "supervisor"
  )
    return false;
  const decision = withSiblings(
    card,
    ref,
    decideColumn(card.column, session.facts),
  );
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

/**
 * Cut a task description to 120 UTF-16 units without leaving half of a surrogate pair.
 *
 * @remarks An empty text falls back to a fixed label, because the card line needs some words.
 */
function cutDescription(text: string | undefined): string {
  const cut = (text || "background task").slice(0, 120);
  return /[\ud800-\udbff]$/.test(cut) ? cut.slice(0, -1) : cut;
}

const stamped = (source: string): { key: string } => ({
  key: `${source}:${new Date().toISOString()}`,
});

/** Build the stored pending work of a session from its lists, or undefined when no task runs. */
function pendingWorkOf(
  tasks: readonly PendingEntry[],
  wakes: readonly PendingEntry[],
  receivedAt: string,
): Session["pendingWork"] {
  if (tasks.length === 0) return undefined;
  return {
    description: cutDescription(tasks[0]?.description || tasks[0]?.type),
    since: receivedAt,
    wakes: wakes.length,
    agents: tasks.filter((t) => t.type !== "shell").length,
  };
}

/**
 * Record that a turn runs again, which ends each dialog, each status word and the pending work before it.
 *
 * @remarks The facts change before the first await, so no other report sees the old turn.
 */
async function turnRuns(
  ref: SessionRef,
  session: Tracked,
  turn: "prompted" | "running",
): Promise<void> {
  cancelCheck(session);
  session.seq = nextSeq();
  session.lastWord = null;
  Object.assign(session.facts, {
    turn,
    waits: null,
    word: null,
    idle: false,
    dispatchWorks: false,
  });
  await recordPendingWork(ref, undefined);
}

/** Read the counter that tells a verdict that the facts of a session changed since the reading. */
export function factsSeq(ref: SessionRef): number {
  return tracked.get(keyOf(ref))?.seq ?? 0;
}

/** Read what the hook events of a session say, for a verdict that has no better proof. */
export function hookViewOf(ref: SessionRef): WatchReading["hook"] {
  const session = tracked.get(keyOf(ref));
  return {
    turn: session?.facts.turn ?? "unknown",
    pending: session?.facts.pending != null,
    checkArmed: session?.check != null,
  };
}

/** Whether the work that Dispatch plans for a session counts as work now. */
export function dispatchWorksOf(ref: SessionRef): boolean {
  return parts?.dispatchWorks(ref.cardId, ref.sessionId) === true;
}

/**
 * Cancel the idle check of a session as soon as the main session shows life.
 *
 * @remarks Synchronous, so a hook event cancels the check before its own first store write.
 */
export function sessionActive(cardId: string, sessionId: string): void {
  const session = tracked.get(keyOf({ cardId, sessionId }));
  if (session === undefined) return;
  cancelCheck(session);
  session.seq = nextSeq();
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
    await turnRuns(ref, session, "prompted");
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
    await turnRuns(ref, session, tool.pause ? "prompted" : "running");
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
    await turnRuns(ref, session, "running");
    session.facts.waits = { kind: "dialog", reason };
    await move(ref, session, {
      key: markerKey({
        kind: "NEEDS_INPUT",
        reason: `${reason} (${discriminator})`,
      }),
    });
  });
}

/** A retry can finish after another request has replaced the original stop. */
export function accountChangeRetried(
  ref: SessionRef,
  failureReason: string,
): Promise<void> {
  return inOrder(async () => {
    const { cardId, sessionId } = ref;
    const card = findCard(cardId);
    if (card?.column !== "needs_input" || card.statusReason !== failureReason)
      return;
    forgetCardStatus(cardId, sessionId);
    if (await moveToWork(cardId, sessionId, "account change completed"))
      await forgetNotice(cardId);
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
    session.seq = nextSeq();
    if (
      marker !== null ||
      facts.waits?.kind === "dialog" ||
      findCard(ref.cardId)?.column !== "needs_input"
    )
      facts.waits = null;
    const tasks = end.tasks ?? [];
    const wakes = end.wakes ?? [];
    const receivedAt = new Date().toISOString();
    if (end.tasks !== undefined)
      await recordPendingWork(ref, pendingWorkOf(tasks, wakes, receivedAt));
    Object.assign(facts, {
      turn: "ended",
      word: marker,
      idle: false,
      endedReason: endedReason(end.text),
      pending:
        tasks.length + wakes.length > 0 ? { tasks, wakes, receivedAt } : null,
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

export interface SubagentEnd {
  agentId: string;
  tasks: readonly PendingEntry[] | undefined;
  wakes: readonly PendingEntry[] | undefined;
}

/** Collect the ids of a payload list, and skip an entry that is not an object. */
function idsOf(list: readonly unknown[]): Set<unknown> {
  return new Set(
    list.flatMap((entry) =>
      typeof entry === "object" && entry !== null && "id" in entry
        ? [entry.id]
        : [],
    ),
  );
}

/**
 * Drop the pending work that a background subagent held when it stops, after a main turn ended.
 *
 * @remarks The list only shrinks: a second payload that still lists an agent that already ended
 * must not bring it back. An entry with no id stays, because no payload can name it as ended. It
 * never moves the card and never touches the idle check, so the watchdog decides the column.
 */
export function subagentEnded(
  ref: SessionRef,
  end: SubagentEnd,
): Promise<void> {
  return inOrder(async () => {
    const session = tracked.get(keyOf(ref));
    const pending = session?.facts.pending;
    if (
      session === undefined ||
      session.facts.turn !== "ended" ||
      pending == null ||
      end.tasks === undefined
    )
      return;
    const kept = (entry: PendingEntry, listed: Set<unknown>) =>
      entry.id === undefined || listed.has(entry.id);
    const listed = idsOf(end.tasks);
    const tasks = pending.tasks.filter(
      (t) => t.id !== end.agentId && kept(t, listed),
    );
    const listedWakes = end.wakes === undefined ? null : idsOf(end.wakes);
    const wakes =
      listedWakes === null
        ? pending.wakes
        : pending.wakes.filter((w) => kept(w, listedWakes));
    if (
      tasks.length === pending.tasks.length &&
      wakes.length === pending.wakes.length
    )
      return;
    session.facts.pending =
      tasks.length + wakes.length > 0
        ? { tasks, wakes, receivedAt: pending.receivedAt }
        : null;
    session.seq = nextSeq();
    await recordPendingWork(
      ref,
      pendingWorkOf(tasks, wakes, pending.receivedAt),
    );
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
    if (listed?.status !== "idle" && listed?.status !== "waiting") {
      if (session.check === timer) session.check = null;
      return;
    }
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

/**
 * Count the agents that stored pending work holds.
 *
 * @remarks Data stored before the count existed has no `agents`, and it counts as none, so its entry
 * comes back as a shell.
 */
function restoredAgents(work: NonNullable<Session["pendingWork"]>): number {
  return (work as { agents?: number }).agents ?? 0;
}

/**
 * Apply a verdict of the watchdog, and return true when the card moved.
 *
 * @remarks The verdict is dropped when the facts changed since the reading, when the owner's idle
 * check runs, when a dialog waits or when the session is not the active one of its card. A listed
 * idle drops the pending shells from the facts the decision reads, because the list reads busy while
 * a shell runs.
 */
export function sessionObserved(
  ref: SessionRef,
  verdict: Verdict,
  seq: number,
  mayHold = true,
): Promise<boolean> {
  return inOrder(async () => {
    const session = trackedOf(ref);
    const { facts } = session;
    if (
      seq !== session.seq ||
      session.check !== null ||
      parts?.dialogWaits?.(ref.cardId, ref.sessionId) === true
    )
      return false;
    const card = findCard(ref.cardId);
    if (card === undefined) return false;
    if (card.activeSessionId != null && card.activeSessionId !== ref.sessionId)
      return false;
    const stored = card.sessions?.find((s) => s.id === ref.sessionId);
    if (stored?.state === "released") return false;
    if (stored?.terminalMove && stored.terminalMove.phase !== "available")
      return false;
    const dialogClosed =
      verdict.state !== "dialog" && facts.waits?.from === "watchdog";
    if (dialogClosed) facts.waits = null;
    const copy: SessionFacts = { ...facts };
    let shellsEnded = false;
    if (facts.pending === null && stored?.pendingWork !== undefined)
      copy.pending = {
        tasks: [
          {
            description: stored.pendingWork.description,
            ...(restoredAgents(stored.pendingWork) === 0
              ? { type: "shell" }
              : {}),
          },
        ],
        wakes: Array.from({ length: stored.pendingWork.wakes }, () => ({})),
        receivedAt: stored.pendingWork.since,
      };
    if (verdict.state === "busy") {
      const marker = stored?.lastMarker;
      const wordKept =
        marker?.startsWith(NEEDS_INPUT_MARKER_PREFIX) === true ||
        marker?.startsWith(DONE_MARKER_PREFIX) === true;
      if (
        ((facts.turn === "prompted" || facts.turn === "running") &&
          !dialogClosed) ||
        facts.word !== null ||
        facts.pending !== null ||
        facts.waits !== null ||
        wordKept
      )
        return false;
      copy.turn = "running";
    } else if (verdict.state === "dialog") {
      copy.waits = {
        kind: "dialog",
        reason: verdict.reason,
        from: "watchdog",
      };
    } else {
      Object.assign(copy, {
        turn: "ended",
        idle: true,
        endedReason:
          verdict.state === "stopped"
            ? verdict.reason
            : facts.endedReason || "Turn ended with no known status",
        dispatchWorks:
          verdict.state === "idle" &&
          facts.word === null &&
          mayHold &&
          parts?.dispatchWorks(ref.cardId, ref.sessionId) === true,
      } satisfies Partial<SessionFacts>);
      if (verdict.state === "stopped") copy.pending = null;
      else if (verdict.listed === true && copy.pending !== null) {
        const tasks = copy.pending.tasks.filter((t) => t.type !== "shell");
        if (tasks.length < copy.pending.tasks.length) {
          shellsEnded = true;
          copy.pending =
            tasks.length + copy.pending.wakes.length > 0
              ? { ...copy.pending, tasks }
              : null;
        }
      }
    }

    if (shellsEnded || verdict.state === "stopped") {
      facts.pending = copy.pending;
      const first = copy.pending?.tasks[0];
      await recordPendingWork(
        ref,
        copy.pending === null || copy.pending.tasks.length === 0
          ? undefined
          : {
              description: cutDescription(first?.description || first?.type),
              since: copy.pending.receivedAt,
              wakes: copy.pending.wakes.length,
              agents: copy.pending.tasks.length,
            },
      );
    }
    const proposed = decideColumn(card.column, copy);
    if (verdict.state === "busy" && card.column === "in_progress")
      facts.turn = "running";
    if (proposed === null) return false;
    const decision = withSiblings(card, ref, proposed);
    if (decision === null) {
      facts.turn = copy.turn;
      facts.idle = copy.idle;
      return false;
    }
    const attention = (c: string): boolean =>
      c === "needs_input" || c === "agent_done";
    const allowed =
      decision.column === "in_progress"
        ? attention(card.column)
        : card.column === "in_progress";
    if (!allowed) return false;

    if (decision.column === "in_progress") {
      if (
        !(await moveToWork(
          ref.cardId,
          ref.sessionId,
          "watchdog: agent is busy",
        ))
      )
        return false;
    } else {
      await moveToAttention(ref, {
        column: decision.column,
        reason: decision.reason,
        key: stamped("watchdog").key,
        again: false,
        notice: noticeOf(card.notice, decision),
      });
    }
    facts.turn = copy.turn;
    facts.idle = copy.idle;
    if (verdict.state === "dialog") facts.waits = copy.waits;
    console.log(
      `[card-status] watchdog moved card ${ref.cardId.slice(0, 8)} to ${decision.column}: ${verdict.state}`,
    );
    return true;
  });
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
    session.seq = nextSeq();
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
    await turnRuns(ref, session, "running");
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

export {
  recordStart,
  recordAttachment,
  recordPause,
  restoreArchivedGroup,
  archiveGroup,
} from "./data/index.js";

function factsFor(card: Card, session: Session) {
  return tracked.get(keyOf({ cardId: card.id, sessionId: session.id }))?.facts;
}

function sessionWorks(
  session: Session,
  facts: SessionFacts | undefined,
): boolean {
  return (
    facts?.turn === "prompted" ||
    facts?.turn === "running" ||
    facts?.pending != null ||
    session.pendingWork != null ||
    (session.runtime === "stream" && session.state === "working")
  );
}

/**
 * Clear a pause and return the card to work if any live session is busy.
 *
 * @remarks A sibling can keep working while the paused session is idle.
 */
export function releasePause(
  cardId: string,
  failed?: NonNullable<Card["paused"]>,
): Promise<void> {
  return inOrder(() => clearPause(cardId, failed, agentWorks));
}

function agentWorks(card: Card): boolean {
  return (
    card.sessions?.some(
      (session) =>
        isLiveAgentSession(card, session) &&
        sessionWorks(session, factsFor(card, session)),
    ) === true
  );
}

/**
 * Resolve a turn end against the other live sessions on the card.
 *
 * @remarks Work in another session defers completion. Once work stops, a waiting
 * sibling supplies the reason. Stored markers can outlive the request they describe.
 */
function withSiblings(
  card: Card,
  ref: SessionRef,
  decision: ColumnDecision | null,
): ColumnDecision | null {
  if (
    !decision ||
    (decision.column !== "agent_done" && decision.kind !== "turn_ended")
  )
    return decision;
  let waiting: ColumnDecision | undefined;
  for (const session of card.sessions ?? []) {
    if (session.id === ref.sessionId || !isLiveAgentSession(card, session))
      continue;
    const facts = factsFor(card, session);
    if (facts?.waits?.kind === "dialog") {
      waiting ??= {
        column: "needs_input",
        kind: "dialog",
        reason: facts.waits.reason,
      };
    } else if (sessionWorks(session, facts)) return null;
    else if (facts?.word?.kind === "NEEDS_INPUT") {
      waiting ??= {
        column: "needs_input",
        kind: "status_word",
        reason: facts.word.reason || undefined,
      };
    }
  }
  if (
    waiting &&
    card.column === "needs_input" &&
    card.statusReason === waiting.reason
  )
    return null;
  return waiting ?? decision;
}

/**
 * Request a manual column change.
 *
 * @remarks Check work inside the queued mutation so a turn that just ended cannot authorize
 * a drag.
 */
export function requestManualMove(cardId: string, column: Column) {
  return inOrder(() =>
    writeManualMove(cardId, column, (card) => {
      if (column === "in_progress" && card.paused?.by === "user")
        return new ConflictError("This card is paused. Unpause it first.");
      if (
        column === "in_progress" &&
        card.column !== column &&
        !agentWorks(card)
      )
        return new ConflictError(
          "No agent is working on this card. Send a prompt, and the card moves to In Progress by itself.",
        );
      return undefined;
    }),
  );
}

/**
 * Move an idle In Progress card to Needs Input.
 *
 * @remarks A start can acquire the card while the move waits for the store writer.
 */
export function settleCard(
  cardId: string,
  reason: string,
  origin: "user" | "system" = "system",
): Promise<void> {
  return inOrder(async () => {
    const card = findCard(cardId);
    const idle = (live: Card) =>
      live.column === "in_progress" &&
      !startInFlight(cardId) &&
      !agentWorks(live);
    if (!card || !idle(card)) return;
    const key = stamped("settle").key;
    await moveToAttention(
      { cardId, sessionId: card.activeSessionId },
      {
        column: "needs_input",
        reason,
        key,
        again: true,
        notice: origin === "user" ? { key, repeat: true } : { key },
        when: idle,
      },
    );
  });
}

/**
 * Reset a card and forget its session facts.
 *
 * @remarks Reset removes the session records, so retain their identities until the write
 * succeeds.
 */
export function resetCardStatus(cardId: string): Promise<void> {
  return inOrder(async () => {
    const ids = findCard(cardId)?.sessions?.map((session) => session.id) ?? [];
    await clearCard(cardId);
    for (const id of ids) forgetCardStatus(cardId, id);
  });
}

/**
 * Clear the work of an ended process.
 *
 * @remarks A replacement can reuse the session id. Discard work from its predecessor before
 * it starts.
 */
export function forgetEndedProcess(
  cardId: string,
  sessionId: string,
): Promise<void> {
  return inOrder(async () => {
    forgetCardStatus(cardId, sessionId);
    await recordPendingWork({ cardId, sessionId }, undefined);
  });
}
