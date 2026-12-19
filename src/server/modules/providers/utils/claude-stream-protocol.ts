import {
  DEFAULT_AGENT_LABEL,
  STREAM_ANSWER_MAX,
  STREAM_DENY_MESSAGE_MAX,
  TOOL_INPUT_MAX,
  type StreamAnswer,
  type StreamRequest,
  type StreamRequestKind,
} from "../../../../shared/stream-session.js";
import {
  isSessionEffort,
  MODEL_VALUE,
  type SessionModelOption,
} from "../../../../shared/session-model.js";
import { permissionOptions } from "./claude-permission-request.js";
import {
  readStreamActivity,
  type StreamActivityEvent,
} from "./claude-stream-activity.js";
import type { QuestionItem } from "../../../../shared/transcript-events.js";
import type { SupervisorState } from "../../../../shared/types.js";

type Json = Record<string, unknown>;

const INPUT_MAX = 8 * 1024;
const FIELD_MAX = 8 * 1024;
const PLAN_MAX = 64 * 1024;
const SUMMARY_MAX = 80;
const MODELS_MAX = 32;
const TOOL_USE_ID = /^[\w-]{1,128}$/;
const NOTICE_TEXT_MAX = 500;
const TRUNCATED = "\n[truncated]";
const DEFAULT_DENY = "The user denied this request.";
const SUMMARY_KEYS = [
  "description",
  "file_path",
  "notebook_path",
  "pattern",
  "url",
  "query",
];

export type StreamFrame =
  | { kind: "init"; sessionId: string; model: string | null }
  | {
      kind: "request";
      requestId: string;
      toolName: string;
      input: Json;
      suggestions: unknown[];
      description: string;
      toolUseId: string;
    }
  | { kind: "models"; models: SessionModelOption[] }
  | { kind: "unknown_request"; requestId: string; subtype: string }
  | { kind: "cancel"; requestId: string }
  | { kind: "control_result"; requestId: string; error: string | null }
  | { kind: "rate_limit"; status: string }
  | {
      kind: "result";
      subtype: string;
      isError: boolean;
      totalCostUsd: number | null;
      text: string;
    }
  | {
      kind: "usage";
      from: "start" | "delta" | "message";
      messageId: string;
      model: string | null;
      usage: Record<string, number>;
    }
  | StreamActivityEvent
  | { kind: "other" };

const USAGE_FIELDS = [
  "input_tokens",
  "output_tokens",
  "cache_creation_input_tokens",
  "cache_read_input_tokens",
] as const;

export type UserContentBlock =
  | { type: "text"; text: string }
  | {
      type: "image";
      source: { type: "base64"; media_type: string; data: string };
    };

export type UserContent = string | UserContentBlock[];

