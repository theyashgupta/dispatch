import type { ActivityItem } from "../../../../shared/session-activity.js";
import {
  TRANSCRIPT_TEXT_MAX,
  type ChatEventBody,
  type ToolDetail,
} from "../../../../shared/transcript-events.js";
import { parseRateLimits } from "./app-server-reply.js";
import type { CodexLogLine } from "./codex-log.js";
import {
  turnFailure,
  type CodexFailure,
  type CodexId,
} from "./codex-protocol.js";

type Fields = Record<string, unknown>;
type Chat = NonNullable<CodexLogLine["chat"]>;
type Tokens = {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteInputTokens: number;
  outputTokens: number;
};
type Stored = CodexLogLine & { total?: Tokens; limited?: boolean };
function fields(value: unknown): Fields {
  return value && typeof value === "object" ? (value as Fields) : {};
}
function text(value: unknown) {
  return typeof value === "string" ? value : "";
}
function content(value: unknown) {
  return Array.isArray(value)
    ? value.map((part: unknown) => text(fields(part).text ?? part)).join("\n")
    : "";
}
function tool(
  item: Fields,
  done: boolean,
  name: string,
  summary: string,
  detail: ToolDetail,
  output: string,
): ChatEventBody {
  const denied = item.status === "declined";
  return {
    type: "tool",
    name,
    summary,
    detail,
    ...(done &&
      item.status !== "inProgress" && {
        result: {
          text: output.slice(0, TRANSCRIPT_TEXT_MAX),
          truncated: output.length > TRANSCRIPT_TEXT_MAX,
          isError:
            denied ||
            item.status === "failed" ||
            item.success === false ||
            (typeof item.exitCode === "number" && item.exitCode !== 0),
          ...(denied && { decision: "deny" as const }),
        },
      }),
  };
}
function bodyOf(item: Fields, done: boolean): ChatEventBody {
  switch (item.type) {
    case "userMessage":
      return { type: "user", text: content(item.content) };
    case "agentMessage":
      return { type: "assistant", text: text(item.text) };
    case "reasoning":
      return {
        type: "thinking",
        text: content(item.summary) || content(item.content),
      };
    case "contextCompaction":
      return { type: "compaction" };
    case "commandExecution": {
      const command = text(item.command);
      return tool(
        item,
        done,
        "Bash",
        command,
        { kind: "bash", command },
        text(item.aggregatedOutput),
      );
    }
    case "dynamicToolCall":
    case "mcpToolCall": {
      const name = text(item.tool);
      return tool(
        item,
        done,
        name,
        name,
        { kind: "other", input: JSON.stringify(item.arguments ?? {}) },
        text(fields(item.error).message) ||
          content(item.contentItems ?? fields(item.result).content),
      );
    }
    case "webSearch": {
      const pattern = text(item.query);
      return tool(
        item,
        done,
        "WebSearch",
        pattern,
        { kind: "search", pattern },
        "",
      );
    }
    case "fileChange": {
      const changes = Array.isArray(item.changes)
        ? item.changes.map(fields)
        : [];
      const path = changes.map((change) => text(change.path)).join(", ");
      const diff = changes.map((change) => text(change.diff)).join("\n");
      return tool(
        item,
        done,
        "Edit",
        path,
        {
          kind: "edit",
          path,
          added: diff.match(/^\+(?!\+\+)/gm)?.length ?? 0,
          removed: diff.match(/^-(?!-\x2d)/gm)?.length ?? 0,
          hunks: [],
          truncated: !!diff,
        },
        diff,
      );
    }
    default:
      return { type: "unknown", entryType: text(item.type) };
  }
}
function row<const E extends { type: string; turnId?: string } | undefined>(
  event: E,
  data: Omit<Stored, "event" | "n" | "at"> = {},
) {
  return { event, turnId: event?.turnId, ...data };
}
function breakdown(value: unknown): Tokens | undefined {
  const {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens = 0,
    outputTokens,
  } = fields(value);
  if (
    typeof inputTokens !== "number" ||
    typeof cachedInputTokens !== "number" ||
    typeof cacheWriteInputTokens !== "number" ||
    typeof outputTokens !== "number"
  )
    return;
  return {
    inputTokens,
    cachedInputTokens,
    cacheWriteInputTokens,
    outputTokens,
  };
}
function counts(t: Tokens) {
  return {
    input: t.inputTokens - t.cachedInputTokens,
    cacheRead: t.cachedInputTokens,
    cacheWrite: t.cacheWriteInputTokens ?? 0,
    output: t.outputTokens,
  };
}
const zero = {
  inputTokens: 0,
  cachedInputTokens: 0,
  cacheWriteInputTokens: 0,
  outputTokens: 0,
};

