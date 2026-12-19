import {
  type ChatEvent,
  type ChatEventBody,
  type DiffHunk,
  type QuestionItem,
  type TodoItem,
  type TodoStatus,
  type SubagentRun,
  type ToolDetail,
  type ToolResult,
  type TranscriptFormat,
  type UserDecision,
} from "../../../../shared/transcript-events.js";
import { isInterruptMarker } from "./claude-transcript-turn.js";
import { shortDuration } from "../../../../shared/chat-view.js";

const TEXT_MAX = 64 * 1024;
const RESULT_MAX = 16 * 1024;
const OTHER_INPUT_MAX = 2 * 1024;
const NOTICE_MAX = 500;
const ANSI_SGR = new RegExp(String.fromCharCode(27) + "\\[[0-9;:]*m", "g");
const SUMMARY_MAX = 80;
const DIFF_LINES_MAX = 400;
const FIELD_MAX = 8 * 1024;
const IDS_MAX = 20_000;
const PENDING_TOOLS_MAX = 256;
const DIFF_LINE_MAX = 2 * 1024;
const TRUNCATED = "\n[truncated]";
const AGENT_ID = /^[\w-]{1,64}$/;

/** Skip warnings for known bookkeeping types so new types are easy to find. */
const KNOWN_QUIET_TYPES = new Set([
  "attachment",
  "file-history-snapshot",
  "file-history-delta",
  "queue-operation",
  "last-prompt",
  "mode",
  "permission-mode",
  "session-owner",
  "atis-latch",
  "api-request-route",
  "api-request",
  "api-request-shape",
  "api-request-blob",
  "data-flow-records",
  "data-flow-incomplete",
  "artifact-autoreact-ledger",
  "continued-in",
  "ai-title",
  "custom-title",
  "tools-used",
  "pr-link",
  "derived-from",
  "summary",
  "tag",
  "agent-name",
]);

const TODO_STATUSES = new Set<TodoStatus>([
  "pending",
  "in_progress",
  "completed",
]);

const WRAPPER_TAGS =
  /<\/?(local-command-[a-z]+|task-notification|system-reminder)>/g;

const TAG_BLOCK = /<([a-z][\w-]*)>[\s\S]*?<\/\1>/;

const LEADING_TAG_BLOCK = /^<([a-z][\w-]*)>[\s\S]*?<\/\1>/;

const TASK_NOTICE_START = /^(?=<task-notification>)/m;

const PASTED =
  /<pasted_content(?: id="([^"]*)")?>\n?([\s\S]*?)\n?<\/pasted_content(?: id="\1")?>/g;

type Json = Record<string, unknown>;
type ToolEvent = Extract<ChatEvent, { type: "tool" }>;
type EditDetail = Extract<ToolDetail, { kind: "edit" }>;

export interface MapperState {
  seq: number;
  reportedCost: number;
  pendingCost?: number;
  compaction?: Extract<ChatEvent, { type: "compaction" }>;
}

