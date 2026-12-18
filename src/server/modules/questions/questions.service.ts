import type {
  StreamAnswer,
  StreamStatus,
} from "../../../shared/stream-session.js";
import {
  answerDecision,
  toPendingRequest,
  type AnswerDecision,
  type PendingRequest,
} from "../../services/domain/stream-protocol.js";
import {
  onHookTokenDropped,
  type HookTokenEntry,
} from "../../services/orchestration/hook-tokens.js";
import { permissionAccountLabel } from "../../services/orchestration/claude-accounts.js";
import { permissionHookReply, readPermissionHook } from "../providers/index.js";
import { getHooksRuntime } from "../../shared/config/index.js";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from "../../shared/errors/index.js";
import {
  toolFinished,
  closePermissionWait,
  onPermissionWaitClosed,
  permissionWaitOf,
} from "../card-status/index.js";
import { findActiveSession } from "./data/index.js";
import type {
  HoldPermissionInput,
  HoldQuestionInput,
  QuestionHookReply,
} from "./dto/index.js";

export type HookReply =
  | QuestionHookReply
  | ReturnType<typeof permissionHookReply>;
type Reply = (reply: HookReply | null) => void;

interface Hold {
  cardId: string;
  sessionId: string;
  pending: PendingRequest;
  reply: Reply | null;
  state: "held" | "terminal";
  call?: string;
  disconnected?: boolean;
}

const holds = new Map<string, Hold>();

const keyOf = (sessionId: string, requestId: string): string =>
  `${sessionId}:${requestId}`;

const holdsOf = (sessionId: string): Hold[] =>
  [...holds.values()].filter((h) => h.sessionId === sessionId);

/** The open hold of a request, or the typed 404. */
function findHold(sessionId: string, requestId: string): Hold {
  const hold = holds.get(keyOf(sessionId, requestId));
  if (!hold) throw new NotFoundError("unknown-request");
  return hold;
}

/** End a hold with its one reply. */
function settle(hold: Hold, reply: HookReply | null): void {
  holds.delete(keyOf(hold.sessionId, hold.pending.view.id));
  hold.reply?.(reply);
}

/**
 * Only an active terminal session can leave a request open on a hook connection.
 *
 * @remarks A stream child loads the same hook settings, but its question already reaches the chat as
 * a control request, so a hold would hide it there.
 */
function holdSession({ cardId, sessionId }: HookTokenEntry) {
  if (getHooksRuntime()?.statusChannel === "pane") return undefined;
  const session = findActiveSession(cardId, sessionId);
  return session?.runtime === "stream" && session.tmuxSession == null
    ? undefined
    : session;
}

const MAX_HOLDS = 16;

/**
 * Hold one question until the chat answers it, and return the function that ends the hold when its
 * connection closes.
 *
 * @remarks A null reply makes the script exit with no output, so the terminal dialog shows. A second
 * post of the same tool call replaces the first connection, because the script posts again after it
 * lost one. A subagent question, or one past the cap that keeps an agent with the token from holding
 * many sockets, is not held.
 */
export function holdQuestion(
  from: HookTokenEntry,
  post: HoldQuestionInput,
  reply: Reply,
): () => void {
  if (post.agent_id || !holdSession(from)) {
    reply(null);
    return () => undefined;
  }
  const pending = toPendingRequest(
    {
      kind: "request",
      requestId: `hook:${post.tool_use_id}`,
      toolName: post.tool_name,
      input: post.tool_input,
      suggestions: [],
      description: "",
      toolUseId: post.tool_use_id,
    },
    new Date().toISOString(),
  );
  return register({ ...from, pending, reply, state: "held" });
}

/** A release leaves the pane in charge until a tool event or the pane closes the wait. */
function terminal(hold: Hold, disconnected = false): void {
  const reply = hold.reply;
  hold.reply = null;
  hold.state = "terminal";
  hold.disconnected = disconnected;
  hold.pending.view.options = [];
  reply?.(null);
}

/** Only the newest connection may close its hold. A retry keeps the original script id. */
function register(hold: Hold, terminalOnly = false): () => void {
  const { sessionId, pending, call } = hold;
  const key = keyOf(sessionId, pending.view.id);
  const older = holds.get(key);
  const others = holdsOf(sessionId).filter((h) => h !== older);
  const full = others.filter((h) => h.state === "held").length >= MAX_HOLDS;
  if (
    (full && !call) ||
    (older &&
      (older.call !== call ||
        (older.state === "terminal" && !older.disconnected)))
  ) {
    hold.reply?.(null);
    return () => undefined;
  }
  holds.set(key, hold);
  older?.reply?.(null);
  if (call) {
    const equal = others.filter((h) => h.call === call);
    for (const other of equal) terminal(other);
    if (full || terminalOnly || equal.length > 0) terminal(hold);
  }
  return () => {
    if (holds.get(key) !== hold || hold.state !== "held") return;
    if (call) terminal(hold, true);
    else holds.delete(key);
  };
}

