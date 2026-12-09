import {
  TURN_LOST_NOTICE,
  type StreamAnswer,
  type StreamStatus,
} from "../../../shared/stream-session.js";
import type { Session, SupervisorState } from "../../../shared/types.js";
import {
  spawnClaudeStream,
  type ClaudeStreamProcess,
  type StreamExit,
} from "../../adapters/claude-stream.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  ConflictError,
  InternalError,
  NotFoundError,
  ValidationError,
} from "../domain/errors.js";
import {
  answerLine,
  controlErrorLine,
  controlRequestLine,
  parseStreamLine,
  requestState,
  resultState,
  toPendingRequest,
  turnCost,
  userMessageLine,
  type PendingRequest,
  type StreamFrame,
} from "../domain/stream-protocol.js";

export interface StreamLaunch {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
}

export type StreamLauncher = (
  cardId: string,
  sessionId: string,
  resumeId: string | undefined,
) => Promise<StreamLaunch>;

interface LiveStream {
  cardId: string;
  sessionId: string;
  proc: ClaudeStreamProcess;
  turn: "idle" | "running";
  held: string[];
  requests: Map<string, PendingRequest>;
  interrupted: boolean;
  limited: boolean;
  stopping: boolean;
  lastTotalCost: number;
  current: string | null;
}

const STOP_DENY = "Dispatch stopped this session.";

const streams = new Map<string, LiveStream>();
const launching = new Map<string, Promise<LiveStream>>();
const notices = new Map<string, string>();
const stoppingIds = new Set<string>();
let shuttingDown = false;
let launcher: StreamLauncher | null = null;
let controlSeq = 0;

/** Register the launch builder `sendStream` uses to start a session's process lazily. */
export function setStreamLauncher(fn: StreamLauncher): void {
  launcher = fn;
}

/** Write a session state in frame order; a failed write is logged, never thrown. */
function setState(entry: LiveStream, state: SupervisorState): void {
  void store
    .setSessionStateIfSession(entry.cardId, entry.sessionId, state)
    .catch((err: unknown) =>
      console.warn(`[stream] state write failed: ${(err as Error).message}`),
    );
}

/** The session record, or undefined for an unknown card or session. */
function findSession(cardId: string, sessionId: string): Session | undefined {
  return store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId);
}

/** Set the state that the open requests, or a running turn without any, call for. */
function syncRequestState(entry: LiveStream): void {
  const [first] = entry.requests.values();
  if (first) setState(entry, requestState(first.view.kind));
  else if (entry.turn === "running") setState(entry, "working");
}

/** Drop every open request, and set `working` when the turn still runs. */
function settleRequests(entry: LiveStream): void {
  if (entry.requests.size === 0) return;
  entry.requests.clear();
  syncRequestState(entry);
}

/** Drop the held messages, with a notice that names how many. */
function dropHeld(entry: LiveStream, why: string): void {
  if (entry.held.length === 0) return;
  notices.set(
    entry.sessionId,
    `${String(entry.held.length)} queued message(s) were not sent: ${why}.`,
  );
  entry.held = [];
}

/**
 * End the turn a `result` frame closes, then write the next held message after a clean turn.
 *
 * @remarks A turn that was interrupted, failed or hit a limit drops the held messages with a notice,
 * because the user stopped it or the next turn would fail the same way.
 */
function endTurn(
  entry: LiveStream,
  frame: Extract<StreamFrame, { kind: "result" }>,
): void {
  entry.requests.clear();
  if (frame.totalCostUsd !== null) {
    const delta = turnCost(entry.lastTotalCost, frame.totalCostUsd);
    entry.lastTotalCost = frame.totalCostUsd;
    void store
      .addSessionCost(entry.cardId, entry.sessionId, delta)
      .catch((err: unknown) =>
        console.warn(`[stream] cost write failed: ${(err as Error).message}`),
      );
  }
  const state = resultState(frame, entry);
  const next =
    state === "idle" && !entry.interrupted ? entry.held.shift() : undefined;
  if (next === undefined) {
    dropHeld(
      entry,
      entry.interrupted ? "the turn was stopped" : "the turn failed",
    );
  }
  if (frame.isError && !entry.interrupted && !entry.limited) {
    const earlier = notices.get(entry.sessionId);
    notices.set(
      entry.sessionId,
      `Claude could not answer: ${frame.text || frame.subtype}.${earlier ? ` ${earlier}` : ""}`,
    );
  }
  entry.turn = "idle";
  entry.current = null;
  entry.interrupted = false;
  entry.limited = false;
  if (next === undefined) setState(entry, state);
  else writeMessage(entry, next);
}

/**
 * Apply one stdout line of the child to the registry and the session state.
 *
 * @remarks Lines after a stop or exit are dropped: the caller of the stop owns the state, and an exit can
 * fire before readline drains the last lines.
 */
