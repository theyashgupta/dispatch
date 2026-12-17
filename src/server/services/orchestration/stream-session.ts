import {
  TURN_LOST_NOTICE,
  type StreamAnswer,
  type StreamStatus,
} from "../../../shared/stream-session.js";
import type {
  SessionModelChoice,
  SessionModelOption,
} from "../../../shared/session-model.js";
import type { SupervisorState } from "../../../shared/types.js";
import type { ActivityItem } from "../../../shared/session-activity.js";
import { toolActivityLabel } from "../../modules/providers/index.js";
import { publishActivity } from "../../shared/session-activity.js";
import {
  spawnClaudeStream,
  type ClaudeStreamProcess,
  type StreamExit,
} from "../../adapters/claude-stream.js";
import {
  closePermissionWait,
  openPermissionWait,
} from "./supervisor-record.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  ConflictError,
  InternalError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import {
  answerLine,
  controlErrorLine,
  controlRequestLine,
  parseStreamLine,
  requestState,
  resultState,
  setModelLine,
  toPendingRequest,
  turnCost,
  userMessageLine,
  type PendingRequest,
  type StreamFrame,
  type UserContent,
} from "../domain/stream-protocol.js";

export interface StreamLaunch {
  argv: string[];
  env: Record<string, string>;
  cwd: string;
  accountId?: string;
}

export type StreamLauncher = (
  cardId: string,
  sessionId: string,
  resumeId: string | undefined,
) => Promise<StreamLaunch>;

export interface StreamRecord {
  cost?: number | null;
  modelChoice?: { model?: string; effort?: string };
  claudeSessionId?: string;
  terminal: boolean;
  turnLost: boolean;
  endedNotice?: string;
}

export interface StreamOwnerPort {
  find(ownerId: string, sessionId: string): StreamRecord | undefined;
  isStarting(ownerId: string): boolean;
  setState(
    ownerId: string,
    sessionId: string,
    state: SupervisorState,
  ): Promise<unknown>;
  addCost(ownerId: string, sessionId: string, delta: number): Promise<unknown>;
  setModelChoice(
    ownerId: string,
    sessionId: string,
    choice: SessionModelChoice,
  ): Promise<unknown>;
  setClaudeSessionId?(
    ownerId: string,
    sessionId: string,
    claudeSessionId: string,
  ): Promise<unknown>;
  permissionWait?(
    ownerId: string,
    sessionId: string,
    toolName: string | null,
  ): Promise<unknown>;
  budgetEnded?(ownerId: string, sessionId: string): Promise<unknown>;
  usage?(
    ownerId: string,
    sessionId: string,
    frame: Extract<StreamFrame, { kind: "usage" }>,
  ): void;
  exited?(
    ownerId: string,
    sessionId: string,
    midTurn: boolean,
    how: string,
  ): Promise<unknown>;
  launch: StreamLauncher;
}

interface LiveStream {
  cardId: string;
  sessionId: string;
  accountId: string | undefined;
  port: StreamOwnerPort;
  proc: ClaudeStreamProcess;
  turn: "idle" | "running";
  held: UserContent[];
  modelRequests: Map<string, string>;
  requests: Map<string, PendingRequest>;
  interrupted: boolean;
  limited: boolean;
  stopping: boolean;
  lastTotalCost: number;
  models: SessionModelOption[] | null;
  model: string | null;
  effort: string | null;
  current: string | null;
  live: LiveTurn;
}

interface LiveTurn {
  tokens: number;
  thinking: boolean;
  blocks: Map<number, { id: string; name: string; json: string }>;
  models: Map<number, string>;
  tools: Map<string, string>;
}

export interface StreamModelState {
  models: SessionModelOption[] | null;
  model: string | null;
  effort: string | null;
}

const HELD_MAX = 10;
const HELD_BYTES_MAX = 20 * 1024 * 1024;
const STOP_DENY = "Dispatch stopped this session.";
const BUDGET_END = "error_max_budget_usd";
export const CAP_REASON = "the spend cap was reached";