export interface PendingRequest {
  view: StreamRequest;
  input: Json;
  suggestions: unknown[];
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

/**
 * The `usage` frame of a model message, or `other` when the value carries no valid token count.
 *
 * @remarks A count that is not a finite number of at least zero is left out, so a bad field never
 * prices a message above or below its other counts.
 */
function usageFrame(
  from: "start" | "delta" | "message",
  messageId: string,
  model: string | null,
  usage: unknown,
): StreamFrame {
  if (!isObject(usage)) return { kind: "other" };
  const counts: Record<string, number> = {};
  for (const field of USAGE_FIELDS) {
    const tokens = usage[field];
    if (typeof tokens === "number" && Number.isFinite(tokens) && tokens >= 0)
      counts[field] = tokens;
  }
  return Object.keys(counts).length === 0
    ? { kind: "other" }
    : { kind: "usage", from, messageId, model, usage: counts };
}

/**
 * The usage of a partial message: `message_start` carries the message id and model, and the
 * `message_delta` at the end of the message carries the cumulative counts without an id.
 */
function partialUsage(event: unknown): StreamFrame {
  if (!isObject(event)) return { kind: "other" };
  if (event.type === "message_start" && isObject(event.message)) {
    return usageFrame(
      "start",
      str(event.message.id),
      str(event.message.model) || null,
      event.message.usage,
    );
  }
  return event.type === "message_delta"
    ? usageFrame("delta", "", null, event.usage)
    : { kind: "other" };
}

/** Cut a text at `max` characters and mark the cut. */
function cap(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + TRUNCATED : text;
}

/** The first line of a text, trimmed and cut at the summary length. */
function oneLine(text: string): string {
  const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return line.length > SUMMARY_MAX
    ? line.slice(0, SUMMARY_MAX - 1) + "…"
    : line;
}

/**
 * Parse one stdout line of the stream-json output; null when it is not a JSON object.
 *
 * @remarks Frames that carry no state (hooks, status, user messages, and partials or assistant
 * messages without usage) map to `other`, so a new CLI frame type can never break the reader. A
 * control response becomes a `control_result` only for an id in `known`.
 * @param known - The ids of Dispatch control requests that wait for an answer.
 */
export function parseStreamLine(
  line: string,
  known?: { has(id: string): boolean },
): StreamFrame | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(raw)) return null;
  switch (raw.type) {
    case "system":
      return raw.subtype === "init"
        ? {
            kind: "init",
            sessionId: str(raw.session_id),
            model: str(raw.model) || null,
          }
        : { kind: "other" };
    case "control_request": {
      const request = isObject(raw.request) ? raw.request : {};
      const requestId = str(raw.request_id);
      if (request.subtype !== "can_use_tool") {
        return {
          kind: "unknown_request",
          requestId,
          subtype: str(request.subtype),
        };
      }
      return {
        kind: "request",
        requestId,
        toolName: str(request.tool_name) || "tool",
        input: isObject(request.input) ? request.input : {},
        suggestions: Array.isArray(request.permission_suggestions)
          ? request.permission_suggestions
          : [],
        description: str(request.description),
        toolUseId: str(request.tool_use_id),
      };
    }
    case "control_response": {
      const response = isObject(raw.response) ? raw.response : {};
      const body = isObject(response.response) ? response.response : {};
      if (response.subtype === "success" && Array.isArray(body.models))
        return { kind: "models", models: modelOptions(body.models) };
      const requestId = str(response.request_id);
      if (requestId === "" || known?.has(requestId) !== true)
        return { kind: "other" };
      return {
        kind: "control_result",
        requestId,
        error:
          response.subtype === "success"
            ? null
            : str(response.error).slice(0, NOTICE_TEXT_MAX) || "error",
      };
    }
    case "control_cancel_request":
      return { kind: "cancel", requestId: str(raw.request_id) };
    case "rate_limit_event": {
      const info = isObject(raw.rate_limit_info) ? raw.rate_limit_info : {};
      return { kind: "rate_limit", status: str(info.status) };
    }
    case "result":
      return {
        kind: "result",
        subtype: str(raw.subtype),
        isError: raw.is_error === true || raw.subtype !== "success",
        totalCostUsd:
          typeof raw.total_cost_usd === "number" &&
          Number.isFinite(raw.total_cost_usd)
            ? raw.total_cost_usd
            : null,
        text: str(raw.result).slice(0, NOTICE_TEXT_MAX),
      };
    case "stream_event":
      return readStreamActivity(raw) ?? partialUsage(raw.event);
    case "user":
      return readStreamActivity(raw) ?? { kind: "other" };
    case "assistant": {
      const message = isObject(raw.message) ? raw.message : {};
      const id = str(message.id);
      return id === ""
        ? { kind: "other" }
        : usageFrame("message", id, str(message.model) || null, message.usage);
    }
    default:
      return { kind: "other" };
  }
}

/**
 * The model options of an `initialize` response, as the composer offers them.
 *
 * @remarks The `default` alias names a model that another entry lists again, so it is dropped, and
 * the resolved id is the value because Settings and `--model` use full ids.
 */
function modelOptions(raw: unknown[]): SessionModelOption[] {
  const out: SessionModelOption[] = [];
  for (const entry of raw) {
    if (!isObject(entry) || entry.value === "default") continue;
    const value = str(entry.resolvedModel) || str(entry.value);
    if (!MODEL_VALUE.test(value) || out.some((o) => o.value === value))
      continue;
    const levels = Array.isArray(entry.supportedEffortLevels)
      ? entry.supportedEffortLevels
      : [];
    out.push({
      value,
      label: oneLine(str(entry.displayName)) || value,
      efforts: levels.filter(
        (l): l is string => typeof l === "string" && isSessionEffort(l),
      ),
    });
    if (out.length === MODELS_MAX) break;
  }
  return out;
}

/** One stdin line: a control request of the given subtype (`initialize`, `interrupt`). */
export function controlRequestLine(
  requestId: string,
  subtype: "initialize" | "interrupt",
): string {
  return (
    JSON.stringify({
      type: "control_request",
      request_id: requestId,
      request: { subtype },
    }) + "\n"
  );
}

/** One stdin line: an interrupt control request. */
export function interruptLine(requestId: string): string {
  return controlRequestLine(requestId, "interrupt");
}

