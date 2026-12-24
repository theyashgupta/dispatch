import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import {
  backgroundTurn,
  withTurnAdmission,
} from "../../modules/updates/index.js";
import { redactStderr } from "../../shared/utils/index.js";
import { hash } from "node:crypto";
import {
  TURN_LOST_NOTICE,
  type StreamAnswer,
  type StreamStatus,
} from "../../../shared/stream-session.js";
import type {
  SessionModelChoice,
  SessionModelOption,
} from "../../../shared/session-model.js";
import type { SessionActivity } from "../../../shared/session-activity.js";
import type { SupervisorState } from "../../../shared/types.js";
import {
  NO_SESSION_PROVIDER_ID,
  getProvider,
  readContextWindow,
  readAssistantModel,
  foldStreamActivity,
  liveActivityItems,
  newLiveTurn,
  createSessionProvider,
  requestState,
  resultState,
  toPendingRequest,
  turnCost,
  type PendingRequest,
  type StreamFrame,
  type UserContent,
  type ProviderSession,
  type TurnEvent,
  type TurnOptions,
  type LiveTurn,
  type StreamExit,
} from "../../modules/providers/index.js";
import {
  streamAnswer,
  publishActiveActivity,
  publishActivity,
} from "../../shared/session-activity.js";
import {
  closePermissionWait,
  settleCard,
  openPermissionWait,
} from "../../modules/card-status/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  ConflictError,
  InternalError,
  NotFoundError,
} from "../../shared/errors/index.js";
import {
  permissionAccountLabel,
  canonicalAccountId,
  waitForRenewal,
  holdClaudeLogin,
} from "./claude-accounts.js";
import { locateTranscript } from "./session-transcript.js";
import { cardLocked } from "./card-lock.js";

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
  provider: string;
  claudeAccountId?: string;
  contextMax?: number;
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
  startingMessage?(ownerId: string): string | undefined;
  setState(
    ownerId: string,
    sessionId: string,
    state: SupervisorState,
    interrupted?: boolean,
  ): Promise<unknown>;
  addCost(
    ownerId: string,
    sessionId: string,
    delta: number,
    contextMax?: number,
  ): Promise<unknown>;
  setContextMax(
    ownerId: string,
    sessionId: string,
    contextMax: number,
  ): Promise<unknown>;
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
    event: Extract<TurnEvent, { type: "usage" }>,
  ): void;
  exited?(
    ownerId: string,
    sessionId: string,
    midTurn: boolean,
    how: string,
  ): Promise<unknown>;
  launch: StreamLauncher;
}

interface HeldMessage {
  content: UserContent;
  typed: string | null;
  files: StreamInterrupt["files"];
}

export interface StreamInterrupt {
  turnText: string | null;
  files: {
    text: string;
    images: string[];
    imageBytes: number;
    path: string | null;
    offset: number;
  } | null;
  dropped: string[];
  skippedUploads: number;
}

interface LiveStream {
  permissionPolicy: TurnOptions["permissionPolicy"];
  spawnedAt: number;
  sawLine: boolean;
  cwd: string;
  account: string;
  cardId: string;
  sessionId: string;
  accountId: string | undefined;
  port: StreamOwnerPort;
  child: ProviderSession;
  turn: "idle" | "running";
  answerStream: ReturnType<typeof streamAnswer>;
  messageIds: Set<string>;
  held: HeldMessage[];
  turnText: string | null;
  files: StreamInterrupt["files"];
  requests: Map<string, PendingRequest>;
  interrupted: boolean;
  limited: boolean;
  firstRejectionAt?: number;
  workedAfterRejection?: boolean;
  endedOnLine: boolean;
  pendingEffort?: string;
  stopping: boolean;
  lastTotalCost: number;
  contextMax?: number;
  assistantModel?: string;
  models: SessionModelOption[] | null;
  model: string | null;
  effort: string | null;
  current: string | null;
  live: LiveTurn;
}

export interface StreamModelState {
  models: SessionModelOption[] | null;
  model: string | null;
  effort: string | null;
}

/** No data is behind 60 seconds. A result that never comes must not hold the move. */
const LIMIT_RESULT_WAIT_MS = 60_000;

const HELD_MAX = 10;
const HELD_BYTES_MAX = 20 * 1024 * 1024;
const STOP_DENY = "Dispatch stopped this session.";
const BUDGET_END = "error_max_budget_usd";
export const CAP_REASON = "the spend cap was reached";