const streams = new Map<string, LiveStream>();
const launching = new Map<string, Promise<LiveStream>>();
const notices = new Map<string, string>();
const exitNotices = new Map<string, string>();
const unsent = new Map<string, string>();
const accountModels = new Map<string, SessionModelOption[]>();
const stoppingIds = new Set<string>();
let shuttingDown = false;
let launcher: StreamLauncher | null = null;
let controlSeq = 0;

/** Register the launch builder `sendStream` uses to start a card session's process lazily. */
export function setStreamLauncher(fn: StreamLauncher): void {
  launcher = fn;
}

const cardPort: StreamOwnerPort = {
  find(cardId, sessionId) {
    const s = store.getCard(cardId)?.sessions?.find((x) => x.id === sessionId);
    return (
      s && {
        cost: s.cost,
        modelChoice: s.modelChoice,
        claudeSessionId: s.claudeSessionId,
        terminal: s.tmuxSession != null,
        turnLost: s.stateReason === "turn_lost",
      }
    );
  },
  isStarting: (cardId) => store.isStarting(cardId),
  setState: (cardId, sessionId, state) =>
    store.setSessionStateIfSession(cardId, sessionId, state),
  addCost: (cardId, sessionId, delta) =>
    store.addSessionCost(cardId, sessionId, delta),
  setModelChoice: (cardId, sessionId, choice) =>
    store.setSessionModelChoice(cardId, sessionId, choice),
  permissionWait: (cardId, sessionId, toolName) =>
    toolName === null
      ? closePermissionWait(cardId, sessionId)
      : openPermissionWait(cardId, sessionId, toolName),
  launch(cardId, sessionId, resumeId) {
    if (launcher === null) throw new InternalError("stream-launcher-missing");
    return launcher(cardId, sessionId, resumeId);
  },
};

const ports = new Map<string, StreamOwnerPort>();

/**
 * Register the records and launcher of the sessions whose id starts with `<prefix>:`.
 *
 * @remarks The port is picked by session id, because `stopStream` and `streamBusy` get only the
 * session id. A card session id is a UUID with no colon, so it always maps to the card port.
 */
export function setStreamOwner(prefix: string, port: StreamOwnerPort): void {
  ports.set(prefix, port);
}

/** The port of a session id: the one its prefix names, else the card port. */
function portOf(sessionId: string): StreamOwnerPort {
  const colon = sessionId.indexOf(":");
  return (colon > 0 && ports.get(sessionId.slice(0, colon))) || cardPort;
}

const newLive = (): LiveTurn => ({
  tokens: 0,
  thinking: false,
  blocks: new Map(),
  models: new Map(),
  tools: new Map(),
});

/**
 * The key the transcript stream of a session publishes under.
 *
 * @remarks A chat or review session id has a colon and is its own transcript key. A card session id
 * is a UUID, and its transcript key is the card id.
 */
function activityKey(entry: LiveStream): string {
  return entry.sessionId.includes(":") ? entry.sessionId : entry.cardId;
}

