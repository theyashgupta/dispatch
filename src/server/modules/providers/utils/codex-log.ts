import path from "node:path";
import type { SessionUsage } from "../../../../shared/session-usage.js";
import type {
  ChatEvent,
  ChatEventBody,
} from "../../../../shared/transcript-events.js";
import { DISPATCH_DIR } from "../../../shared/config/index.js";
import {
  cap,
  type createTranscriptMapper,
  type MapperState,
  type TranscriptMapper,
} from "./claude-transcript-events.js";

export interface CodexLogLine {
  n: number;
  at: string;
  turnId?: string;
  event?: { type: string; status?: string; code?: string };
  chat?:
    | ({ op: "new" | "set"; id: string } & ChatEventBody)
    | { op: "append"; id: string; text: string };
  usage?: Partial<
    Pick<SessionUsage, "model" | "tokens" | "contextMax" | "windows">
  >;
}

const IDS_MAX = 20_000;

const THREAD_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function codexLogPath(threadId: string): string | null {
  return THREAD_ID.test(threadId)
    ? path.join(DISPATCH_DIR, "codex-events", threadId + ".jsonl")
    : null;
}

function parse(line: string): CodexLogLine | null {
  try {
    return JSON.parse(line) as CodexLogLine | null;
  } catch {
    return null;
  }
}

function validBody(body: ChatEventBody): boolean {
  switch (body.type) {
    case "user":
    case "assistant":
    case "thinking":
    case "error":
    case "notice":
      return typeof body.text === "string";
    case "tool":
      return typeof body.detail?.kind === "string";
    case "compaction":
    case "context_cleared":
    case "turn":
    case "unknown":
      return true;
    default:
      return false;
  }
}

export function createCodexLogMapper({
  from,
  hidden,
  matchAttachments,
  onStoppedAnswer,
}: {
  cwd: string;
  from?: MapperState;
  hidden?: ReadonlySet<string>;
  matchAttachments?: Parameters<
    typeof createTranscriptMapper
  >[0]["matchAttachments"];
  onStoppedAnswer?: (id: string) => void;
}): TranscriptMapper {
  const events = new Map<string, ChatEvent>();
  const firstUserByTurn = from?.firstUserByTurn ?? new Map<string, string>();
  const answers = new Map<string, string>();
  const stopped = new Set<string>();
  let seq = from?.seq ?? 0;
  return {
    state: () => ({
      ...from,
      seq,
      firstUserByTurn,
      reportedCost: from?.reportedCost ?? 0,
    }),
    format: () => ({ unknownCount: 0 }),
    push(line) {
      const row = parse(line);
      if (onStoppedAnswer && row?.turnId) {
        const { turnId, event, chat } = row;
        if (chat && chat.op !== "append" && chat.type === "assistant") {
          answers.set(turnId, chat.id);
          if (stopped.has(turnId)) onStoppedAnswer(chat.id);
        }
        if (event?.type === "turn.ended") {
          if (event.status === "cancelled" || event.code === "interrupted") {
            stopped.add(turnId);
            const id = answers.get(turnId);
            if (id !== undefined) onStoppedAnswer(id);
          }
          answers.delete(turnId);
        }
      }
      if (!row?.chat || typeof row.chat.id !== "string") return [];
      const chat = row.chat;
      const current = events.get(chat.id);
      if (chat.op === "append") {
        if (!current || !("text" in current) || typeof chat.text !== "string")
          return [];
        current.text = cap(current.text + chat.text);
        return [current];
      }
      const { op, id, ...body } = chat;
      if (!validBody(body)) return [];
      for (const key of ["partial", "ended", "parent", "editable", "turnId"])
        Reflect.deleteProperty(body, key);
      if (body.type === "user") {
        if (typeof row.turnId === "string" && row.turnId) {
          if (op === "new" && !current && !firstUserByTurn.has(row.turnId))
            firstUserByTurn.set(row.turnId, id);
          Object.assign(body, { turnId: row.turnId });
          if (firstUserByTurn.get(row.turnId) !== id)
            Object.assign(body, { editable: false });
        }
        if (hidden?.has(id)) return [];
        delete body.attachments;
        if (body.text.includes("Attached files: "))
          Object.assign(body, matchAttachments?.(body.text, []));
      }
      if ("text" in body) {
        if (typeof body.text !== "string") return [];
        body.text = cap(body.text);
      }
      if (op === "set" && current) {
        const { seq, at } = current;
        for (const key of Object.keys(current))
          Reflect.deleteProperty(current, key);
        Object.assign(current, body, { id, seq, at });
        return [current];
      }
      if (op !== "new" || current) return [];
      const event = { ...body, id, seq: seq++, at: row.at };
      events.set(id, event);
      if (events.size > IDS_MAX)
        events.delete(events.keys().next().value as string);
      return [event];
    },
  };
}

type UsagePatch = NonNullable<CodexLogLine["usage"]> & { at?: string };

export function readCodexUsage(
  line: string,
  known?: Pick<SessionUsage, "startedAt" | "folder" | "branch">,
): UsagePatch | null {
  if (known?.startedAt && !line.includes('"usage"')) return null;
  const row = parse(line);
  if (!row) return null;
  const at =
    typeof row.at === "string" && Number.isFinite(Date.parse(row.at))
      ? row.at
      : undefined;
  const patch: UsagePatch = {};
  if (at) patch.at = at;
  if (row.usage) {
    const { model, tokens, contextMax, windows } = row.usage;
    if (typeof model === "string" || model === null) patch.model = model;
    if (
      tokens &&
      [tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      )
    )
      patch.tokens = tokens;
    if (typeof contextMax === "number" || contextMax === null)
      patch.contextMax = contextMax;
    if (Array.isArray(windows)) patch.windows = windows;
  }
  return Object.keys(patch).length ? patch : null;
}

export function codexTurnEnded(lines: string[]): boolean {
  for (let i = lines.length - 1; i >= 0; i--) {
    const type = parse(lines[i])?.event?.type;
    if (type === "turn.started" || type === "turn.ended")
      return type === "turn.ended";
  }
  return false;
}