const streams = new Map<string, LiveStream>();
export function streamOwnsLogin(id: string): boolean {
  for (const entry of streams.values()) {
    if (
      !entry.sessionId.startsWith("review:") &&
      canonicalAccountId(entry.accountId) === id
    )
      return true;
  }
  return false;
}

const launching = new Map<string, Promise<LiveStream>>();
const notices = new Map<string, string>();
const exitNotices = new Map<string, string>();
const unsent = new Map<string, string>();
const accountModels = new Map<string, SessionModelOption[]>();
const stoppingIds = new Set<string>();
let shuttingDown = false;
let launcher: StreamLauncher | null = null;

export function setStreamLauncher(fn: StreamLauncher): void {
  launcher = fn;
}

type CardTurnEnd = (cardId: string, sessionId: string) => void;
let cardTurnEnd: CardTurnEnd = () => undefined;

/**
 * Register the step that runs after a card session is stored in a state other than `working`.
 *
 * @remarks The account move registers here, because an import of it would close a cycle.
 */
export function setCardTurnEnd(listener: CardTurnEnd): void {
  cardTurnEnd = listener;
}

const cardPort: StreamOwnerPort = {
  find(cardId, sessionId) {
    const s = store.getCard(cardId)?.sessions?.find((x) => x.id === sessionId);
    return (
      s && {
        provider: sessionProvider(s),
        cost: s.cost,
        claudeAccountId: s.claudeAccountId,
        contextMax: s.contextMax,
        modelChoice: s.modelChoice,
        claudeSessionId: agentSessionId(s),
        terminal: s.tmuxSession != null,
        turnLost: s.stateReason === "turn_lost",
      }
    );
  },
  isStarting: (cardId) => store.isStarting(cardId) || cardLocked(cardId),
  async setState(cardId, sessionId, state, interrupted) {
    await store.setSessionStateIfSession(cardId, sessionId, state);
    if (interrupted && state === "idle")
      await settleCard(cardId, "Turn interrupted", "user");
    if (state !== "working") cardTurnEnd(cardId, sessionId);
  },
  addCost: (cardId, sessionId, delta, contextMax) =>
    store.addSessionCost(cardId, sessionId, delta, contextMax),
  setContextMax: (cardId, sessionId, contextMax) =>
    store.setSessionContextMax(cardId, sessionId, contextMax),
  setModelChoice: (cardId, sessionId, choice) =>
    store.setSessionModelChoice(cardId, sessionId, choice),
  setClaudeSessionId: (cardId, sessionId, claudeSessionId) =>
    store.setClaudeSessionId(cardId, sessionId, claudeSessionId),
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
 * @remarks The port is picked by session id, because `stopStream` and `streamBusy` get only
 * the session id. A card session id is a UUID with no colon, so it always maps to the card
 * port.
 */
export function setStreamOwner(prefix: string, port: StreamOwnerPort): void {
  ports.set(prefix, port);
}

function portOf(sessionId: string): StreamOwnerPort {
  const colon = sessionId.indexOf(":");
  return (colon > 0 && ports.get(sessionId.slice(0, colon))) || cardPort;
}

/** Chat and review sessions have their own transcript keys, while card sessions share one. */
function publishStreamActivity(
  { cardId, sessionId }: LiveStream,
  activity: SessionActivity | null,
): void {
  if (sessionId.includes(":")) {
    publishActivity(sessionId, activity);
    return;
  }
  publishActiveActivity(
    cardId,
    sessionId,
    store.getCard(cardId)?.activeSessionId,
    activity,
  );
}

function publishLive(entry: LiveStream): void {
  publishStreamActivity(entry, {
    items: liveActivityItems(entry.live),
    at: new Date().toISOString(),
  });
}

function logWrite(what: string, write: Promise<unknown>): void {
  void write.catch((err: unknown) =>
    console.warn(`[stream] ${what} write failed: ${(err as Error).message}`),
  );
}

/** Write a session state in frame order. A failed write is logged, never thrown. */
function setState(entry: LiveStream, state: SupervisorState): void {
  logWrite(
    "state",
    entry.port.setState(
      entry.cardId,
      entry.sessionId,
      state,
      entry.interrupted,
    ),
  );
}

function findSession(
  cardId: string,
  sessionId: string,
): StreamRecord | undefined {
  return portOf(sessionId).find(cardId, sessionId);
}

function permissionWait(entry: LiveStream, toolName: string | null): void {
  if (entry.port.permissionWait) {
    logWrite(
      "permission wait",
      entry.port.permissionWait(entry.cardId, entry.sessionId, toolName),
    );
  }
}

function syncRequestState(entry: LiveStream): void {
  const [first] = entry.requests.values();
  if (![...entry.requests.values()].some((r) => r.view.kind === "permission"))
    permissionWait(entry, null);
  if (first) setState(entry, requestState(first.view.kind));
  else if (entry.turn === "running") setState(entry, "working");
}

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
 * @remarks The text stays until the person sends a message, so a relaunch or a system message
 * such as Continue does not clear it before the chat reads it.
 */
function keepUnsent(sessionId: string, dropped: UserContent[]): void {
  const text = dropped.flatMap(textParts).join("\n\n");
  if (text === "") return;
  const earlier = unsent.get(sessionId);
  unsent.set(sessionId, earlier ? `${earlier}\n\n${text}` : text);
}

function unsentText(count: number): string {
  return count === 1
    ? "1 queued message was not sent"
    : `${String(count)} queued messages were not sent`;
}

const STOP_REASON = "the turn was stopped";

/**
 * Keep only the queued messages the composer can restore and report the rest.
 *
 * @remarks The composer retains files for the last send only. An empty string restores those
 * files only when there is no other text to return.
 */
function dropHeld(
  entry: LiveStream,
  why: string,
  keep = true,
): Pick<StreamInterrupt, "dropped" | "skippedUploads"> {
  const held = entry.held;
  entry.held = [];
  if (keep) {
    if (held.length) {
      notices.set(entry.sessionId, `${unsentText(held.length)}: ${why}.`);
      keepUnsent(
        entry.sessionId,
        held.map((h) => h.content),
      );
    }
    return { dropped: [], skippedUploads: 0 };
  }
  const dropped: string[] = [];
  let skippedUploads = 0;
  for (const { typed } of held) {
    if (typed === "") skippedUploads++;
    else if (typed !== null) dropped.push(typed);
  }
  if (!dropped.length && held.at(-1)?.typed === "") {
    dropped.push("");
    skippedUploads--;
  }
  if (skippedUploads)
    notices.set(entry.sessionId, `${unsentText(skippedUploads)}: ${why}.`);
  return { dropped, skippedUploads };
}

/** The active turn can return text after the queue was dropped, displacing its last upload. */
export function streamRestoreText(
  sessionId: string,
  stop: StreamInterrupt,
  first: string | null,
): string | null {
  if (!stop.dropped.length) return first;
  if (!first) return stop.dropped.join("\n");
  if (stop.dropped[0] === "") {
    notices.set(
      sessionId,
      `${unsentText(stop.skippedUploads + 1)}: ${STOP_REASON}.`,
    );
    return first;
  }
  return [first, ...stop.dropped].join("\n");
}

/**
 * End the turn a provider result closes, then write the next held message after a clean turn.
 *
 * @remarks A turn that was interrupted, failed or hit a limit drops the held messages with a
 * notice, because the user stopped it or the next turn would fail the same way.
 */
function endTurn(
  entry: LiveStream,
  frame: Omit<Extract<StreamFrame, { kind: "result" }>, "kind">,
  contextMax: number | null,
): void {
  entry.requests.clear();
  permissionWait(entry, null);
  entry.contextMax = contextMax ?? entry.contextMax;
  let costWrite: Promise<unknown> | undefined;
  if (frame.totalCostUsd !== null) {
    const delta = turnCost(entry.lastTotalCost, frame.totalCostUsd);
    entry.lastTotalCost = frame.totalCostUsd;
    costWrite = entry.port.addCost(
      entry.cardId,
      entry.sessionId,
      delta,
      entry.contextMax,
    );
    logWrite("cost", costWrite);
  } else if (contextMax !== null) {
    logWrite(
      "context window",
      entry.port.setContextMax(entry.cardId, entry.sessionId, contextMax),
    );
  }
  const state = resultState(frame, entry);
  const next =
    state === "idle" && !entry.interrupted ? entry.held.shift() : undefined;
  const budget = frame.subtype === BUDGET_END;
  if (next === undefined) {
    dropHeld(
      entry,
      entry.interrupted ? STOP_REASON : budget ? CAP_REASON : "the turn failed",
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
    const endBudget = entry.port.budgetEnded.bind(
      entry.port,
      entry.cardId,
      entry.sessionId,
    );
    logWrite(
      "budget",
      costWrite ? costWrite.then(endBudget, endBudget) : endBudget(),
    );
  }
  entry.turn = "idle";
  entry.live = newLiveTurn();
  publishStreamActivity(entry, null);
  entry.current = null;
  if (next === undefined) setState(entry, state);
  else writeMessage(entry, next.content, next.typed, next.files);
  entry.interrupted = false;
  entry.limited = false;
  entry.firstRejectionAt = undefined;
  entry.workedAfterRejection = false;
}

function onEvent(entry: LiveStream, event: TurnEvent): void {
  if (entry.stopping || streams.get(entry.sessionId) !== entry) return;
  if (event.type === "turn.ended" && event.code !== undefined) {
    entry.endedOnLine = true;
    const isError = event.status !== "completed";
    if (event.settlesEffort && entry.pendingEffort !== undefined) {
      if (!isError) entry.effort = entry.pendingEffort;
      entry.pendingEffort = undefined;
    }
    return endTurn(
      entry,
      {
        subtype: event.code,
        isError,
        totalCostUsd: event.costTotalUsd ?? null,
        text: event.failure?.message ?? "",
      },
      event.contextMax ?? null,
    );
  }
  if (event.type === "chat") {
    if ("id" in event) {
      const { id } = event;
      if (id === "" || entry.messageIds.has(id)) return;
      entry.messageIds.add(id);
      if (entry.turn === "idle") beginTurn(entry, null, null, null);
      entry.answerStream.start(id);
    } else if (entry.turn === "running") {
      entry.answerStream.append(event.text, event.index);
    }
    return;
  }
  if (event.type === "usage") {
    if (entry.turn === "running") {
      entry.port.usage?.(entry.cardId, entry.sessionId, event);
      if (event.from === "delta") {
        entry.live.tokens += event.usage.output_tokens ?? 0;
        publishLive(entry);
      }
    }
    return;
  }
  if (event.type === "request.opened") {
    if (event.requestId === "") {
      notices.set(
        entry.sessionId,
        "Claude sent an approval request without an id. Dispatch could not show it.",
      );
      return;
    }
    const pending = toPendingRequest({ kind: "request", ...event }, event.at);
    if (
      entry.firstRejectionAt !== undefined &&
      !entry.requests.has(pending.view.id)
    )
      entry.workedAfterRejection = true;
    entry.requests.set(pending.view.id, pending);
    setState(entry, requestState(pending.view.kind));
    if (pending.view.kind === "permission")
      permissionWait(entry, pending.view.toolName);
    return;
  }
  if (event.type === "request.resolved") {
    if (entry.requests.delete(event.requestId)) syncRequestState(entry);
    return;
  }
  if (event.type !== "session") return;
  if (event.model != null) entry.model = event.model;
  if (event.nativeId && entry.port.setClaudeSessionId) {
    logWrite(
      "session id",
      entry.port.setClaudeSessionId(
        entry.cardId,
        entry.sessionId,
        event.nativeId,
      ),
    );
  }
  if (event.models !== undefined) {
    entry.models = event.models.length > 0 ? event.models : null;
    if (entry.models !== null && entry.accountId !== undefined) {
      accountModels.set(entry.accountId, entry.models);
    }
  }
  if (event.refusedRequest !== undefined) {
    notices.set(
      entry.sessionId,
      `Claude sent a request Dispatch does not handle (${event.refusedRequest.slice(0, 40)}). Dispatch refused it.`,
    );
  }
}

/** A subagent message without usage can arrive as an unclassified frame. */
function startsModelOutput(line: string, frame: StreamFrame): boolean {
  if (frame.kind === "block_start") return true;
  if (!line.includes('"message"')) return false;
  type Message = { model?: string };
  const row = JSON.parse(line) as {
    type?: string;
    message?: Message;
    event?: { type?: string; message?: Message };
  };
  const message =
    row.type === "assistant"
      ? row.message
      : row.type === "stream_event" && row.event?.type === "message_start"
        ? row.event.message
        : undefined;
  return message != null && message.model !== "<synthetic>";
}

/**
 * Apply one stdout line of the child to the registry and the session state.
 *
 * @remarks Lines after a stop or exit are dropped. The caller of the stop owns the state, and an
 * exit can fire before readline drains the last lines.
 */
function onLine(
  entry: LiveStream,
  line: string,
  frame: StreamFrame | null,
): void {
  if (entry.stopping || streams.get(entry.sessionId) !== entry) return;
  const ended = entry.endedOnLine;
  entry.endedOnLine = false;
  entry.sawLine = true;
  entry.assistantModel = readAssistantModel(line) ?? entry.assistantModel;
  if (frame === null) return;
  if (
    entry.firstRejectionAt !== undefined &&
    !entry.workedAfterRejection &&
    startsModelOutput(line, frame)
  )
    entry.workedAfterRejection = true;
  switch (frame.kind) {
    case "rate_limit":
      if (frame.status === "rejected") {
        if (entry.port === cardPort && entry.turn === "running")
          entry.firstRejectionAt ??= Date.now();
        entry.limited = true;
        setState(entry, "usage_limit_wait");
      }
      break;
    case "block_start":
    case "block_delta":
    case "block_stop":
    case "tool_result":
      if (entry.turn === "running") {
        foldStreamActivity(entry.live, frame, new Date());
        publishLive(entry);
      }
      break;
    case "result":
      if (!ended)
        endTurn(entry, frame, readContextWindow(line, entry.assistantModel));
      break;
  }
}

function applyModelResult(
  entry: LiveStream,
  model: string,
  error: string | null,
): void {
  if (entry.stopping) return;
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

function preview(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 200 ? `${line.slice(0, 200)}...` : line;
}

/**
 * Drop a child that exited. An exit nobody asked for sets `idle` and a notice.
 *
 * @remarks The entry leaves the registry here, before `stopStream` resolves, so a send right
 * after a stop starts a new process instead of writing to the dead one.
 */
function onExit(entry: LiveStream, exit: StreamExit): void {
  if (streams.get(entry.sessionId) === entry) streams.delete(entry.sessionId);
  entry.answerStream.stop();
  const midTurn = entry.turn === "running" || entry.requests.size > 0;
  entry.requests.clear();
  permissionWait(entry, null);
  publishStreamActivity(entry, null);
  if (entry.stopping) return;
  const tail = exit.stderr ?? "";
  const diagnostic =
    entry.current && entry.current.length <= tail.length
      ? tail.replaceAll(entry.current, "<message>")
      : tail;
  const lines = diagnostic.split(/\r\n|[\r\n\u2028\u2029]/);
  const elapsed = Math.round(performance.now() - entry.spawnedAt);
  const model = redactStderr(entry.model ?? "default", "").replace(/\s+/g, " ");
  const account = entry.accountId?.slice(0, 8) ?? "none";
  console.warn(
    `[stream] Claude exit code=${String(exit.code)} signal=${String(exit.signal)} model=${model} account=${account} ms=${elapsed} beforeFirstFrame=${String(!entry.sawLine)} stderr=${lines.join(" | ")}`,
  );
  const reason = lines
    .map((line) => line.trim())
    .filter(Boolean)
    .at(-1)
    ?.slice(0, 160);
  const status =
    exit.error !== undefined
      ? "could not start"
      : `exited (${exit.signal ?? `code ${String(exit.code)}`})`;
  const how = reason ? `${status}: ${reason}` : status;
  const lost =
    entry.held.length > 0 ? ` ${unsentText(entry.held.length)}.` : "";
  keepUnsent(
    entry.sessionId,
    entry.held.map((h) => h.content),
  );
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
async function spawnLive(
  cardId: string,
  sessionId: string,
  launch: StreamLaunch,
  resumed = false,
): Promise<LiveStream> {
  const session = findSession(cardId, sessionId);
  const account = await permissionAccountLabel(
    launch.accountId ?? session?.claudeAccountId,
  );
  const id = canonicalAccountId(launch.accountId ?? session?.claudeAccountId);
  const review = sessionId.startsWith("review:");
  const release = review ? undefined : holdClaudeLogin(id);
  try {
    if (!review) await waitForRenewal(id);
    if (shuttingDown) throw new ConflictError("session-busy");
    if (streams.has(sessionId)) throw new ConflictError("stream-running");
    const providerId = session ? session.provider : NO_SESSION_PROVIDER_ID;
    const state: Omit<LiveStream, "child"> = {
      model: session?.modelChoice?.model ?? null,
      effort: session?.modelChoice?.effort ?? null,
      permissionPolicy: launch.argv,
      cardId,
      sessionId,
      accountId: launch.accountId,
      cwd: launch.cwd,
      account,
      port: portOf(sessionId),
      spawnedAt: performance.now(),
      sawLine: false,
      turn: "idle",
      answerStream: streamAnswer(sessionId),
      messageIds: new Set(),
      held: [],
      turnText: null,
      files: null,
      requests: new Map(),
      interrupted: false,
      limited: false,
      endedOnLine: false,
      stopping: false,
      lastTotalCost: resumed ? (session?.cost ?? 0) : 0,
      models: null,
      current: null,
      live: newLiveTurn(),
    };
    let entry!: LiveStream;
    const opening = createSessionProvider(getProvider(providerId)).open({
      ...launch,
      sessionId,
      turn: () => ({
        model: entry.model,
        effort: entry.effort,
        permissionPolicy: entry.permissionPolicy,
      }),
      nativeId: session?.claudeSessionId,
      lookup: (id) => entry.requests.get(id),
      onEvent: (event) => onEvent(entry, event),
      onLine: (line, frame) => onLine(entry, line, frame),
      onExit: (exit) => onExit(entry, exit),
      onModel: (model, error) => applyModelResult(entry, model, error),
      onEffort: (message, effort) => {
        entry.pendingEffort = effort;
        notices.delete(sessionId);
        beginTurn(entry, null, null, message);
      },
      onAnswered: (id) => {
        entry.requests.delete(id);
        if (!entry.stopping) syncRequestState(entry);
      },
      onOpen(child) {
        entry = { ...state, child };
        streams.set(sessionId, entry);
        exitNotices.delete(sessionId);
      },
    });
    await opening;
    return entry;
  } finally {
    release?.();
  }
}

/**
 * Match uploads by digest so a stop need not retain the image data.
 *
 * @remarks The offset protects an earlier copy of the same image if the turn writes nothing.
 */
async function sentFiles(
  providerId: string,
  key: string,
  content: UserContent,
): Promise<StreamInterrupt["files"]> {
  const text = textParts(content).join(" ");
  const data =
    typeof content === "string"
      ? []
      : content.flatMap((block) =>
          block.type === "image" ? [block.source.data] : [],
        );
  if (!data.length && !text.startsWith("Attached files: ")) return null;
  const path = (await locateTranscript(key))?.path ?? null;
  const before = path
    ? await getProvider(providerId).history.readFrom(path, 0, 0)
    : null;
  if (path && !before) return null;
  return {
    path,
    offset: before?.size ?? 0,
    text,
    images: data.map((image) => hash("sha256", image)),
    imageBytes: data.reduce((size, image) => size + image.length, 0),
  };
}

function beginTurn(
  entry: LiveStream,
  typed: string | null,
  files: StreamInterrupt["files"],
  current: string | null,
): void {
  entry.answerStream.clear();
  entry.turn = "running";
  entry.turnText = typed;
  entry.live = newLiveTurn();
  publishLive(entry);
  entry.current = current;
  entry.files = files;
  if (entry.requests.size === 0) setState(entry, "working");
}

/**
 * Write one user message, or hold it while a turn runs.
 *
 * @remarks The CLI runs a mid-turn message as its own turn after a text turn but folds it into a
 * tool turn, so Dispatch writes one message per turn to keep each `result` matched to one
 * message. The hold is bounded by count and by summed text and image data length, because a held
 * message can carry images.
 */
function writeMessage(
  entry: LiveStream,
  content: UserContent,
  typed: string | null = null,
  files: StreamInterrupt["files"] = null,
): "sent" | "queued" {
  if (entry.turn === "running") {
    if (
      entry.held.length >= HELD_MAX ||
      [...entry.held.map((h) => h.content), content].reduce(
        (sum, c) => sum + contentSize(c),
        0,
      ) > HELD_BYTES_MAX
    )
      throw new ConflictError("queue-full");
    entry.held.push({ content, typed, files });
    return "queued";
  }
  notices.delete(entry.sessionId);
  beginTurn(entry, typed, files, textParts(content).join(" "));
  logWrite("message", entry.child.send(content, turnOptions(entry)));
  return "sent";
}

function turnOptions(
  entry: LiveStream,
  choice: SessionModelChoice = {},
): TurnOptions {
  return {
    model: choice.model ?? null,
    effort: choice.effort ?? null,
    permissionPolicy: entry.permissionPolicy,
  };
}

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

export async function startStream(
  cardId: string,
  sessionId: string,
  launch: StreamLaunch,
  firstMessage: string,
): Promise<void> {
  const hold = backgroundTurn();
  if (hold) await hold;
  if (launching.has(sessionId)) throw new ConflictError("stream-running");
  const pending = spawnLive(cardId, sessionId, launch);
  launching.set(sessionId, pending);
  try {
    writeMessage(await pending, firstMessage);
  } finally {
    launching.delete(sessionId);
  }
}

/** The live child of a session, one launch at a time. */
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
 * Refuse a send while the session is being stopped, started, moved or shut down.
 *
 * @remarks Checked again after the launch await, because a stop that began during the launch
 * would otherwise kill the child right after the message was written and reported sent.
 */
function assertSettled(cardId: string, sessionId: string): void {
  if (shuttingDown || stoppingIds.has(sessionId)) {
    throw new ConflictError("session-busy");
  }
  const port = portOf(sessionId);
  if (port.isStarting(cardId)) {
    const message = port.startingMessage?.(cardId);
    throw new ConflictError("session-busy", message ? { message } : undefined);
  }
}

/**
 * Send a user message, starting the child on the stored conversation when none runs.
 *
 * @remarks Refused while an open terminal holds the conversation, since two writers would
 * split it. A message Dispatch writes passes `fromSystem`, which keeps the unsent text of the
 * chat.
 */
export async function sendStream(
  cardId: string,
  sessionId: string,
  content: UserContent,
  fromSystem = false,
  typed: string | null = null,
): Promise<"sent" | "queued"> {
  return withTurnAdmission(async () => {
    const session = findSession(cardId, sessionId);
    if (!session) throw new NotFoundError("unknown-session");
    if (session.terminal) throw new ConflictError("terminal-open");
    assertSettled(cardId, sessionId);
    let files: StreamInterrupt["files"] = null;
    if (!fromSystem && typed === "") {
      files = await sentFiles(
        session.provider,
        portOf(sessionId) === cardPort ? cardId : sessionId,
        content,
      );
      if (!findSession(cardId, sessionId)) {
        throw new NotFoundError("unknown-session");
      }
      assertSettled(cardId, sessionId);
    }
    const entry =
      streams.get(sessionId) ??
      (await ensureStream(cardId, sessionId, agentSessionId(session)));
    assertSettled(cardId, sessionId);
    const outcome = writeMessage(
      entry,
      content,
      fromSystem ? null : typed,
      files,
    );
    if (!fromSystem) unsent.delete(sessionId);
    return outcome;
  }, fromSystem);
}

/**
 * Persist a model or effort choice and apply it to the live child, if one runs.
 *
 * @remarks The CLI has no effort control request (`set_effort` is unsupported), so an effort
 * change goes as its own `/effort` turn. A model sent as `set_model` is kept and persisted only
 * when the CLI answers success. With no child the choice applies at the next spawn.
 */
export async function setStreamModel(
  cardId: string,
  sessionId: string,
  choice: SessionModelChoice,
): Promise<void> {
  const session = findSession(cardId, sessionId);
  if (!session) throw new NotFoundError("unknown-session");
  assertSettled(cardId, sessionId);
  if (streamBusy(sessionId)) throw new ConflictError("turn-running");
  const entry = streams.get(sessionId);
  let persist = choice;
  if (entry?.cardId === cardId) {
    if (choice.model !== undefined && choice.model !== entry.model) {
      persist = choice.effort === undefined ? {} : { effort: choice.effort };
    }
    void entry.child
      .configure(turnOptions(entry, choice))
      .catch(() => undefined);
    if (choice.effort !== undefined) entry.effort = choice.effort;
  }
  if (Object.keys(persist).length > 0)
    await portOf(sessionId).setModelChoice(cardId, sessionId, persist);
}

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
 * @remarks Keyed by the account the child was spawned on, because a move writes the new
 * account to the session before the old child stops.
 */
export function accountModelList(
  accountId: string,
): SessionModelOption[] | undefined {
  return accountModels.get(accountId);
}

/**
 * Interrupt the running turn.
 *
 * @remarks The CLI cancels its open requests itself and ends the turn with an error `result`,
 * which maps to `idle` because the turn is marked interrupted.
 */
export function interruptStream(
  cardId: string,
  sessionId: string,
): Promise<boolean> {
  return settle(() => interruptNow(cardId, sessionId, true) !== null);
}

/**
 * Interrupt the running turn and hand back the typed text of the turn and of the dropped queued messages.
 *
 * @remarks Resolves null when no turn runs or an interrupt was already sent for this turn, so a
 * second fast stop writes no control line. The dropped text is not kept in `unsent`. The caller
 * returns it in the interrupt result, one channel for the composer.
 */
export function interruptStreamTurn(
  cardId: string,
  sessionId: string,
): Promise<StreamInterrupt | null> {
  return settle(() => interruptNow(cardId, sessionId, false));
}

function interruptNow(
  cardId: string,
  sessionId: string,
  keep: boolean,
): StreamInterrupt | null {
  const entry = streams.get(sessionId);
  if (entry?.cardId !== cardId || entry.turn !== "running") return null;
  if (!keep && entry.interrupted) return null;
  entry.interrupted = true;
  const queue = dropHeld(entry, STOP_REASON, keep);
  void entry.child.cancel();
  settleRequests(entry);
  return { turnText: entry.turnText, files: entry.files, ...queue };
}

export function answerStream(
  cardId: string,
  sessionId: string,
  requestId: string,
  answer: StreamAnswer,
): Promise<void> {
  const entry = streams.get(sessionId);
  if (entry?.cardId !== cardId)
    return Promise.reject(new NotFoundError("unknown-request"));
  return entry.child.answer(requestId, answer);
}

/**
 * The chat view of a session's stream.
 *
 * @remarks While no process runs, the owner's `endedNotice` replaces the exit notice only,
 * because that notice asks for a send to resume a turn the owner already failed. A later
 * notice, such as a cap stop, stays.
 */
export function streamStatus(cardId: string, sessionId: string): StreamStatus {
  const session = findSession(cardId, sessionId);
  const entry = streams.get(sessionId);
  const contextMax = entry?.contextMax ?? session?.contextMax;
  const stored = notices.get(sessionId);
  const notice =
    entry === undefined &&
    stored !== undefined &&
    stored === exitNotices.get(sessionId)
      ? (session?.endedNotice ?? stored)
      : stored;
  return {
    alive: entry !== undefined,
    ...(contextMax === undefined ? {} : { contextMax }),
    turn: entry?.turn ?? "idle",
    queued: entry?.held.length ?? 0,
    requests: entry
      ? [...entry.requests.values()].map(({ view }) =>
          view.kind === "permission"
            ? { ...view, folder: entry.cwd, account: entry.account }
            : view,
        )
      : [],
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

export function streamAccountId(sessionId: string): string | undefined {
  return streams.get(sessionId)?.accountId;
}

export function streamWorkedAfterRejection(sessionId: string): boolean {
  const entry = streams.get(sessionId);
  return entry?.turn === "running" && entry.workedAfterRejection === true;
}

export function streamLimitTurn(
  sessionId: string,
): "waiting" | "expired" | undefined {
  const entry = streams.get(sessionId);
  if (
    entry?.turn !== "running" ||
    entry.workedAfterRejection ||
    entry.firstRejectionAt === undefined
  )
    return undefined;
  return Date.now() - entry.firstRejectionAt < LIMIT_RESULT_WAIT_MS
    ? "waiting"
    : "expired";
}

export function streamInterrupted(sessionId: string): boolean {
  return streams.get(sessionId)?.interrupted === true;
}

export function streamLaunching(sessionId: string): boolean {
  return launching.has(sessionId);
}

/**
 * True while a turn runs, a request is open, or the child starts or stops.
 *
 * @remarks A child is started only to take a message, so a launch counts as the start of its
 * turn.
 */
export function streamBusy(sessionId: string): boolean {
  const entry = streams.get(sessionId);
  return (
    stoppingIds.has(sessionId) ||
    launching.has(sessionId) ||
    (entry !== undefined &&
      (entry.turn === "running" || entry.requests.size > 0))
  );
}

/**
 * Deny open requests, end stdin, then SIGTERM and SIGKILL.
 *
 * @remarks A stop with a reason also drops the message the turn runs on, because the caller
 * stops the child before Claude answers it.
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
    entry.answerStream.stop();
    if (why !== undefined && entry.current !== null) {
      entry.held.unshift({
        content: entry.current,
        typed: entry.turnText,
        files: entry.files,
      });
      entry.current = null;
    }
    dropHeld(entry, why ?? "the session stopped");
    for (const pending of entry.requests.values()) {
      void entry.child
        .answer(pending.view.id, { choice: "deny", message: STOP_DENY })
        .catch(() => undefined);
    }
    entry.requests.clear();
    permissionWait(entry, null);
    await entry.child.close();
  } finally {
    stoppingIds.delete(sessionId);
  }
}

export async function stopAllStreams(): Promise<void> {
  shuttingDown = true;
  const ids = new Set([...streams.keys(), ...launching.keys()]);
  await Promise.all([...ids].map((id) => stopStream(id)));
}

export function streamsBusy(): boolean {
  return launching.size > 0 || [...streams.keys()].some(streamBusy);
}