export interface TranscriptMapper {
  push(line: string): ChatEvent[];
  format(): TranscriptFormat;
  state(): MapperState;
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const str = (value: unknown): string =>
  typeof value === "string" ? value : "";

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Cut a text at `max` characters and mark the cut. */
function cap(text: string, max = TEXT_MAX): string {
  return text.length > max ? text.slice(0, max) + TRUNCATED : text;
}

/** A string tool input field, cut at the field cap. */
function field(value: unknown): string {
  return cap(str(value), FIELD_MAX);
}

/** The first line of a text, trimmed and cut at the summary length. */
function oneLine(text: string, max = SUMMARY_MAX): string {
  const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
}

/** Join a summary prefix and an argument, or return the prefix alone when the argument is empty. */
function label(prefix: string, arg: string): string {
  return arg === "" ? prefix : `${prefix} ${arg}`;
}

/** The lines of a text, where a final newline ends the last line instead of starting an empty one. */
function textLines(text: string): string[] {
  return text === "" ? [] : text.replace(/\n$/, "").split("\n");
}

/** Diff lines of a whole old and new text, with the common head and tail kept as context. */
function linesDiff(oldText: string, newText: string): DiffHunk {
  const a = textLines(oldText);
  const b = textLines(newText);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  return {
    oldStart: 0,
    newStart: 0,
    lines: [
      ...a.slice(0, head).map((l) => " " + l),
      ...a.slice(head, a.length - tail).map((l) => "-" + l),
      ...b.slice(head, b.length - tail).map((l) => "+" + l),
      ...a.slice(a.length - tail).map((l) => " " + l),
    ],
  };
}

/** Count the added and removed lines of hunks and cut them at the per-tool line cap. */
function editDetail(path: string, hunks: DiffHunk[]): EditDetail {
  let added = 0;
  let removed = 0;
  let budget = DIFF_LINES_MAX;
  let truncated = false;
  const kept: DiffHunk[] = [];
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith("+")) added++;
      else if (line.startsWith("-")) removed++;
    }
    if (budget <= 0) {
      truncated = true;
      continue;
    }
    if (hunk.lines.length > budget) truncated = true;
    const lines = hunk.lines.slice(0, budget).map((line) => {
      if (line.length <= DIFF_LINE_MAX) return line;
      truncated = true;
      return line.slice(0, DIFF_LINE_MAX);
    });
    kept.push({ ...hunk, lines });
    budget -= hunk.lines.length;
  }
  return { kind: "edit", path, added, removed, hunks: kept, truncated };
}

/** Read `structuredPatch` hunks from a tool result, or null when there are none. */
function patchHunks(toolUseResult: unknown): DiffHunk[] | null {
  if (!isObject(toolUseResult)) return null;
  const patch = toolUseResult.structuredPatch;
  if (!Array.isArray(patch) || patch.length === 0) return null;
  return patch.filter(isObject).map((h) => ({
    oldStart: num(h.oldStart) ?? 0,
    newStart: num(h.newStart) ?? 0,
    lines: Array.isArray(h.lines) ? h.lines.map(str) : [],
  }));
}

/** The text of a tool result content, with image parts as a placeholder. */
function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isObject)
    .map((part) => (part.type === "image" ? "[image]" : str(part.text)))
    .join("\n");
}

/**
 * The choice a person made on a tool call, from the `permissionDecision` of its result entry.
 *
 * @remarks Only `user_reject` and a `user_temporary` with a `grantScope` are a person's answer; a
 * session rule hit is `user_temporary` without a `grantScope`, and like config, hook, classifier and
 * mode decisions it is automatic and gives no decision.
 */
function userDecision(value: unknown): UserDecision | undefined {
  if (!isObject(value)) return undefined;
  if (value.source === "user_reject") return "deny";
  if (value.source !== "user_temporary") return undefined;
  if (value.grantScope === "session") return "allow_session";
  return value.grantScope === "once" ? "allow_once" : undefined;
}

/** The subagent run a Task or Agent result reports, or undefined when it names no valid agent. */
function subagentRun(
  toolUseResult: unknown,
  result: ToolResult,
): SubagentRun | undefined {
  if (!isObject(toolUseResult)) return undefined;
  const id = str(toolUseResult.agentId);
  if (!AGENT_ID.test(id)) return undefined;
  if (toolUseResult.status === "async_launched")
    return { id, state: "running" };
  return {
    id,
    state: result.isError ? "failed" : "done",
    ...(result.at === undefined ? {} : { endedAt: result.at }),
  };
}

/** The text of a notice, with the wrapper tags removed and cut short. */
function noticeText(text: string): string {
  const plain = text.replace(ANSI_SGR, "").replace(WRAPPER_TAGS, "").trim();
  return plain.length > NOTICE_MAX ? plain.slice(0, NOTICE_MAX) + "…" : plain;
}

/**
 * One notice line per `<task-notification>` block: its summary, a failed or stopped status, and the duration.
 *
 * @remarks Fields are read outside the free `<result>` text, because it can quote tags: the summary
 * and status before it, the duration from `<usage>` after it. A block without a summary is dropped,
 * so its ids, paths and note never show.
 */
