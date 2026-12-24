import path from "node:path";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { DISPATCH_DIR } from "../../../shared/config/index.js";
import type { CodexLogLine, ProviderHistory } from "../types/index.js";
import { cap } from "./claude-transcript-events.js";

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

export const createCodexLogMapper: ProviderHistory["mapper"] = ({ from }) => {
  const events = new Map<string, ChatEvent>();
  let seq = from?.seq ?? 0;
  return {
    state: () => ({ ...from, seq, reportedCost: from?.reportedCost ?? 0 }),
    format: () => ({ unknownCount: 0 }),
    push(line) {
      const row = parse(line);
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
      if (typeof body.type !== "string") return [];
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
      return [event];
    },
  };
};

export const readCodexUsage: ProviderHistory["usage"] = (line, known) => {
  if (known?.startedAt && !line.includes('"usage"')) return null;
  const row = parse(line);
  if (!row) return null;
  const at =
    typeof row.at === "string" && Number.isFinite(Date.parse(row.at))
      ? row.at
      : undefined;
  const patch: NonNullable<CodexLogLine["usage"]> & { at?: string } = {};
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
};

export function codexTurnEnded(lines: string[]): boolean {
  return lines.some((line) => parse(line)?.event?.type === "turn.ended");
}