/** The hook owns its original input and never offers a persistent permission update. */
export function holdPermission(
  from: HookTokenEntry,
  post: HoldPermissionInput,
  holdId: string,
  reply: Reply,
): () => void {
  const ask = readPermissionHook(post, "include-terminal");
  const session = holdSession(from);
  if (!ask || !session) {
    reply(null);
    return () => undefined;
  }
  const pending = toPendingRequest(
    {
      kind: "request",
      requestId: "hook:p-" + holdId,
      toolName: ask.toolName,
      input: ask.input,
      suggestions: [],
      description: "",
      toolUseId: "",
    },
    new Date().toISOString(),
    "hook",
  );
  pending.view.folder = ask.folder;
  const account = permissionAccountLabel(session.claudeAccountId);
  if (typeof account === "string") pending.view.account = account;
  else
    void account.then((label) => {
      pending.view.account = label;
    });
  return register(
    {
      ...from,
      pending,
      reply,
      state: "held",
      call: ask.call,
    },
    ask.terminalOnly,
  );
}

/** A typed message must not send a key into a pending permission dialog. */
export function permissionHeld(sessionId: string): boolean {
  return holdsOf(sessionId).some(
    (h) => h.call !== undefined && h.state === "held",
  );
}

const approved = new Map<string, Map<string, number>>();

/**
 * Consume an earlier approval before matching the currently visible dialog.
 *
 * @remarks Identical calls lack a tool id at permission time. Each approval owns its next completion.
 */
export function finishPermission(sessionId: string, call: string): boolean {
  const calls = approved.get(sessionId);
  const count = calls?.get(call) ?? 0;
  if (calls && count > 0) {
    if (count === 1) calls.delete(call);
    else calls.set(call, count - 1);
    if (!calls.size) approved.delete(sessionId);
    return true;
  }
  settlePermissions(sessionId, call);
  return false;
}

/** True while a question of the session waits for an answer from the chat. */
export function questionOpen(sessionId: string): boolean {
  return holdsOf(sessionId).some((h) => h.pending.view.kind === "question");
}

/** Add the held requests of a session to its chat status. */
export function withHeldQuestions(
  sessionId: string,
  status: StreamStatus,
): StreamStatus {
  const held = holdsOf(sessionId).filter(
    (h) => !h.call || h.pending.view.account !== undefined,
  );
  return held.length === 0
    ? status
    : {
        ...status,
        alive: true,
        turn: "running",
        requests: held.map((h) => h.pending.view),
      };
}

/** The hook reply for one decision about a question. */
function hookReply(decision: AnswerDecision): QuestionHookReply {
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: decision.behavior,
      ...(decision.behavior === "allow"
        ? { updatedInput: decision.updatedInput }
        : { permissionDecisionReason: decision.message }),
    },
  };
}

/**
 * Answer a held request and move its card on.
 *
 * @remarks The card moves here and not on the next hook event, so the chat never reads the answered
 * question as one that waits in the terminal.
 */
export async function answerQuestion(
  sessionId: string,
  requestId: string,
  answer: StreamAnswer,
): Promise<void> {
  const hold = findHold(sessionId, requestId);
  const decision = answerDecision(hold.pending, answer);
  if (hold.call) {
    if (!decision) throw new ConflictError("invalid-answer");
    if (decision.behavior === "allow") {
      const calls = approved.get(sessionId) ?? new Map<string, number>();
      calls.set(hold.call, (calls.get(hold.call) ?? 0) + 1);
      approved.set(sessionId, calls);
    }
    settle(hold, permissionHookReply(decision));
    const wait = permissionWaitOf(hold.cardId, sessionId);
    if (wait && (wait.call === null || wait.call === hold.call))
      await closePermissionWait(hold.cardId, sessionId);
    return;
  }
  if (decision === null) throw new ValidationError("invalid-answer");
  settle(hold, hookReply(decision));
  if (!questionOpen(sessionId))
    await toolFinished(
      { cardId: hold.cardId, sessionId },
      { pause: true, failed: false },
    );
}

/** End the hold of one request, so the terminal dialog shows it. */
export function releaseQuestion(sessionId: string, requestId: string): void {
  const hold = findHold(sessionId, requestId);
  if (hold.call) terminal(hold);
  else settle(hold, null);
}

/** End every hold of a session whose turn or Claude process ended. */
export function dropQuestions(sessionId: string): void {
  approved.delete(sessionId);
  for (const hold of holdsOf(sessionId)) settle(hold, null);
}

onHookTokenDropped(({ sessionId }) => dropQuestions(sessionId));

/** A wait recovered from a marker has no call to distinguish parallel dialogs. */
function settlePermissions(sessionId: string, call: string | null): void {
  for (const hold of holdsOf(sessionId)) {
    if (hold.call !== undefined && (call === null || hold.call === call))
      settle(hold, null);
  }
}

onPermissionWaitClosed(settlePermissions);
