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
import { getHooksRuntime } from "../../shared/config/index.js";
import { NotFoundError, ValidationError } from "../../shared/errors/index.js";
import { toolFinished } from "../card-status/index.js";
import { findActiveSession } from "./data/index.js";
import type { HoldQuestionInput, QuestionHookReply } from "./dto/index.js";

type Reply = (reply: QuestionHookReply | null) => void;

interface Hold {
  cardId: string;
  sessionId: string;
  pending: PendingRequest;
  reply: Reply;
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
function settle(hold: Hold, reply: QuestionHookReply | null): void {
  holds.delete(keyOf(hold.sessionId, hold.pending.view.id));
  hold.reply(reply);
}

/**
 * Whether the chat can answer a question of this session.
 *
 * @remarks A stream child loads the same hook settings, but its question already reaches the chat as
 * a control request, so a hold would hide it there.
 */
function canHold({ cardId, sessionId }: HookTokenEntry): boolean {
  if (getHooksRuntime()?.statusChannel === "pane") return false;
  const session = findActiveSession(cardId, sessionId);
  return (
    session !== undefined &&
    (session.runtime !== "stream" || session.tmuxSession != null)
  );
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
  if (post.agent_id || !canHold(from)) {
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
  const { cardId, sessionId } = from;
  const key = keyOf(sessionId, pending.view.id);
  const hold: Hold = { cardId, sessionId, pending, reply };
  const older = holds.get(key);
  if (!older && holdsOf(sessionId).length >= MAX_HOLDS) {
    reply(null);
    return () => undefined;
  }
  holds.set(key, hold);
  older?.reply(null);
  return () => {
    if (holds.get(key) === hold) holds.delete(key);
  };
}

/** True while a question of the session waits for an answer from the chat. */
export function questionOpen(sessionId: string): boolean {
  return holdsOf(sessionId).length > 0;
}

/** Add the held questions of a session to its chat status. */
export function withHeldQuestions(
  sessionId: string,
  status: StreamStatus,
): StreamStatus {
  const held = holdsOf(sessionId);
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
 * Answer a held question and move its card on.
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
  if (decision === null) throw new ValidationError("invalid-answer");
  settle(hold, hookReply(decision));
  if (!questionOpen(sessionId))
    await toolFinished(
      { cardId: hold.cardId, sessionId },
      { pause: true, failed: false },
    );
}

/** End the hold of one question, so the terminal dialog shows it. */
export function releaseQuestion(sessionId: string, requestId: string): void {
  settle(findHold(sessionId, requestId), null);
}

/** End every hold of a session whose turn or Claude process ended. */
export function dropQuestions(sessionId: string): void {
  for (const hold of holdsOf(sessionId)) settle(hold, null);
}

onHookTokenDropped(({ sessionId }) => dropQuestions(sessionId));
