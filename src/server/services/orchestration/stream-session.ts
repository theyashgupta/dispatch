import type { RewindState } from "../../../shared/transcript-events.js";
import {
  issueChatTools,
  revokeChatTools,
} from "../../modules/tool-server/index.js";
import path from "node:path";
import { setViewSweep } from "../../adapters/markers/watcher.js";
import { hasSession } from "../../shared/tmux/index.js";
import { uploadLocation } from "../../modules/chat-attachments/index.js";
import { showsQueue } from "../../../shared/chat-queue.js";
import {
  agentSessionId,
  sessionProvider,
} from "../../../shared/active-session.js";
import {
  backgroundTurn,
  withTurnAdmission,
} from "../../modules/updates/index.js";
import { redactStderr } from "../../shared/utils/index.js";
import {
  addMessage,
  endMessage,
  settleMessages,
  heldText,
  steerNotice,
  setQueuePort,
  holdMessages,
  recordStop,
  waitingRows,
  holdUnreadQueue,
  queuedCount,
  finishTracked,
  removeReturned,
  claimMessage,
  failQueue,
  HELD_MAX,
  HELD_BYTES_MAX,
  type QueueRow,
} from "../../modules/chat-queue/index.js";
import { readFileSync, lstatSync } from "node:fs";
import {
  sniffAttachment,
  SESSION_ATTACHMENT_MAX_BYTES,
} from "../../../shared/session-attachments.js";
import { hash, randomUUID } from "node:crypto";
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
  resumeAt,
  openCodexView,
  closeCodexView,
  NO_SESSION_PROVIDER_ID,
  getHistory,
  lookupProvider,
  readContextWindow,
  readAssistantModel,
  foldStreamActivity,
  liveActivityItems,
  newLiveTurn,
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
  turnStarted,
  turnEnded,
  closePermissionWait,
  settleCard,
  openPermissionWait,
} from "../../modules/card-status/index.js";
import { boardRepository as store } from "../../store/board-repository.js";
import {
  ConflictError,
  HttpError,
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
  /** A rejected kickoff can arrive before the saga moves the card to In Progress. */
  startFinished?: Promise<void>;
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
  rewind?: RewindState;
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
  setRewind?(owner: string, key: string, state: RewindState): Promise<unknown>;
  prepareQueue?(id: string, key: string): Promise<void>;
  commandRoot?(id: string): string;
  checkQueue?(owner: string, key: string, retry: boolean): void;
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
    total?: number,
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
  id: string;
  content: UserContent;
  typed: string | null;
  files: StreamInterrupt["files"];
}