const tokenText = (n: number): string | undefined =>
  n <= 0
    ? undefined
    : `${n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`} tokens`;

/** Publish the live activity of the running turn. */
function publishLive(entry: LiveStream): void {
  const { live } = entry;
  const status: ActivityItem = { kind: "status", label: "Working" };
  const detail = tokenText(live.tokens);
  if (detail !== undefined) status.detail = detail;
  if (live.thinking) status.thinking = true;
  const items: ActivityItem[] = [
    status,
    ...[...live.models.values()].map((label) => ({
      kind: "model" as const,
      label,
    })),
    ...[...live.tools.values()].map((label) => ({
      kind: "tool" as const,
      label,
    })),
  ];
  publishActivity(activityKey(entry), { items, at: new Date().toISOString() });
}

/** Fold a block, input or tool result frame into the live turn, then publish it. */
function applyLive(entry: LiveStream, frame: StreamFrame): void {
  const live = entry.live;
  if (frame.kind === "block_start") {
    live.thinking = frame.block === "thinking";
    if (frame.block !== "server_tool_use") live.models.clear();
    if (frame.block === "server_tool_use" || frame.block === "tool_use") {
      live.blocks.set(frame.index, {
        id: frame.id,
        name: frame.name,
        json: "",
      });
    }
    if (frame.block === "server_tool_use") {
      live.models.set(
        frame.index,
        frame.name === "advisor"
          ? "Advising"
          : frame.name.charAt(0).toUpperCase() + frame.name.slice(1),
      );
    } else if (frame.block === "tool_use") {
      live.tools.set(frame.id, toolActivityLabel(frame.name, frame.input));
    }
  } else if (frame.kind === "block_delta") {
    const block = live.blocks.get(frame.index);
    if (block) block.json += frame.json;
  } else if (frame.kind === "block_stop") {
    const block = live.blocks.get(frame.index);
    live.blocks.delete(frame.index);
    if (block && live.tools.has(block.id)) {
      try {
        const input: unknown = JSON.parse(block.json);
        if (
          typeof input === "object" &&
          input !== null &&
          !Array.isArray(input)
        )
          live.tools.set(
            block.id,
            toolActivityLabel(block.name, input as Record<string, unknown>),
          );
      } catch {}
    }
  } else if (frame.kind === "tool_result") {
    for (const id of frame.toolUseIds) live.tools.delete(id);
  }
  publishLive(entry);
}

/** Log a failed record write; a write never throws into the frame loop. */
function logWrite(what: string, write: Promise<unknown>): void {
  void write.catch((err: unknown) =>
    console.warn(`[stream] ${what} write failed: ${(err as Error).message}`),
  );
}

/** Write a session state in frame order; a failed write is logged, never thrown. */
function setState(entry: LiveStream, state: SupervisorState): void {
  logWrite("state", entry.port.setState(entry.cardId, entry.sessionId, state));
}

/** The session record, or undefined for an unknown owner or session. */
function findSession(
  cardId: string,
  sessionId: string,
): StreamRecord | undefined {
  return portOf(sessionId).find(cardId, sessionId);
}

/** Tell the owner that a permission request opened, or with null that no request is open. */
function permissionWait(entry: LiveStream, toolName: string | null): void {
  if (entry.port.permissionWait) {
    logWrite(
      "permission wait",
      entry.port.permissionWait(entry.cardId, entry.sessionId, toolName),
    );
  }
}

/** Set the state that the open requests, or a running turn without any, call for. */
function syncRequestState(entry: LiveStream): void {
  const [first] = entry.requests.values();
  if (![...entry.requests.values()].some((r) => r.view.kind === "permission"))
    permissionWait(entry, null);
  if (first) setState(entry, requestState(first.view.kind));
  else if (entry.turn === "running") setState(entry, "working");
}

/** Drop every open request, and set `working` when the turn still runs. */
function settleRequests(entry: LiveStream): void {
  if (entry.requests.size === 0) return;
  entry.requests.clear();
  syncRequestState(entry);
}

function textParts(content: UserContent): string[] {
  return typeof content === "string"
    ? [content]
    : content.flatMap((b) => (b.type === "text" ? [b.text] : []));
}

/**
 * Keep the text of dropped messages, so the chat can put it back in the composer.
 *
 * @remarks The text stays until the person sends a message, so a relaunch or a system message such
 * as Continue does not clear it before the chat reads it.
 */
function keepUnsent(sessionId: string, dropped: UserContent[]): void {
  const text = dropped.flatMap(textParts).join("\n\n");
  if (text === "") return;
  const earlier = unsent.get(sessionId);
  unsent.set(sessionId, earlier ? `${earlier}\n\n${text}` : text);
}

/** Say how many queued messages were not sent, in the singular or the plural. */
function unsentText(count: number): string {
  return count === 1
    ? "1 queued message was not sent"
    : `${String(count)} queued messages were not sent`;
}

/** Drop the held messages, with a notice that names how many. */
function dropHeld(entry: LiveStream, why: string): void {
  if (entry.held.length === 0) return;
  notices.set(entry.sessionId, `${unsentText(entry.held.length)}: ${why}.`);
  keepUnsent(entry.sessionId, entry.held);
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
  permissionWait(entry, null);
  if (frame.totalCostUsd !== null) {
    const delta = turnCost(entry.lastTotalCost, frame.totalCostUsd);
    entry.lastTotalCost = frame.totalCostUsd;
    logWrite("cost", entry.port.addCost(entry.cardId, entry.sessionId, delta));
  }
  const state = resultState(frame, entry);
  const next =
    state === "idle" && !entry.interrupted ? entry.held.shift() : undefined;
  const budget = frame.subtype === BUDGET_END;
  if (next === undefined) {
    dropHeld(
      entry,
      entry.interrupted
        ? "the turn was stopped"
        : budget
          ? CAP_REASON
          : "the turn failed",
    );
  }
  if (frame.isError && !entry.interrupted && !entry.limited) {
    const earlier = notices.get(entry.sessionId);
    notices.set(
      entry.sessionId,
      `${budget ? "Claude stopped at the spend cap." : `Claude could not answer: ${frame.text || frame.subtype}.`}${earlier ? ` ${earlier}` : ""}`,
    );
  }
  if (budget && entry.port.budgetEnded) {
    logWrite("budget", entry.port.budgetEnded(entry.cardId, entry.sessionId));
  }
  entry.turn = "idle";
  entry.live = newLive();
  publishActivity(activityKey(entry), null);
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
  const frame = parseStreamLine(line, entry.modelRequests);
  if (frame === null) return;
  switch (frame.kind) {
    case "control_result":
      applyModelResult(entry, frame.requestId, frame.error);
      break;
    case "init":
      if (frame.model !== null) entry.model = frame.model;
      if (frame.sessionId !== "" && entry.port.setClaudeSessionId) {
        logWrite(
          "session id",
          entry.port.setClaudeSessionId(
            entry.cardId,
            entry.sessionId,
            frame.sessionId,
          ),
        );
      }
      break;
    case "models":
      entry.models = frame.models.length > 0 ? frame.models : null;
      if (entry.models !== null && entry.accountId !== undefined) {
        accountModels.set(entry.accountId, entry.models);
      }
      break;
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
      if (pending.view.kind === "permission")
        permissionWait(entry, pending.view.toolName);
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
    case "usage":
      if (entry.turn === "running") {
        entry.port.usage?.(entry.cardId, entry.sessionId, frame);
        if (frame.from === "delta") {
          entry.live.tokens += frame.usage.output_tokens ?? 0;
          publishLive(entry);
        }
      }
      break;
    case "block_start":
    case "block_delta":
    case "block_stop":
    case "tool_result":
      if (entry.turn === "running") applyLive(entry, frame);
      break;
    case "result":
      endTurn(entry, frame);
      break;
  }
}

/**
 * Apply the CLI answer to a `set_model` request, keeping the old model with a notice on an error.
 */
function applyModelResult(
  entry: LiveStream,
  requestId: string,
  error: string | null,
): void {
  const model = entry.modelRequests.get(requestId);
  if (model === undefined) return;
  entry.modelRequests.delete(requestId);
  if (error !== null) {
    notices.set(
      entry.sessionId,
      `Claude did not switch the model to ${model}: ${error}.`,
    );
    return;
  }
  entry.model = model;
  logWrite(
    "model",
    entry.port.setModelChoice(entry.cardId, entry.sessionId, { model }),
  );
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
  const midTurn = entry.turn === "running" || entry.requests.size > 0;
  entry.requests.clear();
  permissionWait(entry, null);
  publishActivity(activityKey(entry), null);
  if (entry.stopping) return;
  const how =
    exit.error !== undefined
      ? "could not start"
      : `exited (${exit.signal ?? `code ${String(exit.code)}`})`;
  const lost =
    entry.held.length > 0 ? ` ${unsentText(entry.held.length)}.` : "";
  keepUnsent(entry.sessionId, entry.held);
  entry.held = [];
  const unanswered =
    entry.current === null
      ? ""
      : ` Your last message got no answer: "${preview(entry.current)}".`;
  const exitNotice = `Claude ${how}.${unanswered}${lost} Send a message to start it again.`;
  notices.set(entry.sessionId, exitNotice);
  exitNotices.set(entry.sessionId, exitNotice);
  if (entry.port.exited) {
    logWrite(
      "exit",
      entry.port.exited(entry.cardId, entry.sessionId, midTurn, how),
    );
  }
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
  if (shuttingDown) throw new ConflictError("session-busy");
  if (streams.has(sessionId)) throw new ConflictError("stream-running");
  const session = findSession(cardId, sessionId);
  const entry: LiveStream = {
    cardId,
    sessionId,
    accountId: launch.accountId,
    port: portOf(sessionId),
    proc: spawnClaudeStream(
      launch.argv,
      { cwd: launch.cwd, env: launch.env },
      (line) => onLine(entry, line),
    ),
    turn: "idle",
    held: [],
    modelRequests: new Map(),
    requests: new Map(),
    interrupted: false,
    limited: false,
    stopping: false,
    lastTotalCost: resumed ? (session?.cost ?? 0) : 0,
    models: null,
    model: session?.modelChoice?.model ?? null,
    effort: session?.modelChoice?.effort ?? null,
    current: null,
    live: newLive(),
  };
  void entry.proc.exited.then((exit) => onExit(entry, exit));
  streams.set(sessionId, entry);
  notices.delete(sessionId);
  exitNotices.delete(sessionId);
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
 * The hold is bounded by count and by summed text and image data length, because a held message can
 * carry images.
 */
function writeMessage(
  entry: LiveStream,
  content: UserContent,
): "sent" | "queued" {
  if (entry.turn === "running") {
    if (
      entry.held.length >= HELD_MAX ||
      [...entry.held, content].reduce((sum, c) => sum + contentSize(c), 0) >
        HELD_BYTES_MAX
    )
      throw new ConflictError("queue-full");
    entry.held.push(content);
    return "queued";
  }
  entry.turn = "running";
  entry.live = newLive();
  publishLive(entry);
  entry.current = textParts(content).join(" ");
  notices.delete(entry.sessionId);
  setState(entry, "working");
  entry.proc.write(userMessageLine(content));
  return "sent";
}

/** The summed length of a message's text and base64 image data. */
function contentSize(content: UserContent): number {
  if (typeof content === "string") return content.length;
  return content.reduce(
    (sum, b) =>
      sum + (b.type === "text" ? b.text.length : b.source.data.length),
    0,
  );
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
      const launch = await portOf(sessionId).launch(
        cardId,
        sessionId,
        resumeId,
      );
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
  if (
    shuttingDown ||
    stoppingIds.has(sessionId) ||
    portOf(sessionId).isStarting(cardId)
  ) {
    throw new ConflictError("session-busy");
  }
}

/**
 * Send a user message, starting the child on the stored conversation when none runs.
 *
 * @remarks Refused while an open terminal holds the conversation, since two writers would split it.
 * A message Dispatch writes passes `fromSystem`, which keeps the unsent text of the chat.
 */
export async function sendStream(
  cardId: string,
  sessionId: string,
  content: UserContent,
  fromSystem = false,
): Promise<"sent" | "queued"> {
  const session = findSession(cardId, sessionId);
  if (!session) throw new NotFoundError("unknown-session");
  if (session.terminal) throw new ConflictError("terminal-open");
  assertSettled(cardId, sessionId);
  const entry =
    streams.get(sessionId) ??
    (await ensureStream(cardId, sessionId, session.claudeSessionId));
  assertSettled(cardId, sessionId);
  const outcome = writeMessage(entry, content);
  if (!fromSystem) unsent.delete(sessionId);
  return outcome;
}

/**
 * Persist a model or effort choice and apply it to the live child, if one runs.
 *
 * @remarks The CLI has no effort control request (`set_effort` is unsupported), so an effort
 * change goes as its own `/effort` turn. A model sent as `set_model` is kept and persisted only when
 * the CLI answers success. With no child the choice applies at the next spawn.
 */
export async function setStreamModel(
  cardId: string,
  sessionId: string,
  choice: SessionModelChoice,
): Promise<void> {
  const session = findSession(cardId, sessionId);
  if (!session) throw new NotFoundError("unknown-session");
  assertSettled(cardId, sessionId);
  if (streamBusy(sessionId) || launching.has(sessionId)) {
    throw new ConflictError("turn-running");
  }
  const entry = streams.get(sessionId);
  let persist = choice;
  if (entry?.cardId === cardId) {
    if (choice.model !== undefined && choice.model !== entry.model) {
      const requestId = `dispatch-${++controlSeq}`;
      entry.modelRequests.set(requestId, choice.model);
      entry.proc.write(setModelLine(requestId, choice.model));
      persist = choice.effort === undefined ? {} : { effort: choice.effort };
    }
    if (choice.effort !== undefined) {
      writeMessage(entry, `/effort ${choice.effort}`);
      entry.effort = choice.effort;
    }
  }
  if (Object.keys(persist).length > 0)
    await portOf(sessionId).setModelChoice(cardId, sessionId, persist);
}

/** The model list the live child reported and its current model and effort; undefined with no child. */
export function streamModelState(
  sessionId: string,
): StreamModelState | undefined {
  const entry = streams.get(sessionId);
  return entry
    ? { models: entry.models, model: entry.model, effort: entry.effort }
    : undefined;
}

/**
 * The model list the last stream child on an account reported, or undefined when none ran on it.
 *
 * @remarks Keyed by the account the child was spawned on, because a move writes the new account
 * to the session before the old child stops.
 */
export function accountModelList(
  accountId: string,
): SessionModelOption[] | undefined {
  return accountModels.get(accountId);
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

/**
 * The chat view of a session's stream.
 *
 * @remarks While no process runs, the owner's `endedNotice` replaces the exit notice only, because
 * that notice asks for a send to resume a turn the owner already failed, as a review does with its
 * run. A later notice, such as a cap stop, stays.
 */
export function streamStatus(cardId: string, sessionId: string): StreamStatus {
  const session = findSession(cardId, sessionId);
  const entry = streams.get(sessionId);
  const stored = notices.get(sessionId);
  const notice =
    entry === undefined &&
    stored !== undefined &&
    stored === exitNotices.get(sessionId)
      ? (session?.endedNotice ?? stored)
      : stored;
  return {
    alive: entry !== undefined,
    turn: entry?.turn ?? "idle",
    queued: entry?.held.length ?? 0,
    requests: entry ? [...entry.requests.values()].map((p) => p.view) : [],
    terminal: session?.terminal ?? false,
    notice:
      notice === undefined
        ? session?.turnLost
          ? TURN_LOST_NOTICE
          : null
        : notice,
    unsent: unsent.get(sessionId) ?? null,
  };
}

/** The account the live child of a session was launched on, or undefined with no child. */
export function streamAccountId(sessionId: string): string | undefined {
  return streams.get(sessionId)?.accountId;
}

/** True while the child of a session is being started. */
export function streamLaunching(sessionId: string): boolean {
  return launching.has(sessionId);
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

/**
 * Deny open requests, end stdin, then SIGTERM and SIGKILL; resolves once the child exited.
 *
 * @remarks A stop with a reason also drops the message the turn runs on, because the caller stops
 * the child before Claude answers it, as the spend cap does right after a held message was written.
 */
export async function stopStream(
  sessionId: string,
  why?: string,
): Promise<void> {
  stoppingIds.add(sessionId);
  try {
    const entry =
      streams.get(sessionId) ??
      (await launching.get(sessionId)?.catch(() => undefined));
    if (!entry) return;
    entry.stopping = true;
    if (why !== undefined && entry.current !== null) {
      entry.held.unshift(entry.current);
      entry.current = null;
    }
    dropHeld(entry, why ?? "the session stopped");
    for (const pending of entry.requests.values()) {
      const line = answerLine(pending, { choice: "deny", message: STOP_DENY });
      if (line !== null) entry.proc.write(line);
    }
    entry.requests.clear();
    permissionWait(entry, null);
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