function taskNotices(text: string): ChatEventBody[] {
  const blocks = text
    .replace(ANSI_SGR, "")
    .split(TASK_NOTICE_START)
    .filter((block) => block.startsWith("<task-notification>"));
  return blocks.flatMap((block): ChatEventBody[] => {
    const head = block.split("<result>", 1)[0];
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(head)?.[1]?.trim();
    if (!summary) return [];
    const status = /<status>([^<]*)<\/status>/.exec(head)?.[1]?.trim() ?? "";
    const tail = block.slice(block.lastIndexOf("</result>") + 1);
    const ms = /<duration_ms>(\d+)<\/duration_ms>/.exec(tail)?.[1];
    const parts = [oneLine(summary, NOTICE_MAX)];
    if (
      (status === "failed" || status === "stopped") &&
      !summary.includes(status)
    )
      parts.push(status);
    if (ms !== undefined) parts.push(shortDuration(Number(ms)));
    return [{ type: "notice", text: parts.join(" · ") }];
  });
}

/**
 * Map one user text to its event bodies: a slash command, notices or a plain message.
 *
 * @remarks Claude Code writes a stop as a user entry "[Request interrupted by user]" (or "... for tool use]"),
 * so it is shown as a notice, not as a message the person typed. A long paste arrives wrapped in a
 * `pasted_content` tag, which is removed so the pasted text and any attached file path show; a
 * message that is only a paste stays a message, whatever the pasted text starts with. A tag block
 * that no rule reads is hidden when it is a notice or when the entry `origin` says no person typed it.
 * @param origin - The entry `origin.kind`, or "" for an entry written before Claude Code recorded it.
 */
