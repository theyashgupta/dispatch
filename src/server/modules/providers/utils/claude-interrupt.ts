import { isInterruptMarker } from "../../../services/domain/transcript-turn.js";

type Json = Record<string, unknown>;

export interface ClaudeTurnWork {
  worked: boolean;
  userId: string | null;
  userText: string;
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function blocks(entry: Json): Json[] {
  const content = isObject(entry.message) ? entry.message.content : undefined;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

/** The text of a user entry: a string body, or its text blocks joined by a new line. */
function userText(entry: Json): string {
  const content = isObject(entry.message) ? entry.message.content : undefined;
  if (typeof content === "string") return content;
  return blocks(entry)
    .flatMap((b) =>
      b.type === "text" && typeof b.text === "string" ? [b.text] : [],
    )
    .join("\n");
}

/** True for an entry that a person did not type: meta, subagent, summary, or a machine origin. */
function notTyped(entry: Json): boolean {
  if (
    entry.isMeta === true ||
    entry.isSidechain === true ||
    entry.isCompactSummary === true
  )
    return true;
  const kind = isObject(entry.origin) ? entry.origin.kind : undefined;
  return kind !== undefined && kind !== "human";
}

/**
 * Tell whether Claude did work after the last real user line of a transcript tail.
 *
 * @remarks Work is assistant text or a tool call. Thinking alone is not work, because the stop
 * leaves no answer to lose. Interrupt markers, tool results and meta lines are not user lines.
 */
export function claudeTurnWork(lines: readonly string[]): ClaudeTurnWork {
  const out: ClaudeTurnWork = { worked: false, userId: null, userText: "" };
  for (const line of lines) {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isObject(entry) || notTyped(entry)) continue;
    if (entry.type === "assistant") {
      if (
        blocks(entry).some(
          (b) =>
            b.type === "tool_use" ||
            (b.type === "text" &&
              typeof b.text === "string" &&
              b.text.trim() !== ""),
        )
      )
        out.worked = true;
    } else if (entry.type === "user") {
      const text = userText(entry);
      const content = isObject(entry.message)
        ? entry.message.content
        : undefined;
      const resultOnly =
        Array.isArray(content) &&
        blocks(entry).every((b) => b.type === "tool_result");
      if (resultOnly || isInterruptMarker(text)) continue;
      if (typeof entry.uuid !== "string") continue;
      out.worked = false;
      out.userId = entry.uuid;
      out.userText = text;
    }
  }
  return out;
}