export function createCodexEvents(threadId: string) {
  const lengths = new Map<string, number>();
  const ended = new Set<string>();
  const sent = new Set<string>();
  const active = new Map<string, ActivityItem>();
  let current: string | undefined;
  let cancelled = false;
  let limited = false;
  let model: string | null = null;
  let contextMax: number | undefined;
  let total = zero;
  let base = zero;

  function restore(line: Stored) {
    const { chat, turnId, event, usage } = line;
    if (chat)
      lengths.set(
        chat.id,
        chat.op === "append"
          ? (lengths.get(chat.id) ?? 0) + chat.text.length
          : "text" in chat
            ? chat.text.length
            : 0,
      );
    if (usage?.model !== undefined) model = usage.model;
    if (usage?.contextMax !== undefined)
      contextMax = usage.contextMax ?? undefined;
    if (line.total) total = line.total;
    if (line.limited !== undefined) limited = line.limited;
    if (turnId && event?.type === "turn.started") {
      current = turnId;
      base = total;
    } else if (turnId && event?.type === "turn.ended") {
      ended.add(turnId);
      if (current === turnId) {
        current = undefined;
        limited = false;
        cancelled = false;
        active.clear();
      }
    }
  }
  function chat(id: string, body: ChatEventBody): Chat {
    return { op: lengths.has(id) ? "set" : "new", id, ...body };
  }
  function* itemRows(
    turnId: string,
    item: Fields,
    stage: "start" | "done" | "gap",
  ) {
    const key = text(item.id);
    if (!key || !item.type) return;
    const id = item.type === "agentMessage" ? key + ":0" : key;
    const length = lengths.get(id);
    const start = stage === "start";
    if (
      length !== undefined &&
      (start ||
        (stage === "gap" &&
          (item.type !== "agentMessage" || text(item.text).length <= length)))
    )
      return;
    const body = bodyOf(item, !start);
    if (body.type === "assistant" && body.text.length < (length ?? 0)) return;
    const data = { turnId, chat: chat(id, body) };
    if (stage === "gap") yield row(undefined, data);
    else if (body.type === "assistant" && start)
      yield row({ type: "chat", turnId, id: key }, data);
    else if (body.type === "tool" || body.type === "thinking") {
      if (start)
        active.set(
          key,
          body.type === "thinking"
            ? { kind: "model", label: "Thinking", thinking: true }
            : { kind: "tool", label: body.name, detail: body.summary },
        );
      else active.delete(key);
      yield row(
        { type: "activity", turnId, items: Array.from(active.values()) },
        data,
      );
    } else if (length === undefined || body.type === "assistant")
      yield row(undefined, data);
  }
  function* finish(turn: Fields, socket?: CodexFailure) {
    const turnId = text(turn.id);
    if (!turnId || current !== turnId || ended.has(turnId)) return;
    const type = "turn.ended";
    const durationMs = turn.durationMs;
    const record = chat(turnId + ":turn", {
      type: "turn",
      ...(typeof durationMs === "number" && { durationMs }),
    });
    const data = { chat: record };
    if (turn.status === "completed") {
      yield row(
        {
          type,
          turnId,
          status: "completed",
          code: "success",
          ...(contextMax !== undefined && { contextMax }),
        },
        data,
      );
    } else if (turn.status === "interrupted" || (socket && cancelled)) {
      yield row(
        { type, turnId, status: "cancelled", code: "interrupted" },
        socket
          ? {
              chat: chat(turnId + ":error", {
                type: "error",
                text: socket.message,
              }),
            }
          : data,
      );
    } else if (socket || turn.status === "failed") {
      const error = fields(turn.error);
      const failure = socket
        ? {
            kind: "transport" as const,
            code: socket.code,
            message: socket.message,
            retry: "now" as const,
          }
        : turnFailure(error.codexErrorInfo, text(error.message), limited);
      const problem = chat(turnId + ":error", {
        type: "error",
        text: failure.message,
      });
      if (!socket) yield row(undefined, { turnId, chat: problem });
      yield row(
        { type, turnId, status: "failed", code: failure.code, failure },
        socket ? { chat: problem } : data,
      );
    }
  }
  function* gap(turn: Fields) {
    const turnId = text(turn.id);
    if (!turnId) return;
    if (Array.isArray(turn.items))
      for (const item of turn.items)
        yield* itemRows(turnId, fields(item), "gap");
    yield* finish(turn);
  }
  function* session(value: unknown) {
    if (typeof value === "string")
      yield row(
        { type: "session", nativeId: threadId, model: value },
        { usage: { model: value } },
      );
  }
  function* reply(method: string, value: unknown, target?: string) {
    const result = fields(value);
    if (method === "turn/start" && target === threadId)
      sent.add(text(fields(result.turn).id));
    if (
      (method === "thread/start" || method === "thread/resume") &&
      fields(result.thread).id === threadId
    )
      yield* session(result.model);
  }
  function* push({
    method,
    params: p,
    id,
  }: {
    method: string;
    params: Fields;
    id?: CodexId;
  }) {
    if (p.threadId !== undefined && p.threadId !== threadId) return;
    if (method === "account/rateLimits/updated") {
      const limits = parseRateLimits({ ordinaryUsageAllowed: null, ...p });
      if (!limits) return;
      const windows = [limits.session, limits.weekly].flatMap((w) =>
        w
          ? [
              {
                label: w.windowDurationMins === 300 ? "5h" : "Week",
                percent: w.usedPercent,
                resetsAt:
                  w.resetsAt === null
                    ? null
                    : new Date(w.resetsAt * 1000).toISOString(),
              },
            ]
          : [],
      );
      yield row(undefined, {
        turnId: current,
        usage: { windows },
        limited: limits.rateLimitReachedType !== null,
      });
      return;
    }
    if (p.threadId !== threadId) return;
    const turn = fields(p.turn);
    const turnId = text(p.turnId ?? turn.id);
    switch (method) {
      case "thread/settings/updated":
        return yield* session(fields(p.threadSettings).model);
      case "model/rerouted":
        return yield* session(p.toModel);
      case "turn/started": {
        if (!turnId || current || ended.has(turnId)) return;
        yield row({
          type: "turn.started",
          turnId,
          source: sent.delete(turnId) ? "chat" : "terminal",
        });
        return;
      }
      case "turn/completed":
        return yield* finish(turn);
      case "thread/tokenUsage/updated": {
        const u = fields(p.tokenUsage);
        const next = breakdown(u.total);
        const last = breakdown(u.last);
        if (!next || !last || !turnId) return;
        const now = counts(next);
        const before = counts(base);
        const usage = {
          tokens: counts(last),
          model,
          contextMax:
            typeof u.modelContextWindow === "number"
              ? u.modelContextWindow
              : null,
        };
        const data = { turnId, usage, total: next };
        if (turnId !== current) {
          if (!current) yield row(undefined, data);
          return;
        }
        yield row(
          {
            type: "usage",
            turnId,
            from: "message",
            messageId: turnId,
            model,
            usage: {
              input_tokens: now.input - before.input,
              cache_read_input_tokens: now.cacheRead - before.cacheRead,
              cache_creation_input_tokens: now.cacheWrite - before.cacheWrite,
              output_tokens: now.output - before.output,
            },
          },
          data,
        );
        return;
      }
      case "serverRequest/resolved":
        if (typeof p.requestId === "number" || typeof p.requestId === "string")
          yield row({
            type: "request.resolved",
            turnId: current,
            requestId: String(p.requestId),
          });
        return;
    }
    if (!turnId || turnId !== current) return;
    switch (method) {
      case "item/started":
      case "item/completed":
        yield* itemRows(
          turnId,
          fields(p.item),
          method === "item/started" ? "start" : "done",
        );
        return;
      case "item/agentMessage/delta": {
        const key = text(p.itemId) + ":0";
        if (!lengths.has(key) || typeof p.delta !== "string") return;
        yield row(
          { type: "chat", turnId, text: p.delta, index: 0 },
          { chat: { op: "append", id: key, text: p.delta } },
        );
        return;
      }
      case "item/commandExecution/requestApproval":
      case "item/fileChange/requestApproval": {
        if (id === undefined || !p.itemId) return;
        const bash = method === "item/commandExecution/requestApproval";
        const input: Fields = bash
          ? { command: p.command }
          : p.grantRoot
            ? { path: p.grantRoot }
            : {};
        const suggestions: unknown[] = [];
        yield row({
          type: "request.opened",
          turnId,
          requestId: String(id),
          toolUseId: text(p.itemId),
          toolName: bash ? "Bash" : "Edit",
          input,
          suggestions,
          description: text(p.reason),
        });
      }
    }
  }
  return {
    restore,
    push,
    reply,
    gap,
    cancel() {
      if (current) cancelled = true;
    },
    onFailure: (error: CodexFailure) => finish({ id: current }, error),
  };
}
