import type { ActivityItem } from "../../../../shared/session-activity.js";
import {
  TRANSCRIPT_TEXT_MAX,
  type ChatEventBody,
  type ToolDetail,
} from "../../../../shared/transcript-events.js";
import { parseRateLimits } from "./app-server-reply.js";
import type { CodexLogLine } from "./codex-log.js";
import {
  failure,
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
      let added = 0;
      let removed = 0;
      for (const change of changes) {
        const raw = text(change.diff);
        const kind = fields(change.kind).type;
        if (kind === "add" || kind === "delete") {
          const count = raw
            ? raw.split("\n").length - Number(raw.endsWith("\n"))
            : 0;
          if (kind === "add") added += count;
          else removed += count;
        } else {
          added += raw.match(/^\+(?!\+\+)/gm)?.length ?? 0;
          removed += raw.match(/^-(?!-\x2d)/gm)?.length ?? 0;
        }
      }
      return tool(
        item,
        done,
        "Edit",
        path,
        {
          kind: "edit",
          path,
          added,
          removed,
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
function difference(a: Tokens, b: Tokens): Tokens {
  return {
    inputTokens: a.inputTokens - b.inputTokens,
    cachedInputTokens: a.cachedInputTokens - b.cachedInputTokens,
    cacheWriteInputTokens: a.cacheWriteInputTokens - b.cacheWriteInputTokens,
    outputTokens: a.outputTokens - b.outputTokens,
  };
}

function lengthOf(body: ChatEventBody) {
  if (body.type === "tool") return body.result?.text.length ?? -1;
  return "text" in body ? body.text.length : 0;
}

function finishedItem(item: Fields) {
  if (item.type === "agentMessage" || item.type === "reasoning")
    return typeof item.completedAtMs === "number";
  return (
    item.type === "userMessage" ||
    ["completed", "failed", "declined", "cancelled", "interrupted"].includes(
      text(item.status),
    ) ||
    typeof item.completedAtMs === "number"
  );
}

export function createCodexEvents(threadId: string) {
  const lengths = new Map<string, number>();
  const ended = new Set<string>();
  const disconnected = new Set<string>();
  const sent = new Set<string>();
  const active = new Map<string, ActivityItem>();
  let current: string | undefined;
  let socketFailed = false;
  let cancelled = false;
  let limited = false;
  let model: string | null = null;
  let contextMax: number | undefined;
  let total: Tokens | undefined;
  let base: Tokens | undefined;
  let previousWindows: NonNullable<NonNullable<Stored["usage"]>["windows"]> =
    [];

  function restore(line: Stored) {
    const { chat, turnId, event, usage } = line;
    if (chat)
      lengths.set(
        chat.id,
        chat.op === "append"
          ? (lengths.get(chat.id) ?? 0) + chat.text.length
          : lengthOf(chat),
      );
    if (usage?.model !== undefined) model = usage.model;
    if (usage?.contextMax !== undefined)
      contextMax = usage.contextMax ?? undefined;
    if (usage?.windows) previousWindows = usage.windows;
    if (line.total) {
      if (current && !base && usage?.tokens) {
        const { input, output, cacheRead, cacheWrite } = usage.tokens;
        base = difference(line.total, {
          inputTokens: input + cacheRead,
          cachedInputTokens: cacheRead,
          cacheWriteInputTokens: cacheWrite,
          outputTokens: output,
        });
      }
      total = line.total;
    }
    if (line.limited !== undefined) limited = line.limited;
    if (turnId && event?.type === "turn.started") {
      current = turnId;
      base = undefined;
    } else if (turnId && event?.type === "turn.ended") {
      ended.add(turnId);
      if (chat?.op === "new" && chat.type === "error") disconnected.add(turnId);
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
    if (start && length !== undefined) return;
    const body = bodyOf(item, !start);
    if (
      length !== undefined &&
      (lengthOf(body) < length ||
        (stage === "gap" && lengthOf(body) === length))
    )
      return;
    const data = { turnId, chat: chat(id, body) };
    if (stage === "gap" || turnId !== current) yield row(undefined, data);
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
      const retryAt =
        failure.kind === "limit"
          ? previousWindows.reduce<string | undefined>((latest, window) => {
              const reset = window.resetsAt;
              return window.percent >= 100 &&
                reset &&
                (!latest || reset > latest)
                ? reset
                : latest;
            }, undefined)
          : undefined;
      const problem = chat(turnId + ":error", {
        type: "error",
        text: failure.message,
      });
      if (!socket) yield row(undefined, { turnId, chat: problem });
      yield row(
        {
          type,
          turnId,
          status: "failed",
          code: failure.code,
          failure: retryAt ? { ...failure, retryAt } : failure,
        },
        socket ? { chat: problem } : data,
      );
    }
  }
  function* adopt(turnId: string) {
    if (!socketFailed && turnId && !current && !ended.has(turnId))
      yield row({ type: "turn.started", turnId, source: "terminal" });
  }
  function* gap(turn: Fields, finalText?: Set<string>, allowAdoption = true) {
    const turnId = text(turn.id);
    if (!turnId) return;
    const running = turn.status === "inProgress";
    if (running && allowAdoption) yield* adopt(turnId);
    if (Array.isArray(turn.items)) {
      for (const value of turn.items) {
        const item = fields(value);
        if (running && !finishedItem(item)) continue;
        if (
          item.type === "agentMessage" &&
          typeof item.text === "string" &&
          (turn.status === "completed" ||
            typeof item.completedAtMs === "number")
        )
          finalText?.add(text(item.id));
        yield* itemRows(turnId, item, "gap");
      }
    }
    if (running) return;
    if (current === turnId) yield* finish(turn);
    else if (["completed", "interrupted", "failed"].includes(text(turn.status)))
      ended.add(turnId);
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
    ) {
      if (method === "thread/resume") socketFailed = false;
      yield* session(result.model);
    }
  }
  function* push(
    {
      method,
      params: p,
      id,
    }: {
      method: string;
      params: Fields;
      id?: CodexId;
    },
    finalText?: ReadonlySet<string>,
  ) {
    if (p.threadId !== undefined && p.threadId !== threadId) return;
    if (method === "account/rateLimits/updated") {
      const limits = parseRateLimits({ ordinaryUsageAllowed: null, ...p });
      if (!limits) return;
      const windows = [limits.session, limits.weekly].flatMap((w, index) =>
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
          : previousWindows.filter(
              (window) => window.label === (index === 0 ? "5h" : "Week"),
            ),
      );
      yield row(undefined, {
        turnId: current,
        usage: { windows },
        limited: limited || limits.rateLimitReachedType !== null,
      });
      return;
    }
    if (p.threadId !== threadId) return;
    const turn = fields(p.turn);
    const turnId = text(p.turnId ?? turn.id);
    if (method === "item/agentMessage/delta" && finalText?.has(text(p.itemId)))
      return;
    if (
      current &&
      turnId &&
      current !== turnId &&
      !ended.has(turnId) &&
      [
        "turn/started",
        "turn/completed",
        "item/started",
        "item/completed",
        "item/agentMessage/delta",
        "item/commandExecution/requestApproval",
        "item/fileChange/requestApproval",
      ].includes(method)
    ) {
      cancelled = false;
      yield* finish(
        { id: current },
        failure("transport", "lost", "The Codex turn was lost."),
      );
      if (method !== "turn/started") yield* adopt(turnId);
    }
    switch (method) {
      case "thread/settings/updated":
        return yield* session(fields(p.threadSettings).model);
      case "model/rerouted":
        return yield* session(p.toModel);
      case "turn/started": {
        if (!turnId || current === turnId || ended.has(turnId)) return;
        socketFailed = false;
        yield row({
          type: "turn.started",
          turnId,
          source: sent.delete(turnId) ? "chat" : "terminal",
        });
        return;
      }
      case "turn/completed":
        if (["completed", "failed", "interrupted"].includes(text(turn.status)))
          yield* adopt(text(turn.id));
        return yield* finish(turn);
      case "thread/tokenUsage/updated": {
        const u = fields(p.tokenUsage);
        const next = breakdown(u.total);
        const last = breakdown(u.last);
        if (!next || !last || !turnId) return;
        if (
          total &&
          Object.values(difference(next, total)).every((value) => value === 0)
        )
          return;
        const now = counts(base ? difference(next, base) : last);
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
              input_tokens: now.input,
              cache_read_input_tokens: now.cacheRead,
              cache_creation_input_tokens: now.cacheWrite,
              output_tokens: now.output,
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
    if (!turnId) return;
    const late =
      disconnected.has(turnId) ||
      (finalText !== undefined && ended.has(turnId));
    switch (method) {
      case "item/started":
      case "item/completed": {
        const item = fields(p.item);
        if (!text(item.id) || !text(item.type)) return;
        yield* adopt(turnId);
        if (turnId === current || late)
          yield* itemRows(
            turnId,
            item,
            method === "item/started" ? "start" : "done",
          );
        return;
      }
      case "item/agentMessage/delta": {
        if (!text(p.itemId) || typeof p.delta !== "string") return;
        yield* adopt(turnId);
        if (turnId !== current && !late) return;
        const key = text(p.itemId) + ":0";
        const delta = p.delta;
        yield row(
          turnId === current
            ? { type: "chat", turnId, text: delta, index: 0 }
            : undefined,
          {
            turnId,
            chat: lengths.has(key)
              ? { op: "append", id: key, text: delta }
              : chat(key, { type: "assistant", text: delta }),
          },
        );
        return;
      }
      case "item/commandExecution/requestApproval":
      case "item/fileChange/requestApproval": {
        if (id === undefined || !text(p.itemId)) return;
        yield* adopt(turnId);
        if (turnId !== current && !disconnected.has(turnId)) return;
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
    onFailure(error: CodexFailure) {
      socketFailed = true;
      return finish({ id: current }, error);
    },
  };
}