/** One stdin line: a `set_model` control request. */
export function setModelLine(requestId: string, model: string): string {
  return (
    JSON.stringify({
      type: "control_request",
      request_id: requestId,
      request: { subtype: "set_model", model },
    }) + "\n"
  );
}

/** One stdin line: a user message, as plain text or as text and image blocks. */
export function userMessageLine(content: UserContent): string {
  return (
    JSON.stringify({
      type: "user",
      message: { role: "user", content },
      parent_tool_use_id: null,
      session_id: "",
    }) + "\n"
  );
}

/** One stdin line: an error answer to a control request this server does not handle. */
export function controlErrorLine(requestId: string, error: string): string {
  return (
    JSON.stringify({
      type: "control_response",
      response: { subtype: "error", request_id: requestId, error },
    }) + "\n"
  );
}

/** One stdin line: a success answer to a control request. */
function controlResponseLine(requestId: string, response: Json): string {
  return (
    JSON.stringify({
      type: "control_response",
      response: { subtype: "success", request_id: requestId, response },
    }) + "\n"
  );
}

/**
 * The permission updates "Allow for this session" may send: allow rules only, scoped to the session.
 *
 * @remarks A probe showed a forwarded `setMode acceptEdits` suggestion flipped the whole session to
 * auto-accept, so every other suggestion type is dropped.
 */
export function sessionRules(suggestions: unknown[]): Json[] {
  return suggestions
    .filter(
      (s): s is Json =>
        isObject(s) && s.type === "addRules" && s.behavior === "allow",
    )
    .map((s) => ({ ...s, destination: "session" }));
}

/** The rules "Allow for this session" grants, as `Tool(content)` text the user reads before choosing it. */
function ruleText(rules: Json[]): string {
  return rules
    .flatMap((s): unknown[] => (Array.isArray(s.rules) ? s.rules : []))
    .filter(isObject)
    .map((r) =>
      str(r.ruleContent)
        ? `${str(r.toolName)}(${str(r.ruleContent)})`
        : str(r.toolName),
    )
    .join(", ");
}

/** The request kind the browser renders for a tool. */
function kindOf(toolName: string): StreamRequestKind {
  if (toolName === "AskUserQuestion") return "question";
  if (toolName === "ExitPlanMode") return "plan";
  return "permission";
}

/**
 * The questions of an AskUserQuestion input, with each text cut at the field cap.
 *
 * @remarks `header` and `descriptions` are set only when the input has them, so a request without
 * them keeps the plain shape.
 */
function questionsOf(input: Json): QuestionItem[] {
  return (Array.isArray(input.questions) ? input.questions : [])
    .filter(isObject)
    .map((q, index) => {
      const options = Array.isArray(q.options) ? q.options : [];
      const choices = options.map((o) => {
        const label = cap(isObject(o) ? str(o.label) : str(o), FIELD_MAX);
        const description = cap(
          isObject(o) ? str(o.description) : "",
          FIELD_MAX,
        );
        return description ? { label, description } : { label };
      });
      const descriptions = choices.map((choice) => choice.description ?? "");
      const header = cap(str(q.header), SUMMARY_MAX);
      return {
        question: cap(str(q.question), FIELD_MAX),
        id: String(index),
        allowOther: true,
        choices,
        options: choices.map((choice) => choice.label),
        multiSelect: q.multiSelect === true,
        ...(header === "" ? {} : { header }),
        ...(descriptions.some((d) => d !== "") ? { descriptions } : {}),
      };
    });
}

/** A one-line summary of a tool request. */
function summaryOf(
  kind: StreamRequestKind,
  toolName: string,
  input: Json,
  description: string,
  questions: QuestionItem[],
): string {
  if (kind === "plan") return "Plan ready for approval";
  if (kind === "question")
    return oneLine(`Question ${questions[0]?.question ?? ""}`);
  const arg =
    str(input.command) ||
    description ||
    SUMMARY_KEYS.map((key) => str(input[key])).find((v) => v !== "") ||
    "";
  const summary = arg === "" ? toolName : `${toolName} ${arg}`;
  const lines = summary.trim().split(/[\r\n\u2028\u2029]/u, 2);
  return oneLine(lines.length > 1 ? lines[0].trimEnd() + "…" : summary);
}