export interface StreamInterrupt {
  trackedId?: string;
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
  rewind?: RewindState;
  revokeTools?: () => void;
  viewOpening?: Promise<void>;
  view?: { name: string };
  startFinished?: Promise<void>;
  provider: ReturnType<typeof lookupProvider>;
  permissionPolicy: TurnOptions["permissionPolicy"];
  spawnedAt: number;
  sawLine: boolean;
  cwd: string;
  account?: string;
  cardId: string;
  sessionId: string;
  accountId: string | undefined;
  port: StreamOwnerPort;
  child: ProviderSession;
  turn: "idle" | "running";
  answerStream: ReturnType<typeof streamAnswer>;
  messageIds: Set<string>;
  held: HeldMessage[];
  currentId: string | null;
  tracked?: { id: string; turnId?: string; accepted?: boolean };
  answered?: { id: string; turnId: string };
  heldStop?: boolean;
  deferredIdle?: boolean;
  queueReadFailed?: boolean;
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
  effortWait?: { timer: NodeJS.Timeout; end: () => void };
  autoResultSeen?: boolean;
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

const STOP_DENY = "Dispatch stopped this session.";
const BUDGET_END = "error_max_budget_usd";
const EFFORT_RESULT_WAIT_MS = 5_000;
export const CAP_REASON = "the spend cap was reached";

const streams = new Map<string, LiveStream>();
export function streamOwnsLogin(id: string): boolean {
  for (const entry of streams.values()) {
    if (
      entry.provider.id === "claude" &&
      !entry.sessionId.startsWith("review:") &&
      canonicalAccountId(entry.accountId) === id
    )
      return true;
  }
  return false;
}

const closingViews = new Map<string, Promise<void>>();
const launching = new Map<string, Promise<LiveStream>>();
const failures = new Map<string, { id: string; text: string }>();
const rewinding = new Set<string>();
const notices = new Map<string, string>();
const exitNotices = new Map<string, string>();
const accountModels = new Map<string, SessionModelOption[]>();
const stopWatches = new Map<string, boolean>();
const stoppingIds = new Set<string>();
let shuttingDown = false;
let launcher: StreamLauncher | null = null;

export function setStreamLauncher(fn: StreamLauncher): void {
  launcher = fn;
}

type CardDone = (
  cardId: string,
  sessionId: string,
  text: string,
) => Promise<void>;
let cardDone: CardDone | undefined;
export function setCardDone(listener: CardDone): void {
  cardDone = listener;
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
        rewind: s.rewind,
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
  setRewind: (owner, key, state) => store.setSessionRewind(owner, key, state),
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

/** Bootstrap supplies the move check because the move service also listens for turn ends. */
export function setCardQueuePreparation(
  prepare: NonNullable<StreamOwnerPort["prepareQueue"]>,
) {
  cardPort.prepareQueue = prepare;
}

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

export function supportsSteer(sessionId: string, provider: string) {
  return provider === "codex" && sessionId.startsWith("chat:");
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
  else {
    const deferred = entry.deferredIdle;
    entry.deferredIdle = false;
    if (entry.turn === "running") setState(entry, "working");
    else if (!entry.stopping) {
      pump(entry.cardId, entry.sessionId);
      if (deferred && entry.turn === "idle") setState(entry, "idle");
    }
  }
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
  settleMessages(
    entry.sessionId,
    held.map((h) => h.id),
    keep,
  );
  entry.held = [];
  if (keep) {
    if (held.length) {
      notices.set(entry.sessionId, `${unsentText(held.length)}: ${why}.`);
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
  if (first !== null && stop.trackedId) {
    try {
      removeReturned(stop.trackedId, sessionId);
    } catch {
      console.warn("[stream] returned message write failed");
    }
  }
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

/** Write what a result says about cost and context, and return the cost write if there is one. */
function recordUsage(
  entry: LiveStream,
  totalCostUsd: number | null,
  contextMax: number | null,
): Promise<unknown> | undefined {
  entry.contextMax = contextMax ?? entry.contextMax;
  if (totalCostUsd !== null) {
    const delta = turnCost(entry.lastTotalCost, totalCostUsd);
    entry.lastTotalCost = totalCostUsd;
    const costWrite = entry.port.addCost(
      entry.cardId,
      entry.sessionId,
      delta,
      entry.contextMax,
      totalCostUsd,
    );
    logWrite("cost", costWrite);
    return costWrite;
  }
  if (contextMax !== null) {
    logWrite(
      "context window",
      entry.port.setContextMax(entry.cardId, entry.sessionId, contextMax),
    );
  }
  return undefined;
}

function clearEffortWait(entry: LiveStream): void {
  clearTimeout(entry.effortWait?.timer);
  entry.effortWait = undefined;
}

/** End the turn now, if it is held open for the `/effort` result. */
function endEffortWait(entry: LiveStream): void {
  const wait = entry.effortWait;
  clearEffortWait(entry);
  wait?.end();
}

/**
 * Hold the turn open on an automatic result, until the next line of the child.
 *
 * @remarks The queued `/effort` command has its own result. The CLI can also answer both with one
 * result, so the turn ends after a limit when no line follows.
 */
function waitForEffortResult(
  entry: LiveStream,
  frame: Omit<Extract<StreamFrame, { kind: "result" }>, "kind">,
  contextMax: number | null,
): void {
  entry.current = null;
  entry.autoResultSeen = true;
  void recordUsage(entry, frame.totalCostUsd, contextMax);
  const timer = setTimeout(() => {
    if (streams.get(entry.sessionId) === entry) endEffortWait(entry);
  }, EFFORT_RESULT_WAIT_MS);
  timer.unref();
  entry.effortWait = {
    timer,
    end: () => endTurn(entry, { ...frame, totalCostUsd: null }, contextMax),
  };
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
  completed?: string,
): void {
  clearEffortWait(entry);
  entry.autoResultSeen = false;
  const stored = hasStoredWaiting(entry);
  const state = resultState(frame, entry);
  const budget = frame.subtype === BUDGET_END;
  const advance =
    state === "idle" &&
    (stored
      ? (!entry.interrupted || entry.heldStop) && !budget && !entry.limited
      : !entry.interrupted);
  if (!stored || !advance) entry.requests.clear();
  entry.deferredIdle = entry.requests.size > 0;
  if (!entry.requests.size) permissionWait(entry, null);
  const costWrite = recordUsage(entry, frame.totalCostUsd, contextMax);
  const handoff = stored && advance && !entry.requests.size;
  if (!handoff && completed) recordResult(completed, true);
  const candidate =
    advance && !stored && !entry.requests.size ? entry.held.at(0) : undefined;
  const previous = completed ?? entry.currentId ?? undefined;
  const claimed =
    handoff || endMessage(entry.sessionId, entry.currentId, candidate?.id);
  entry.currentId = null;
  const next = candidate && claimed ? entry.held.shift() : undefined;
  if (candidate && !claimed)
    dropHeld(entry, "Dispatch could not save the queue");
  if (!advance) {
    const why = entry.interrupted
      ? STOP_REASON
      : budget
        ? CAP_REASON
        : "the turn failed";
    dropHeld(entry, why);
    if (stored)
      recordFailure(
        entry.sessionId,
        undefined,
        entry.limited ? "usage-limit" : budget ? "cap-reached" : why,
      );
  }
  if (frame.isError && !entry.interrupted && !entry.limited) {
    const earlier = notices.get(entry.sessionId);
    notices.set(
      entry.sessionId,
      `${entry.provider.label} ${budget ? "stopped at the spend cap." : `could not answer: ${frame.text || frame.subtype}.`}${earlier ? ` ${earlier}` : ""}`,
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
  entry.heldStop = false;
  if (next) sendMessage(entry, next);
  else if (handoff) pump(entry.cardId, entry.sessionId, previous);
  if (entry.turn === "idle" && !entry.requests.size) setState(entry, state);
  entry.interrupted = false;
  entry.limited = false;
  entry.firstRejectionAt = undefined;
  entry.workedAfterRejection = false;
}

async function endCodexCardTurn(
  entry: LiveStream,
  event?: Extract<TurnEvent, { type: "turn.ended" }>,
  exitReason?: string,
) {
  const ref = { cardId: entry.cardId, sessionId: entry.sessionId };
  const text = event?.status === "completed" ? event.lastAnswer : undefined;
  const marker = await turnEnded(ref, {
    text,
    promptId: event?.turnId,
    claudeSessionId: undefined,
    tasks: undefined,
    wakes: undefined,
  });
  if (!marker) {
    await entry.startFinished;
    await settleCard(
      ref.cardId,
      event?.failure?.message ??
        exitReason ??
        "Turn ended with no known status",
    );
  } else if (marker.kind === "DONE" && text !== undefined) {
    await cardDone?.(ref.cardId, ref.sessionId, text);
  }
}

function settleRewind(entry: LiveStream, refused: boolean) {
  const state = entry.rewind;
  if (!state?.pending) return;
  entry.rewind = undefined;
  const { sessionId, cardId } = entry;
  if (refused) {
    failures.set(sessionId, { id: randomUUID(), text: entry.turnText ?? "" });
    notices.set(
      sessionId,
      entry.provider.label +
        " could not resume here. The messages are back. Check your draft and send it again.",
    );
  }
  const ranges = refused
    ? state.ranges.slice(0, state.pending.from)
    : state.ranges;
  if (entry.port.setRewind)
    logWrite(
      "rewind",
      entry.port.setRewind(cardId, sessionId, {
        ...state,
        ranges,
        pending: undefined,
      }),
    );
}

function onEvent(entry: LiveStream, event: TurnEvent): void {
  if (entry.stopping || streams.get(entry.sessionId) !== entry) return;
  if (entry.rewind && event.type === "turn.ended") {
    if (event.status === "failed") {
      if (event.code === undefined) return;
      settleRewind(entry, true);
      void stopStream(entry.sessionId).catch(() =>
        console.warn("Could not close the session."),
      );
      setState(entry, "idle");
      return;
    }
    settleRewind(entry, false);
  }
  const codexCard = entry.port === cardPort && entry.provider.id === "codex";
  if (codexCard && event.type === "turn.started") {
    if (entry.turn === "idle") beginTurn(entry, null, null, null);
    logWrite(
      "turn start",
      turnStarted(
        { cardId: entry.cardId, sessionId: entry.sessionId },
        entry.current ?? undefined,
      ),
    );
  }
  const tracked = entry.tracked;
  if (event.type === "turn.started" && event.source === "chat" && tracked)
    tracked.turnId = event.turnId;
  if (event.type === "turn.ended") {
    const cancelled =
      entry.provider.id === "codex" &&
      event.status === "cancelled" &&
      event.undelivered;
    if (event.undelivered && entry.currentId)
      recordResult(entry.currentId, false, cancelled);
    const current = tracked ?? entry.answered;
    if (current && current.turnId !== event.turnId) return;
    if (event.code === undefined) return;
    if (codexCard) {
      logWrite("turn end", endCodexCardTurn(entry, event));
      if (event.failure?.kind === "limit") entry.limited = true;
    }
    const delivered =
      !event.undelivered &&
      (entry.answered !== undefined ||
        entry.provider.id === "codex" ||
        (!entry.interrupted && event.status !== "cancelled"));
    entry.tracked = undefined;
    entry.answered = undefined;
    if (current && !delivered) recordResult(current.id, false, cancelled);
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
      delivered ? current?.id : undefined,
    );
  }
  if (event.type === "chat") {
    if ("id" in event) {
      const { id } = event;
      if (id === "" || entry.messageIds.has(id)) return;
      entry.messageIds.add(id);
      entry.autoResultSeen = false;
      if (entry.turn === "idle") beginTurn(entry, null, null, null);
      entry.answerStream.start(id);
    } else if (entry.turn === "running") {
      entry.answerStream.append(event.text, event.index);
    }
    if (
      tracked &&
      event.turnId !== undefined &&
      tracked.turnId === event.turnId &&
      !entry.interrupted
    ) {
      entry.tracked = undefined;
      entry.answered = { id: tracked.id, turnId: event.turnId };
      recordResult(tracked.id, true);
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
        `${entry.provider.label} sent an approval request without an id. Dispatch could not show it.`,
      );
      return;
    }
    const pending = toPendingRequest({ kind: "request", ...event }, event.at);
    pending.view.agent = entry.provider.label;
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
  if (event.nativeId !== undefined && entry.rewind) settleRewind(entry, false);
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
      `${entry.provider.label} sent a request Dispatch does not handle (${event.refusedRequest.slice(0, 40)}). Dispatch refused it.`,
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
  clearEffortWait(entry);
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
        if (!entry.interrupted) setState(entry, "usage_limit_wait");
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
    case "result": {
      if (ended || entry.tracked || entry.answered) break;
      const contextMax = readContextWindow(line, entry.assistantModel);
      if (
        frame.automatic &&
        entry.pendingEffort !== undefined &&
        !entry.interrupted &&
        !entry.limited
      )
        waitForEffortResult(entry, frame, contextMax);
      else endTurn(entry, frame, contextMax);
      break;
    }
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
      `${entry.provider.label} did not switch the model to ${model}: ${error}.`,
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
  if (entry.viewOpening || entry.view)
    logWrite("terminal", closeStreamView(entry));
  entry.answerStream.stop();
  const midTurn =
    (entry.turn === "running" && !entry.autoResultSeen) ||
    entry.requests.size > 0;
  entry.requests.clear();
  permissionWait(entry, null);
  publishStreamActivity(entry, null);
  if (entry.stopping) return;
  abandon(entry, "exit");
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
    `[stream] ${entry.provider.label} exit code=${String(exit.code)} signal=${String(exit.signal)} model=${model} account=${account} ms=${elapsed} beforeFirstFrame=${String(!entry.sawLine)} stderr=${lines.join(" | ")}`,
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
  endMessage(entry.sessionId, entry.currentId);
  settleMessages(
    entry.sessionId,
    entry.held.map((h) => h.id),
    true,
  );
  entry.held = [];
  const unanswered =
    entry.current === null
      ? ""
      : ` Your last message got no answer: "${preview(entry.current)}".`;
  const exitNotice = `${exit.reason ?? `${entry.provider.label} ${how}.`}${unanswered}${lost} Send a message to start it again.`;
  if (entry.rewind) settleRewind(entry, true);
  else {
    notices.set(entry.sessionId, exitNotice);
    exitNotices.set(entry.sessionId, exitNotice);
  }
  if (entry.port.exited) {
    logWrite(
      "exit",
      entry.port.exited(entry.cardId, entry.sessionId, midTurn, how),
    );
  }
  setState(entry, "idle");
  if (midTurn && entry.port === cardPort && entry.provider.id === "codex")
    logWrite(
      "turn exit",
      endCodexCardTurn(
        entry,
        undefined,
        exit.reason ?? "Codex exited during the turn.",
      ),
    );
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
  const provider = lookupProvider(session?.provider ?? NO_SESSION_PROVIDER_ID);
  const claude = provider.id === "claude";
  const accountId = claude ? launch.accountId : undefined;
  const login = accountId ?? session?.claudeAccountId;
  const account = claude ? await permissionAccountLabel(login) : undefined;
  const id =
    claude && !sessionId.startsWith("review:")
      ? canonicalAccountId(login)
      : undefined;
  const release = id === undefined ? undefined : holdClaudeLogin(id);
  let revokeTools: (() => void) | undefined;
  try {
    if (id !== undefined) await waitForRenewal(id);
    if (shuttingDown) throw new ConflictError("session-busy");
    if (streams.has(sessionId)) throw new ConflictError("stream-running");
    const state: Omit<LiveStream, "child"> = {
      rewind: session?.rewind?.pending ? session.rewind : undefined,
      model: session?.modelChoice?.model ?? null,
      effort: session?.modelChoice?.effort ?? null,
      permissionPolicy: launch.argv,
      cardId,
      sessionId,
      provider,
      accountId,
      cwd: launch.cwd,
      startFinished: launch.startFinished,
      account,
      port: portOf(sessionId),
      spawnedAt: performance.now(),
      sawLine: false,
      turn: "idle",
      answerStream: streamAnswer(sessionId),
      messageIds: new Set(),
      held: [],
      currentId: null,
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
    let current = state;
    const card =
      provider.id === "codex" && state.port === cardPort
        ? store.getCard(cardId)
        : undefined;
    const workspace =
      card?.sessions?.find((s) => s.id === sessionId)?.workspace ??
      card?.workspace;
    const tools = stoppingIds.has(sessionId)
      ? undefined
      : issueChatTools(cardId, sessionId, provider.id);
    revokeTools = tools?.revoke;
    state.revokeTools = revokeTools;
    const argv = tools?.file
      ? [...launch.argv, "--mcp-config", tools.file]
      : launch.argv;
    const opening = provider.open({
      ...(tools?.mcp && { mcp: tools.mcp }),
      ...(card && {
        cardRepos: (workspace?.repos ?? []).map((r) => path.basename(r.path)),
      }),
      cwd: launch.cwd,
      claude: claude ? { argv, env: launch.env } : undefined,
      sessionId,
      turn: () => ({
        model: current.model,
        effort: current.effort,
        permissionPolicy: current.permissionPolicy,
      }),
      nativeId:
        session?.rewind?.pending?.cursor === null
          ? undefined
          : session?.claudeSessionId,
      lookup: (id) => entry.requests.get(id),
      onEvent: (event) => onEvent(entry, event),
      onLine: (line, frame) => onLine(entry, line, frame),
      onExit: (exit) => {
        revokeTools?.();
        onExit(entry, exit);
      },
      onModel: (model, error) => {
        if (claude) applyModelResult(entry, model, error);
      },
      onEffort: (message, effort) => {
        try {
          entry.currentId = storeMessage(entry, message, null, true, []);
        } catch {
          entry.currentId = null;
          console.warn("[stream] effort message write failed");
        }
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
        current = entry;
        streams.set(sessionId, entry);
        exitNotices.delete(sessionId);
      },
    });
    const child = await opening;
    if (
      child.paginated !== undefined &&
      child.paginated !== session?.rewind?.paginated
    ) {
      await entry.port.setRewind?.(cardId, sessionId, {
        ranges: [],
        ...session?.rewind,
        paginated: child.paginated,
      });
    }
    return entry;
  } catch (error) {
    revokeTools?.();
    throw error;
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
    ? await getHistory(providerId).readFrom(path, 0, 0)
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
  failures.delete(entry.sessionId);
  entry.answerStream.clear();
  entry.turn = "running";
  entry.turnText = typed;
  entry.live = newLiveTurn();
  publishLive(entry);
  entry.current = current;
  entry.files = files;
  if (entry.requests.size === 0) setState(entry, "working");
}

function storeMessage(
  entry: LiveStream,
  content: UserContent,
  typed: string | null,
  system: boolean,
  attachments: { name: string; kind: string }[],
  continuation = false,
): string {
  const id = randomUUID();
  addMessage({
    id,
    sessionId: entry.sessionId,
    ownerId: entry.cardId,
    text: typed ?? textParts(content).join("\n\n"),
    files: attachments,
    system: system || continuation,
    clearHeld: !system && !showsQueue(entry.sessionId),
    state: entry.turn === "running" ? "waiting" : "sending",
  });
  return id;
}

function sendMessage(
  entry: LiveStream,
  { id, content, typed, files }: HeldMessage,
): void {
  entry.currentId = id;
  notices.delete(entry.sessionId);
  beginTurn(entry, typed, files, textParts(content).join(" "));
  logWrite("message", entry.child.send(content, turnOptions(entry)));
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
  system = true,
  attachments: { name: string; kind: string }[] = [],
  continuation = false,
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
  }
  const id = storeMessage(
    entry,
    content,
    typed,
    system,
    attachments,
    continuation,
  );
  const message = { id, content, typed, files };
  if (entry.turn === "running") {
    entry.held.push(message);
    return "queued";
  }
  sendMessage(entry, message);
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
      const rewind = findSession(cardId, sessionId)?.rewind;
      const pendingCut = rewind?.pending;
      const port = portOf(sessionId);
      if (pendingCut?.cursor === null) resumeId = undefined;
      else if (rewind && pendingCut && !resumeId)
        await port.setRewind?.(cardId, sessionId, {
          ...rewind,
          pending: undefined,
        });
      const launch = await port.launch(cardId, sessionId, resumeId);
      if (resumeId && pendingCut?.cursor)
        launch.argv = resumeAt(launch.argv, pendingCut.cursor);
      return spawnLive(cardId, sessionId, launch, resumeId !== undefined);
    })().finally(() => launching.delete(sessionId));
    launching.set(sessionId, pending);
  }
  return pending;
}

/** A reopened view can reuse the same tmux name while an earlier probe is still in flight. */
export async function reapStreamViews(): Promise<void> {
  for (const entry of streams.values()) {
    const view = entry.view;
    if (!view || entry.viewOpening || entry.stopping) continue;
    const alive = await hasSession("=" + view.name, { strict: true }).catch(
      () => true,
    );
    if (!alive && entry.view === view && !entry.viewOpening)
      await closeStreamView(entry);
  }
}

setViewSweep(() => reapStreamViews());

function closeStreamView(entry: LiveStream) {
  const { cardId, sessionId } = entry;
  const pending = closingViews.get(sessionId);
  if (pending) return pending;
  const closing = (async () => {
    await entry.viewOpening?.catch(() => undefined);
    if (!entry.view) return;
    await closeCodexView(sessionId);
    entry.view = undefined;
    await store.detachSessionTerminal(cardId, sessionId);
  })().finally(() => closingViews.delete(sessionId));
  closingViews.set(sessionId, closing);
  return closing;
}

async function attachStreamView(entry: LiveStream) {
  const { cardId, sessionId, child, cwd } = entry;
  const current = () =>
    streams.get(sessionId) === entry &&
    !entry.stopping &&
    !store.isCleaningUp(cardId) &&
    store.getCard(cardId)?.activeSessionId === sessionId;
  if (!current()) throw new ConflictError("session-busy");
  try {
    const { name, port } = await openCodexView(
      sessionId,
      cwd,
      child,
      entry.view?.name,
    );
    if (
      !current() ||
      !(await store.setCodexView(cardId, sessionId, name, port))
    )
      throw new ConflictError("session-changed");
    entry.view = { name };
  } catch (error) {
    await closeCodexView(sessionId);
    if (entry.view) await store.detachSessionTerminal(cardId, sessionId);
    entry.view = undefined;
    throw error;
  }
}

export async function ensureStreamView(cardId: string, sessionId: string) {
  assertSettled(cardId, sessionId);
  const session = findSession(cardId, sessionId);
  const thread = session && agentSessionId(session);
  if (session?.provider !== "codex" || !thread)
    throw new ConflictError("This card has no Codex thread yet.");
  const entry =
    streams.get(sessionId) ?? (await ensureStream(cardId, sessionId, thread));
  await closingViews.get(sessionId);
  assertSettled(cardId, sessionId);
  if (entry.child.nativeId !== thread)
    throw new ConflictError("session-changed");
  entry.viewOpening ??= attachStreamView(entry).finally(() => {
    entry.viewOpening = undefined;
  });
  await entry.viewOpening;
}

/**
 * Refuse a send while the session is being stopped, started, moved or shut down.
 *
 * @remarks Checked again after the launch await, because a stop that began during the launch
 * would otherwise kill the child right after the message was written and reported sent.
 */
function assertSettled(cardId: string, sessionId: string): void {
  if (rewinding.has(sessionId) || shuttingDown || stoppingIds.has(sessionId)) {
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
  attachments: { name: string; kind: string }[] = [],
  continuation = false,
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
    return writeMessage(
      entry,
      content,
      fromSystem ? null : typed,
      files,
      fromSystem,
      attachments,
      continuation,
    );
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
    if (entry.provider.id === "codex") {
      const configured = await entry.child.configure(
        turnOptions(entry, choice),
      );
      if (choice.model !== undefined) entry.model = configured.model;
      if ("effort" in choice) entry.effort = configured.effort;
      await entry.port.setModelChoice(cardId, sessionId, choice);
      return;
    }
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

/** A move can outlive the child, and a restart can precede the result that settles the card. */
function markInterrupted(entry: LiveStream): void {
  entry.interrupted = true;
  if (stopWatches.has(entry.sessionId)) stopWatches.set(entry.sessionId, true);
  if (entry.port === cardPort && entry.limited)
    logWrite(
      "state",
      entry.port.setState(entry.cardId, entry.sessionId, "idle", false),
    );
}

function interruptNow(
  cardId: string,
  sessionId: string,
  keep: boolean,
): StreamInterrupt | null {
  const entry = streams.get(sessionId);
  if (entry?.cardId !== cardId || entry.turn !== "running") return null;
  if (!keep && entry.interrupted) return null;
  if (entry.provider.id === "codex") recordStop(sessionId);
  markInterrupted(entry);
  const trackedId = finishInterrupted(entry);
  entry.heldStop = !keep;
  const extra = reconcileWaiting(entry).filter(
    (r) => !entry.held.some((h) => h.id === r.id),
  );
  holdAfterReadFailure(entry);
  if (keep && extra.length) recordFailure(sessionId, undefined, STOP_REASON);
  else
    settleMessages(
      sessionId,
      extra.map((r) => r.id),
      keep,
    );
  const queue = dropHeld(entry, STOP_REASON, keep);
  if (!keep) for (const r of extra) if (r.text) queue.dropped.push(r.text);
  void entry.child.cancel();
  settleRequests(entry);
  const stopped = {
    ...(trackedId ? { trackedId } : {}),
    turnText: entry.provider.id === "codex" ? null : entry.turnText,
    files: entry.files,
    ...queue,
  };
  endEffortWait(entry);
  return stopped;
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
  const uncertain =
    session?.provider === "codex" ? steerNotice(sessionId) : null;
  const notice =
    entry === undefined &&
    stored !== undefined &&
    stored === exitNotices.get(sessionId)
      ? (session?.endedNotice ?? stored)
      : stored;
  return {
    ...(session?.rewind && {
      rewindRevision: session.rewind.ranges.at(-1)?.requestId ?? "initial",
    }),
    ...(session &&
      failures.has(sessionId) && { rewindFailure: failures.get(sessionId) }),
    ...(session?.provider === "codex" && {
      provider: session.provider,
      canSteer:
        supportsSteer(sessionId, session.provider) &&
        !!entry?.child.canSteer &&
        !entry.interrupted &&
        !entry.stopping &&
        entry.turn === "running",
      agentLabel: lookupProvider(session.provider).label,
    }),
    alive: entry !== undefined,
    ...(contextMax === undefined ? {} : { contextMax }),
    turn: entry?.turn ?? "idle",
    queued: queuedCount(sessionId, entry?.held.length ?? 0),
    requests: entry
      ? [...entry.requests.values()].map(({ view }) =>
          view.kind === "permission"
            ? { ...view, folder: entry.cwd, account: entry.account }
            : view,
        )
      : [],
    terminal: session?.terminal ?? false,
    notice: uncertain
      ? [notice, uncertain].filter(Boolean).join("\n")
      : notice === undefined
        ? session?.turnLost
          ? TURN_LOST_NOTICE.replace(
              "Claude",
              lookupProvider(session.provider).label,
            )
          : null
        : notice,
    unsent: heldText(sessionId),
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

/** The card lock gives one move sole ownership of the watch across a result or child exit. */
export function watchStreamStop(sessionId: string) {
  stopWatches.set(sessionId, streamInterrupted(sessionId));
  return {
    stopped: () => stopWatches.get(sessionId) === true,
    end() {
      stopWatches.delete(sessionId);
    },
  };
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
  persistedProvider?: string,
): Promise<void> {
  if (sessionId.startsWith("chat:")) revokeChatTools(sessionId.slice(5));
  stoppingIds.add(sessionId);
  try {
    const entry =
      streams.get(sessionId) ??
      (await launching.get(sessionId)?.catch(() => undefined));
    if (!entry) {
      if (closingViews.has(sessionId)) await closingViews.get(sessionId);
      if (persistedProvider === "codex")
        await lookupProvider(persistedProvider).stop?.(sessionId);
      return;
    }
    entry.revokeTools?.();
    if (entry.provider.id === "codex") recordStop(sessionId);
    entry.stopping = true;
    abandon(entry, why ?? "stopped");
    entry.answerStream.stop();
    if (
      why !== undefined &&
      entry.current !== null &&
      entry.currentId !== null
    ) {
      entry.held.unshift({
        id: entry.currentId,
        content: entry.current,
        typed: entry.turnText,
        files: entry.files,
      });
      entry.current = null;
    }
    dropHeld(entry, why ?? "the session stopped");
    if (entry.provider.id === "claude") {
      for (const pending of entry.requests.values()) {
        void entry.child
          .answer(pending.view.id, { choice: "deny", message: STOP_DENY })
          .catch(() => undefined);
      }
    }
    entry.requests.clear();
    permissionWait(entry, null);
    if (entry.view || entry.viewOpening) {
      const [child, view] = await Promise.allSettled([
        entry.child.close(),
        closeStreamView(entry),
      ]);
      if (child.status === "rejected") throw child.reason as Error;
      if (view.status === "rejected") throw view.reason as Error;
    } else {
      await entry.child.close();
    }
    endMessage(sessionId, entry.currentId);
  } finally {
    stoppingIds.delete(sessionId);
  }
}

export async function stopAllStreams(): Promise<void> {
  shuttingDown = true;
  const ids = new Set([...streams.keys(), ...launching.keys()]);
  await Promise.all([...ids].map((id) => stopStream(id)));
  await Promise.all(closingViews.values());
}

export function streamsBusy(): boolean {
  return launching.size > 0 || [...streams.keys()].some(streamBusy);
}

/** A storage error must not prevent the stream from cancelling or closing a turn. */
function recordResult(id: string, delivered: boolean, cancelled = false) {
  try {
    finishTracked(id, delivered, cancelled);
  } catch {
    console.warn("[stream] queue result write failed");
  }
}

function recordFailure(key: string, id: string | undefined, reason: string) {
  try {
    failQueue(key, id, reason);
  } catch {
    console.warn("[stream] queue failure write failed");
  }
}

/** A command can remove or reorder a legacy entry while its content is still in memory. */
function reconcileWaiting(
  entry: LiveStream,
  rows = waitingRows(entry.sessionId),
) {
  if (rows === null) entry.queueReadFailed = true;
  if (!rows) return [];
  const memory = new Map(entry.held.map((h) => [h.id, h]));
  entry.held = [];
  for (const row of rows) {
    const cached = memory.get(row.id);
    if (!cached) continue;
    if (row.rev > 1 && !row.files.length) {
      cached.content = row.text;
      cached.typed = row.text.trim();
    }
    entry.held.push(cached);
  }
  return rows;
}

function holdAfterReadFailure(entry: LiveStream) {
  if (!entry.queueReadFailed) return false;
  entry.queueReadFailed = false;
  holdUnreadQueue(
    entry.sessionId,
    entry.held.map((h) => h.id),
  );
  return true;
}

function hasStoredWaiting(entry: LiveStream) {
  const rows = reconcileWaiting(entry);
  return !holdAfterReadFailure(entry) && rows.length > entry.held.length;
}

/** A pending Codex start can still accept the message after Stop. */
function finishInterrupted(entry: LiveStream, closing = false) {
  if (
    !closing &&
    entry.provider.id === "codex" &&
    entry.tracked &&
    !entry.tracked.accepted
  )
    return;
  const tracked = entry.tracked ?? entry.answered;
  const delivered =
    entry.answered !== undefined || entry.tracked?.accepted === true;
  entry.tracked = undefined;
  entry.answered = undefined;
  if (tracked) recordResult(tracked.id, delivered);
  return tracked?.id;
}
function abandon(entry: LiveStream, reason: string) {
  clearEffortWait(entry);
  finishInterrupted(entry, true);
  if (hasStoredWaiting(entry))
    recordFailure(entry.sessionId, undefined, reason);
}

export function holdStream(owner: string, key: string, id: string) {
  const entry = streams.get(key);
  const stopped =
    entry?.cardId === owner && entry.turn === "running" && !entry.interrupted;
  let receipt;
  try {
    receipt = holdMessages(owner, key, id, stopped);
  } catch (error) {
    if (stopped && !(error instanceof ConflictError))
      interruptNow(owner, key, true);
    throw error;
  }
  if (!receipt.repeat && entry) {
    entry.held = [];
    if (stopped) {
      entry.heldStop = true;
      markInterrupted(entry);
      finishInterrupted(entry);
      void entry.child.cancel();
      settleRequests(entry);
      endEffortWait(entry);
    }
  }
  return { stopped: receipt.stopped, restoreText: null };
}

function checkedContent(
  row: Pick<QueueRow, "sessionId" | "files" | "text">,
): UserContent {
  const paths: string[] = [];
  const images: Exclude<UserContent, string> = [];
  for (const ref of row.files) {
    const file = ref.id ? uploadLocation(row.sessionId, ref.id) : ref;
    if (!file?.path || !file.sha256) throw new Error("Missing upload");
    const stat = lstatSync(file.path);
    if (!stat.isFile() || stat.size > SESSION_ATTACHMENT_MAX_BYTES)
      throw new Error("Invalid upload");
    const bytes = readFileSync(file.path);
    if (hash("sha256", bytes) !== file.sha256)
      throw new Error("Changed upload");
    const type = sniffAttachment(bytes);
    if (type?.kind === "image")
      images.push({
        type: "image",
        source: {
          type: "base64",
          media_type: type.mime,
          data: bytes.toString("base64"),
        },
      });
    else paths.push(file.path);
  }
  const body = paths.length
    ? [row.text.trim(), "Attached files: " + paths.join(", ")]
        .filter(Boolean)
        .join("\n\n")
    : images.length
      ? row.text.trim()
      : row.text;
  return images.length
    ? body
      ? [{ type: "text", text: body }, ...images]
      : images
    : body;
}

function checkStreamTarget(owner: string, key: string, retry: boolean) {
  const record = findSession(owner, key);
  if (!record) throw new ConflictError("session-changed");
  if (record.terminal) throw new ConflictError("terminal-open");
  assertSettled(owner, key);
  const port = portOf(key);
  if (port === cardPort) {
    const card = store.getCard(owner);
    if (
      !card ||
      card.activeSessionId !== key ||
      !card.sessions?.some((s) => s.id === key && s.runtime === "stream") ||
      card.paused ||
      card.sessionLost
    )
      throw new ConflictError("session-state-refused");
    const state = card.sessions?.find((s) => s.id === key)?.state;
    if (
      (state === "permission_prompt" || state === "needs_input") &&
      streams.get(key)?.requests.size
    )
      throw new ConflictError("session-state-refused");
  } else if (retry && streams.get(key)?.requests.size)
    throw new ConflictError("session-state-refused");
  return record;
}

function writeStored(entry: LiveStream, row: QueueRow, completed?: string) {
  const key = row.sessionId;
  let content: UserContent;
  try {
    content = checkedContent(row);
  } catch {
    if (completed) recordResult(completed, true);
    recordFailure(key, row.id, "file-missing");
    entry.held = [];
    return;
  }
  if (!claimMessage(row.id, completed)) return;
  const tracked: NonNullable<LiveStream["tracked"]> = {
    id: row.id,
  };
  entry.tracked = tracked;
  notices.delete(key);
  beginTurn(entry, row.text, null, textParts(content).join(" "));
  void entry.child.send(content, turnOptions(entry)).then(
    ({ turnId }) => {
      tracked.turnId = turnId;
      if (entry.provider.id === "codex" && entry.tracked === tracked) {
        tracked.accepted = true;
        if (entry.interrupted) finishInterrupted(entry);
      }
    },
    () => {
      if (entry.tracked !== tracked) return;
      try {
        entry.tracked = undefined;
        entry.held = [];
        entry.turn = "idle";
        entry.current = null;
        entry.live = newLiveTurn();
        recordFailure(key, row.id, "not-sent");
        publishStreamActivity(entry, null);
        setState(entry, "idle");
      } catch {
        console.warn("[stream] message rejection cleanup failed");
      }
    },
  );
}

function blocked(entry: LiveStream) {
  return entry.turn === "running" || entry.requests.size > 0 || entry.stopping;
}

function pump(owner: string, key: string, completed?: string) {
  const live = streams.get(key);
  const rows = waitingRows(key);
  if (rows === null) {
    if (live) live.queueReadFailed = true;
    else holdUnreadQueue(key, []);
  }
  if (!rows?.length && !(live?.queueReadFailed && !blocked(live))) {
    if (completed) recordResult(completed, true);
    return;
  }
  void withTurnAdmission(async () => {
    let entry = live;
    if (entry && blocked(entry)) return;
    if (!entry) {
      const record = checkStreamTarget(owner, key, false);
      try {
        entry = await ensureStream(owner, key, agentSessionId(record));
      } catch (error) {
        const remaining = waitingRows(key);
        if (remaining === null) holdUnreadQueue(key, []);
        const head = remaining?.[0];
        if (!head) return;
        recordFailure(
          key,
          head.id,
          error instanceof HttpError ? error.code : "launch-failed",
        );
        return;
      }
    }
    if (blocked(entry) || streams.get(key) !== entry) return;
    const row = reconcileWaiting(entry, live ? rows : undefined)[0];
    if (holdAfterReadFailure(entry) || !row) {
      if (completed) recordResult(completed, true);
      const cached = entry.held.at(0);
      if (cached) {
        checkStreamTarget(owner, key, false);
        if (endMessage(key, null, cached.id)) {
          entry.held.shift();
          sendMessage(entry, cached);
        } else dropHeld(entry, "Dispatch could not save the queue");
      }
      return;
    }
    checkStreamTarget(owner, key, false);
    const legacy = entry.held.find((h) => h.id === row.id);
    if (legacy) {
      if (claimMessage(row.id, completed, false)) {
        entry.held = entry.held.filter((h) => h !== legacy);
        sendMessage(entry, legacy);
      } else dropHeld(entry, "Dispatch could not save the queue");
    } else writeStored(entry, row, completed);
  }).catch((error: unknown) => {
    console.warn("[stream] queue claim failed");
    try {
      if (completed) recordResult(completed, true);
      failQueue(
        key,
        undefined,
        error instanceof HttpError ? error.code : "claim-failed",
      );
    } catch {
      console.warn("[stream] claim failure write failed");
    }
  });
}

export function queueTextTarget(owner: string, key: string) {
  const port = portOf(key);
  const session = findSession(owner, key);
  const card = port === cardPort ? store.getCard(owner) : undefined;
  return {
    provider: session?.provider ?? NO_SESSION_PROVIDER_ID,
    root:
      port.commandRoot?.(owner) ??
      card?.sessions?.find((s) => s.id === key)?.workspacePath ??
      card?.workspacePath ??
      "",
  };
}

setQueuePort({
  steer(input) {
    const entry = streams.get(input.sessionId);
    if (
      !entry?.child.steer ||
      !supportsSteer(input.sessionId, entry.provider.id)
    )
      return;
    if (entry.interrupted || entry.stopping)
      throw new ConflictError("steer-refused");
    if (
      entry.turn !== "running" ||
      entry.requests.size ||
      !entry.child.canSteer
    )
      return;
    const text = checkedContent(input);
    if (typeof text !== "string") return;
    return (finish) => entry.child.steer!(input.id, text, finish);
  },
  prepare(owner, key) {
    return portOf(key).prepareQueue?.(owner, key) ?? Promise.resolve();
  },
  check(owner, key, retry) {
    checkStreamTarget(owner, key, retry);
    portOf(key).checkQueue?.(owner, key, retry);
  },
  pump,
  running(key) {
    const entry = streams.get(key);
    return entry?.turn === "running" && !entry.interrupted;
  },
});

/**
 * Close a live query before changing its cursor and resume an unloaded native thread before a revert.
 * @remarks Adapted from T3 Code ClaudeAdapter and CodexAdapter.
 */
export async function rewindStream(
  owner: string,
  key: string,
  prepare: (
    current: RewindState,
    provider: string,
  ) => Promise<{ state: RewindState; turnId?: string } | undefined>,
) {
  const port = portOf(key);
  if (
    (key.includes(":") &&
      key !== "chat:" + owner &&
      key !== "review:" + owner) ||
    !port.setRewind
  )
    throw new ConflictError("session-changed");
  const session = checkStreamTarget(owner, key, false);
  const current: RewindState = session.rewind ?? { ranges: [] };
  if (session.provider === "codex" && !current.paginated)
    throw new ConflictError("rewind-legacy", {
      message:
        "This thread uses older history. Start a new chat to edit sent messages.",
    });
  if (!agentSessionId(session)) throw new ConflictError("session-changed");
  function idle() {
    const waiting = waitingRows(key);
    if (
      streamBusy(key) ||
      waiting === null ||
      waiting?.length ||
      streams.get(key)?.held.length
    )
      throw new ConflictError("session-busy");
  }
  idle();
  rewinding.add(key);
  try {
    const change = await prepare(current, session.provider);
    if (!change) return;
    idle();
    if (session.provider === "codex") {
      const live =
        streams.get(key) ??
        (await ensureStream(owner, key, agentSessionId(session)));
      idle();
      if (!change.turnId || !live.child.revert)
        throw new ConflictError("rewind-legacy");
      await live.child.revert(change.turnId);
    } else await stopStream(key);
    if (port === cardPort && store.getCard(owner)?.activeSessionId !== key)
      throw new ConflictError("session-changed");
    await port.setRewind(owner, key, change.state);
    failures.delete(key);
    notices.delete(key);
  } finally {
    rewinding.delete(key);
  }
}