function onLine(entry: LiveStream, line: string): void {
  if (entry.stopping || streams.get(entry.sessionId) !== entry) return;
  const frame = parseStreamLine(line);
  if (frame === null) return;
  switch (frame.kind) {
    case "request": {
      if (frame.requestId === "") {
        notices.set(
          entry.sessionId,
          "Claude sent an approval request without an id. Dispatch could not show it.",
        );
        break;
      }
      const pending = toPendingRequest(frame, new Date().toISOString());
      entry.requests.set(pending.view.id, pending);
      setState(entry, requestState(pending.view.kind));
      break;
    }
    case "unknown_request":
      entry.proc.write(
        controlErrorLine(frame.requestId, `unsupported: ${frame.subtype}`),
      );
      notices.set(
        entry.sessionId,
        `Claude sent a request Dispatch does not handle (${frame.subtype.slice(0, 40)}). Dispatch refused it.`,
      );
      break;
    case "cancel":
      if (entry.requests.delete(frame.requestId)) syncRequestState(entry);
      break;
    case "rate_limit":
      if (frame.status === "rejected") {
        entry.limited = true;
        setState(entry, "usage_limit_wait");
      }
      break;
    case "result":
      endTurn(entry, frame);
      break;
  }
}

/** The start of a message for a notice, on one line. */
function preview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 200 ? `${line.slice(0, 200)}...` : line;
}

/**
 * Drop a child that exited; an exit nobody asked for sets `idle` and a notice.
 *
 * @remarks The entry leaves the registry here, before `stopStream` resolves, so a send right after a
 * stop starts a new process instead of writing to the dead one.
 */
function onExit(entry: LiveStream, exit: StreamExit): void {
  if (streams.get(entry.sessionId) === entry) streams.delete(entry.sessionId);
  entry.requests.clear();
  if (entry.stopping) return;
  const how =
    exit.error !== undefined
      ? "could not start"
      : `exited (${exit.signal ?? `code ${String(exit.code)}`})`;
  const lost =
    entry.held.length > 0
      ? ` ${String(entry.held.length)} queued message(s) were not sent.`
      : "";
  entry.held = [];
  const unsent =
    entry.current === null
      ? ""
      : ` Your last message got no answer: "${preview(entry.current)}".`;
  notices.set(
    entry.sessionId,
    `Claude ${how}.${unsent}${lost} Send a message to start it again.`,
  );
  setState(entry, "idle");
}

/**
 * Spawn a session's child, register it, and send the initialize request.
 *
 * @remarks A resumed process reports the whole conversation's `total_cost_usd`, so its cost count
 * starts from the session's recorded cost instead of zero.
 */
function spawnLive(
  cardId: string,
  sessionId: string,
  launch: StreamLaunch,
  resumed = false,
): LiveStream {
  if (streams.has(sessionId)) throw new ConflictError("stream-running");
  const entry: LiveStream = {
    cardId,
    sessionId,
    proc: spawnClaudeStream(
      launch.argv,
      { cwd: launch.cwd, env: launch.env },
      (line) => onLine(entry, line),
    ),
    turn: "idle",
    held: [],
    requests: new Map(),
    interrupted: false,
    limited: false,
    stopping: false,
    lastTotalCost: resumed ? (findSession(cardId, sessionId)?.cost ?? 0) : 0,
    current: null,
  };
  void entry.proc.exited.then((exit) => onExit(entry, exit));
  streams.set(sessionId, entry);
  notices.delete(sessionId);
  entry.proc.write(
    controlRequestLine(`dispatch-${++controlSeq}`, "initialize"),
  );
  return entry;
}

/**
 * Write one user message, or hold it while a turn runs.
 *
 * @remarks The CLI runs a mid-turn message as its own turn after a text turn but folds it into a
 * tool turn, so Dispatch writes one message per turn to keep each `result` matched to one message.
 */
function writeMessage(entry: LiveStream, text: string): "sent" | "queued" {
  if (entry.turn === "running") {
    entry.held.push(text);
    return "queued";
  }
  entry.turn = "running";
  entry.current = text;
  notices.delete(entry.sessionId);
  setState(entry, "working");
  entry.proc.write(userMessageLine(text));
  return "sent";
}

/** Run a synchronous step as a promise, so a typed error rejects instead of throwing. */
function settle<T>(step: () => T): Promise<T> {
  return new Promise((resolve) => resolve(step()));
}

/** Start a session's child with its first message. */
export function startStream(
  cardId: string,
  sessionId: string,
  launch: StreamLaunch,
  firstMessage: string,
): Promise<void> {
  return settle(() => {
    writeMessage(spawnLive(cardId, sessionId, launch), firstMessage);
  });
}