function userTextBodies(raw: string, origin: string): ChatEventBody[] {
  if (origin === "task-notification") return taskNotices(raw.trimStart());
  const unwrapped = raw.replace(PASTED, "$2");
  const text = unwrapped === raw ? raw : unwrapped.trim();
  if (text !== raw && /^\s*<pasted_content[ >]/.test(raw))
    return [{ type: "user", text: cap(text) }];
  const trimmed = text.trimStart();
  if (/^<command-(name|message|args)>/.test(trimmed)) {
    const name = /<command-name>([\s\S]*?)<\/command-name>/.exec(trimmed)?.[1];
    const message = /<command-message>([\s\S]*?)<\/command-message>/.exec(
      trimmed,
    )?.[1];
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(trimmed)?.[1];
    const command = (name ?? message ?? "").trim().replace(/^\/*/, "/");
    return [{ type: "user", text: cap(label(command, (args ?? "").trim())) }];
  }
  if (
    /^<(local-command-[a-z]+|task-notification|system-reminder)>/.test(trimmed)
  ) {
    if (
      origin === "human" ||
      !TAG_BLOCK.test(trimmed.replace(WRAPPER_TAGS, ""))
    )
      return [{ type: "notice", text: noticeText(trimmed) }];
    return trimmed.startsWith("<task-notification>")
      ? taskNotices(trimmed)
      : [];
  }
  if (isInterruptMarker(trimmed))
    return [{ type: "notice", text: "Stopped by you" }];
  if (origin !== "" && origin !== "human" && LEADING_TAG_BLOCK.test(trimmed))
    return [];
  return [{ type: "user", text: cap(text) }];
}

/** The text of a user message content: a string, or its text parts joined. */
function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter(isObject)
    .map((part) => str(part.text))
    .join("\n");
}

/**
 * Build the stateful mapper of one transcript file from its JSONL lines to chat events.
 *
 * @remarks
 * `push` returns the events a line added plus the tool events it changed in place, so a cache can
 * bump the revision of each.
 * `onUnknownType` lets the caller log new top-level types without adding chat rows.
 * `from` resumes at a `state()` taken before a line, so re-reading from that line repeats its seqs.
 * `sidechain` keeps sidechain lines and drops user texts, because a subagent's first prompt repeats
 * the prompt of the Task row. `hidden` holds the uuids of user lines the person took back; such a
 * line and the interrupt marker right after it map to no event.
 * Pending compaction summaries resume with the mapper. The caller supplies `clearedFrom` to keep provider logic outside the domain.
 */
export function createTranscriptMapper(opts: {
  cwd: string;
  from?: MapperState;
  onUnknownType?: (type: string) => void;
  sidechain?: boolean;
  clearedFrom?: (entry: object) => string | null;
  hidden?: ReadonlySet<string>;
}): TranscriptMapper {
  const prefix = opts.cwd === "" ? null : opts.cwd.replace(/\/+$/, "") + "/";
  const ids = new Set<string>();
  const tools = new Map<string, ToolEvent>();
  let seq = opts.from?.seq ?? 0;
  let unknownCount = 0;
  let reportedCost = opts.from?.reportedCost ?? 0;
  let pendingCost = opts.from?.pendingCost;
  let compaction: Extract<ChatEvent, { type: "compaction" }> | null = opts.from
    ?.compaction
    ? { ...opts.from.compaction }
    : null;
  let afterHidden = false;

  const rel = (path: string): string =>
    prefix !== null && path.startsWith(prefix)
      ? path.slice(prefix.length)
      : path;

  function make(
    id: string,
    body: ChatEventBody,
    at: unknown,
  ): ChatEvent | null {
    if (ids.has(id) || (body.type === "user" && body.text.trim() === ""))
      return null;
    ids.add(id);
    if (ids.size > IDS_MAX) ids.delete(ids.values().next().value as string);
    const event = { ...body, id, seq: seq++ } as ChatEvent;
    if (typeof at === "string") event.at = at;
    return event;
  }

  function unknown(entryType: string, at?: unknown): ChatEvent[] {
    unknownCount++;
    const event = make(`unknown:${seq}`, { type: "unknown", entryType }, at);
    return event ? [event] : [];
  }

  function toolBody(
    name: string,
    input: Json,
  ): { summary: string; detail: ToolDetail } {
    switch (name) {
      case "Bash": {
        const command = cap(str(input.command));
        const description = field(input.description);
        return {
          summary: label("Bash", oneLine(description || command)),
          detail: {
            kind: "bash",
            command,
            ...(description ? { description } : {}),
          },
        };
      }
      case "Read": {
        const path = rel(field(input.file_path));
        return { summary: label("Read", path), detail: { kind: "read", path } };
      }
      case "Edit":
      case "Write":
      case "MultiEdit":
      case "NotebookEdit": {
        const path = rel(field(input.file_path ?? input.notebook_path));
        const hunks =
          name === "Write"
            ? [{ ...linesDiff("", field(input.content)), newStart: 1 }]
            : name === "NotebookEdit"
              ? [linesDiff("", field(input.new_source))]
              : name === "MultiEdit"
                ? (Array.isArray(input.edits) ? input.edits : [])
                    .filter(isObject)
                    .map((e) =>
                      linesDiff(field(e.old_string), field(e.new_string)),
                    )
                : [linesDiff(field(input.old_string), field(input.new_string))];
        const detail = editDetail(path, hunks);
        return { summary: editSummary(name, detail), detail };
      }
      case "Grep":
      case "Glob": {
        const pattern = field(input.pattern);
        const path =
          input.path === undefined ? undefined : rel(field(input.path));
        const shown = name === "Grep" ? `"${pattern}"` : pattern;
        return {
          summary: oneLine(label(name, path ? `${shown} in ${path}` : shown)),
          detail: { kind: "search", pattern, ...(path ? { path } : {}) },
        };
      }
      case "WebFetch": {
        const target = field(input.url);
        let host = target;
        try {
          host = new URL(target).hostname;
        } catch {}
        return {
          summary: oneLine(label("WebFetch", host)),
          detail: { kind: "fetch", target },
        };
      }
      case "WebSearch": {
        const target = field(input.query);
        return {
          summary: oneLine(`WebSearch "${target}"`),
          detail: { kind: "fetch", target },
        };
      }
      case "Agent":
      case "Task": {
        const description = field(input.description);
        const agentType = field(input.subagent_type);
        return {
          summary: label(name, oneLine(description)),
          detail: {
            kind: "task",
            description,
            prompt: cap(str(input.prompt)),
            ...(agentType ? { agentType } : {}),
          },
        };
      }
      case "TodoWrite": {
        const todos: TodoItem[] = (
          Array.isArray(input.todos) ? input.todos : []
        )
          .filter(isObject)
          .map((t) => ({
            content: field(t.content),
            status: TODO_STATUSES.has(t.status as TodoStatus)
              ? (t.status as TodoStatus)
              : "pending",
          }));
        const done = todos.filter((t) => t.status === "completed").length;
        return {
          summary: `Todos ${done}/${todos.length} done`,
          detail: { kind: "todos", todos },
        };
      }
      case "AskUserQuestion": {
        const questions: QuestionItem[] = (
          Array.isArray(input.questions) ? input.questions : []
        )
          .filter(isObject)
          .map((q, index) => {
            const choices = (Array.isArray(q.options) ? q.options : []).map(
              (o) => {
                const label = isObject(o) ? field(o.label) : field(o);
                const description = isObject(o) ? field(o.description) : "";
                return description ? { label, description } : { label };
              },
            );
            return {
              id: String(index),
              allowOther: true,
              choices,
              question: field(q.question),
              options: choices.map((choice) => choice.label),
              multiSelect: q.multiSelect === true,
            };
          });
        return {
          summary: label("Question", oneLine(questions[0]?.question ?? "")),
          detail: { kind: "question", questions },
        };
      }
      case "ExitPlanMode":
        return {
          summary: "Plan ready for approval",
          detail: { kind: "plan", plan: cap(str(input.plan)) },
        };
      default:
        return otherBody(name, input);
    }
  }

  function toolEvent(part: Json, server: boolean, at: unknown): ChatEvent[] {
    const id = str(part.id);
    const name = str(part.name) || "tool";
    const input = isObject(part.input) ? part.input : {};
    const { summary, detail } = server
      ? otherBody(name, input)
      : toolBody(name, input);
    const event = make(id, { type: "tool", name, summary, detail }, at);
    if (!event) return [];
    tools.set(id, event as ToolEvent);
    if (tools.size > PENDING_TOOLS_MAX)
      tools.delete(tools.keys().next().value as string);
    return [event];
  }

  function attach(
    toolUseId: string,
    result: { text: string; isError: boolean },
    at: unknown,
    toolUseResult?: unknown,
    decision?: UserDecision,
  ): ChatEvent | null {
    const tool = tools.get(toolUseId);
    if (!tool) return null;
    tools.delete(toolUseId);
    tool.result = {
      text: cap(result.text, RESULT_MAX),
      isError: result.isError,
      truncated: result.text.length > RESULT_MAX,
      ...(typeof at === "string" ? { at } : {}),
      ...(decision === undefined ? {} : { decision }),
    };
    if (tool.detail.kind === "task") {
      const agent = subagentRun(toolUseResult, tool.result);
      if (agent) tool.detail.agent = agent;
      else if (tool.detail.agent && result.isError)
        tool.detail.agent = { ...tool.detail.agent, state: "failed" };
    }
    const hunks = patchHunks(toolUseResult);
    if (hunks !== null && tool.detail.kind === "edit") {
      tool.detail = editDetail(tool.detail.path, hunks);
      tool.summary = editSummary(tool.name, tool.detail);
    }
    return tool;
  }

  function user(entry: Json): ChatEvent[] {
    const uuid = str(entry.uuid) || `entry:${seq}`;
    const at = entry.timestamp;
    const content = isObject(entry.message) ? entry.message.content : undefined;
    const origin = isObject(entry.origin) ? str(entry.origin.kind) : "";
    const texts = (i: number, text: string): ChatEvent[] =>
      userTextBodies(text, origin).flatMap((body, k) => {
        const event = make(
          k === 0 ? `${uuid}:${i}` : `${uuid}:${i}:${k}`,
          body,
          at,
        );
        return event ? [event] : [];
      });
    if (typeof content === "string")
      return opts.sidechain ? [] : texts(0, content);
    if (!Array.isArray(content)) return unknown("user", at);
    const parts = content.filter(isObject);
    const results = parts.filter((p) => p.type === "tool_result").length;
    const decision =
      results === 1 ? userDecision(entry.permissionDecision) : undefined;
    const out: ChatEvent[] = [];
    parts.forEach((part, i) => {
      let event: ChatEvent | null = null;
      if ((part.type === "text" || part.type === "image") && opts.sidechain)
        return;
      if (part.type === "text") out.push(...texts(i, str(part.text)));
      else if (part.type === "image")
        event = make(`${uuid}:${i}`, { type: "user", text: "[image]" }, at);
      else if (part.type === "tool_result")
        event = attach(
          str(part.tool_use_id),
          { text: resultText(part.content), isError: part.is_error === true },
          at,
          results === 1 ? entry.toolUseResult : undefined,
          decision,
        );
      else out.push(...unknown(`user:${str(part.type)}`, at));
      if (event) out.push(event);
    });
    return out;
  }

  function assistant(entry: Json): ChatEvent[] {
    const uuid = str(entry.uuid) || `entry:${seq}`;
    const at = entry.timestamp;
    const message = isObject(entry.message) ? entry.message : {};
    const parts = (
      Array.isArray(message.content) ? message.content : []
    ).filter(isObject);
    if (message.model === "<synthetic>" || entry.isApiErrorMessage === true) {
      const text = parts.map((p) => str(p.text)).join("\n") || "API error";
      const event = make(`${uuid}:0`, { type: "error", text: cap(text) }, at);
      return event ? [event] : [];
    }
    const out: ChatEvent[] = [];
    parts.forEach((part, i) => {
      const type = str(part.type);
      let event: ChatEvent | null = null;
      if (type === "text")
        event = make(
          `${uuid}:${i}`,
          { type: "assistant", text: cap(str(part.text)) },
          at,
        );
      else if (type === "thinking") {
        const durationMs = num(entry.thinkingDurationMs);
        event = make(
          `${uuid}:${i}`,
          {
            type: "thinking",
            text: cap(str(part.thinking)),
            ...(durationMs === undefined ? {} : { durationMs }),
          },
          at,
        );
      } else if (type === "tool_use" || type === "server_tool_use")
        out.push(...toolEvent(part, type === "server_tool_use", at));
      else if (type.endsWith("_tool_result"))
        event = attach(
          str(part.tool_use_id),
          { text: "(result not shown)", isError: false },
          at,
        );
      else out.push(...unknown(`assistant:${type}`, at));
      if (event) out.push(event);
    });
    return out;
  }

  function system(entry: Json): ChatEvent[] {
    const subtype = str(entry.subtype);
    const uuid = str(entry.uuid) || `entry:${seq}`;
    const at = entry.timestamp;
    const one = (body: ChatEventBody): ChatEvent[] => {
      const event = make(uuid, body, at);
      return event ? [event] : [];
    };
    if (subtype === "compact_boundary") {
      const meta = isObject(entry.compactMetadata) ? entry.compactMetadata : {};
      const trigger = str(meta.trigger);
      const preTokens = num(meta.preTokens);
      const out = one({
        type: "compaction",
        ...(trigger ? { trigger } : {}),
        ...(preTokens === undefined ? {} : { preTokens }),
      });
      compaction = (out[0] as typeof compaction) ?? null;
      return out;
    }
    if (subtype === "turn_duration") {
      const durationMs = num(entry.durationMs);
      let costUsd: number | undefined;
      if (pendingCost !== undefined) {
        costUsd =
          pendingCost >= reportedCost
            ? pendingCost - reportedCost
            : pendingCost;
        reportedCost = pendingCost;
        pendingCost = undefined;
      }
      return one({
        type: "turn",
        ...(durationMs === undefined ? {} : { durationMs }),
        ...(costUsd === undefined ? {} : { costUsd }),
      });
    }
    if (subtype === "stop_hook_summary") {
      const errors = Array.isArray(entry.hookErrors) ? entry.hookErrors : [];
      if (errors.length === 0) return [];
      const text = errors
        .map((e) => (typeof e === "string" ? e : JSON.stringify(e)))
        .join("\n");
      return one({ type: "error", text: cap(text, RESULT_MAX) });
    }
    if (subtype === "api_error" || entry.level === "error") {
      const text = str(entry.content) || subtype || "error";
      return one({ type: "error", text: cap(noticeText(text), RESULT_MAX) });
    }
    const text = noticeText(str(entry.content));
    if (
      text !== "" ||
      subtype === "local_command" ||
      subtype === "informational" ||
      subtype === "scheduled_task_fire" ||
      subtype === "away_summary"
    )
      return one({ type: "notice", text });
    return unknown(`system:${subtype}`, at);
  }

  function compactSummary(entry: Json): ChatEvent[] {
    const target = compaction;
    compaction = null;
    if (target === null) return [];
    const text = messageText(
      isObject(entry.message) ? entry.message.content : undefined,
    ).trim();
    if (text === "") return [];
    target.summary = cap(text);
    return [target];
  }

  function entryEvents(entry: Json): ChatEvent[] {
    const type = str(entry.type);
    if (type === "user" && entry.isCompactSummary === true)
      return compactSummary(entry);
    if (type === "user" || type === "assistant") {
      if (
        entry.isMeta === true ||
        (entry.isSidechain === true && !opts.sidechain) ||
        entry.isCompactSummary === true
      )
        return [];
      const follows = afterHidden;
      afterHidden = false;
      if (type === "user") {
        if (opts.hidden?.has(str(entry.uuid))) {
          afterHidden = true;
          return [];
        }
        if (follows && isMarkerEntry(entry)) return [];
        return user(entry);
      }
      return assistant(entry);
    }
    if (type === "system") return system(entry);
    if (type === "cost-state") {
      pendingCost = num(entry.totalCostUSD) ?? pendingCost;
      return [];
    }
    if (type === "derived-from") {
      if (opts.sidechain) return [];
      const from = opts.clearedFrom?.(entry) ?? null;
      const event =
        from === null
          ? null
          : make(
              `cleared:${from}`,
              { type: "context_cleared" },
              entry.timestamp,
            );
      return event ? [event] : [];
    }
    if (type && !KNOWN_QUIET_TYPES.has(type)) opts.onUnknownType?.(type);
    return [];
  }

  return {
    push(line: string): ChatEvent[] {
      if (line.trim() === "") return [];
      let entry: unknown;
      try {
        entry = JSON.parse(line);
      } catch {
        return unknown("invalid-json");
      }
      if (!isObject(entry)) return unknown("invalid-json");
      return entryEvents(entry);
    },
    state(): MapperState {
      return {
        seq,
        reportedCost,
        pendingCost,
        ...(compaction ? { compaction: { ...compaction } } : {}),
      };
    },
    format(): TranscriptFormat {
      return {
        unknownCount,
      };
    },
  };
}

/** True for a user entry whose text is the stop marker. */
function isMarkerEntry(entry: Json): boolean {
  const content = isObject(entry.message) ? entry.message.content : undefined;
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content
            .filter(isObject)
            .map((p) => str(p.text))
            .join("")
        : "";
  return isInterruptMarker(text);
}

/** The one line summary of an edit tool: name, path and line counts. */
function editSummary(name: string, detail: EditDetail): string {
  return `${label(name, detail.path)} +${detail.added} -${detail.removed}`;
}

/** The detail of a tool without a dedicated view: its input as JSON, capped. */
function otherBody(
  name: string,
  input: Json,
): { summary: string; detail: ToolDetail } {
  const json = JSON.stringify(input);
  return {
    summary: name,
    detail: {
      kind: "other",
      input:
        json.length > OTHER_INPUT_MAX
          ? json.slice(0, OTHER_INPUT_MAX) + "…"
          : json,
    },
  };
}