/** Build the server-side record of a `can_use_tool` request, with the capped view the browser gets. */
export function toPendingRequest(
  frame: Extract<StreamFrame, { kind: "request" }>,
  at: string,
  source: "stream" | "hook" = "stream",
): PendingRequest {
  const { requestId, toolName, input, suggestions, description, toolUseId } =
    frame;
  const kind = kindOf(toolName);
  const questions = kind === "question" ? questionsOf(input) : undefined;
  const rules =
    kind === "permission" && source === "stream"
      ? sessionRules(suggestions)
      : [];
  const text = JSON.stringify(input);
  const tooLong =
    kind === "permission" && Buffer.byteLength(text) > TOOL_INPUT_MAX;
  const canAllowSession = !tooLong && rules.length > 0;
  const view: StreamRequest = {
    agent: DEFAULT_AGENT_LABEL,
    id: requestId,
    kind,
    toolName,
    summary: tooLong
      ? ""
      : summaryOf(kind, toolName, input, description, questions ?? []),
    input:
      kind !== "permission"
        ? cap(text, INPUT_MAX)
        : tooLong
          ? "Too long to show. Deny it, then ask for a shorter step."
          : text,
    ...(kind === "permission"
      ? {
          options: permissionOptions({
            source,
            canAllowSession,
            tooLong,
          }),
        }
      : {}),
    ...(questions ? { questions } : {}),
    ...(kind === "plan" ? { plan: cap(str(input.plan), PLAN_MAX) } : {}),
    canAllowSession,
    ...(canAllowSession
      ? { sessionRule: cap(ruleText(rules), FIELD_MAX) }
      : {}),
    ...(TOOL_USE_ID.test(toolUseId) ? { toolUseId } : {}),
    at,
  };
  return { view, input, suggestions };
}

export type AnswerDecision =
  | { behavior: "allow"; updatedInput: Json; updatedPermissions?: Json[] }
  | { behavior: "deny"; message: string };

/**
 * Decide a pending request from its stored input; null when the choice does not fit the request.
 *
 * @remarks The tool input always comes from the stored request, never from the browser. Answers keep
 * only keys that match a stored question text.
 */
export function answerDecision(
  pending: PendingRequest,
  answer: StreamAnswer,
): AnswerDecision | null {
  const { view, input, suggestions } = pending;
  if (
    view.kind === "permission" &&
    !view.options?.some((option) => option.id === answer.choice)
  )
    return null;
  switch (answer.choice) {
    case "deny":
      return {
        behavior: "deny",
        message:
          answer.message?.trim().slice(0, STREAM_DENY_MESSAGE_MAX) ||
          DEFAULT_DENY,
      };
    case "allow_once":
      if (view.kind === "question") return null;
      return { behavior: "allow", updatedInput: input };
    case "allow_session":
      if (!view.canAllowSession) return null;
      return {
        behavior: "allow",
        updatedInput: input,
        updatedPermissions: sessionRules(suggestions),
      };
    case "answer": {
      if (view.kind !== "question") return null;
      const known = new Set((view.questions ?? []).map((q) => q.question));
      const answers = Object.fromEntries(
        Object.entries(answer.answers)
          .filter(([q]) => known.has(q))
          .map(([q, a]) => [q, a.slice(0, STREAM_ANSWER_MAX)]),
      );
      if (Object.keys(answers).length === 0) return null;
      return { behavior: "allow", updatedInput: { ...input, answers } };
    }
  }
}

/** Build the stdin answer to a pending request; null when the choice does not fit the request. */
export function answerLine(
  pending: PendingRequest,
  answer: StreamAnswer,
): string | null {
  const decision = answerDecision(pending, answer);
  return decision === null
    ? null
    : controlResponseLine(pending.view.id, decision);
}

/** The session state an open request puts the session in. */
export function requestState(kind: StreamRequestKind): SupervisorState {
  return kind === "permission" ? "permission_prompt" : "needs_input";
}

/**
 * The session state a `result` frame ends the turn in.
 *
 * @remarks A rate-limited result has not been probed, so the limit comes from a `rejected`
 * `rate_limit_event` seen in the same turn, not from the result text.
 */
export function resultState(
  result: Extract<StreamFrame, { kind: "result" }>,
  turn: { interrupted: boolean; limited: boolean },
): SupervisorState {
  if (!result.isError || turn.interrupted) return "idle";
  return turn.limited ? "usage_limit_wait" : "api_error";
}

/**
 * The cost of the turn a `result` ends, from the cumulative `total_cost_usd`.
 *
 * @remarks A total below the last one comes from a process that did not carry the conversation's
 * cost over, such as a resume on another account, so it counts whole.
 */
export function turnCost(lastTotal: number, total: number): number {
  return total >= lastTotal ? total - lastTotal : total;
}