/** The live child of a session, started through the launcher when none runs; one launch at a time. */
function ensureStream(
  cardId: string,
  sessionId: string,
  resumeId: string | undefined,
): Promise<LiveStream> {
  let pending = launching.get(sessionId);
  if (!pending) {
    pending = (async () => {
      if (launcher === null) throw new InternalError("stream-launcher-missing");
      const launch = await launcher(cardId, sessionId, resumeId);
      return spawnLive(cardId, sessionId, launch, resumeId !== undefined);
    })().finally(() => launching.delete(sessionId));
    launching.set(sessionId, pending);
  }
  return pending;
}

/**
 * Refuse a send while the session is being stopped, started or shut down.
 *
 * @remarks Checked again after the launch await, because a stop that began during the launch would
 * otherwise kill the child right after the message was written and reported sent.
 */
function assertSettled(cardId: string, sessionId: string): void {
  if (shuttingDown || stoppingIds.has(sessionId) || store.isStarting(cardId)) {
    throw new ConflictError("session-busy");
  }
}

/**
 * Send a user message, starting the child on the stored conversation when none runs.
 *
 * @remarks Refused while an open terminal holds the conversation, since two writers would split it.
 */
export async function sendStream(
  cardId: string,
  sessionId: string,
  text: string,
): Promise<"sent" | "queued"> {
  const session = findSession(cardId, sessionId);
  if (!session) throw new NotFoundError("unknown-session");
  if (session.tmuxSession != null) throw new ConflictError("terminal-open");
  assertSettled(cardId, sessionId);
  const entry =
    streams.get(sessionId) ??
    (await ensureStream(cardId, sessionId, session.claudeSessionId));
  assertSettled(cardId, sessionId);
  return writeMessage(entry, text);
}

/**
 * Interrupt the running turn; false when no turn runs.
 *
 * @remarks The CLI cancels its open requests itself and ends the turn with an error `result`, which
 * maps to `idle` because the turn is marked interrupted.
 */
export function interruptStream(
  cardId: string,
  sessionId: string,
): Promise<boolean> {
  return settle(() => {
    const entry = streams.get(sessionId);
    if (entry?.cardId !== cardId || entry.turn !== "running") return false;
    entry.interrupted = true;
    dropHeld(entry, "the turn was stopped");
    entry.proc.write(
      controlRequestLine(`dispatch-${++controlSeq}`, "interrupt"),
    );
    settleRequests(entry);
    return true;
  });
}

/** Answer one open request from its stored input. */
export function answerStream(
  cardId: string,
  sessionId: string,
  requestId: string,
  answer: StreamAnswer,
): Promise<void> {
  return settle(() => {
    const entry = streams.get(sessionId);
    const pending =
      entry?.cardId === cardId ? entry.requests.get(requestId) : undefined;
    if (!entry || !pending) throw new NotFoundError("unknown-request");
    const line = answerLine(pending, answer);
    if (line === null) throw new ValidationError("invalid-answer");
    entry.proc.write(line);
    entry.requests.delete(requestId);
    syncRequestState(entry);
  });
}

/** The chat view of a session's stream. */
export function streamStatus(cardId: string, sessionId: string): StreamStatus {
  const session = findSession(cardId, sessionId);
  const entry = streams.get(sessionId);
  return {
    alive: entry !== undefined,
    turn: entry?.turn ?? "idle",
    queued: entry?.held.length ?? 0,
    requests: entry ? [...entry.requests.values()].map((p) => p.view) : [],
    terminal: session?.tmuxSession != null,
    notice:
      notices.get(sessionId) ??
      (session?.stateReason === "turn_lost" ? TURN_LOST_NOTICE : null),
  };
}

/** True while a turn runs or a request is open. */
export function streamBusy(sessionId: string): boolean {
  const entry = streams.get(sessionId);
  return (
    stoppingIds.has(sessionId) ||
    (entry !== undefined &&
      (entry.turn === "running" || entry.requests.size > 0))
  );
}

/** Deny open requests, end stdin, then SIGTERM and SIGKILL; resolves once the child exited. */
export async function stopStream(sessionId: string): Promise<void> {
  stoppingIds.add(sessionId);
  try {
    const entry =
      streams.get(sessionId) ??
      (await launching.get(sessionId)?.catch(() => undefined));
    if (!entry) return;
    entry.stopping = true;
    entry.held = [];
    for (const pending of entry.requests.values()) {
      const line = answerLine(pending, { choice: "deny", message: STOP_DENY });
      if (line !== null) entry.proc.write(line);
    }
    entry.requests.clear();
    await entry.proc.stop();
  } finally {
    stoppingIds.delete(sessionId);
  }
}

/** Stop every live child, for server shutdown. */
export async function stopAllStreams(): Promise<void> {
  shuttingDown = true;
  const ids = new Set([...streams.keys(), ...launching.keys()]);
  await Promise.all([...ids].map((id) => stopStream(id)));
}
