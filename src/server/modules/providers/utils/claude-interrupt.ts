import { inputLineAt } from "../../../services/domain/limit-surface.js";
import {
  MODE_ROW,
  RULE_LINE,
  promptIsInputRow,
} from "../../../services/domain/supervisor-state.js";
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

const HINT =
  /^(?:Press up to edit queued messages|Try "[^"]+"|\? for shortcuts)$/i;

/** The supervisor rejects mode rows and internal rules for safe typing. A stop must recover both. */
function boxStart(rows: string[], bottom: number): number {
  const input = inputLineAt(rows);
  if (input >= 0 && promptIsInputRow(rows, input)) return input;
  for (let i = bottom - 1; i >= 0; i--) {
    if (i > 0 && !RULE_LINE.test(rows[i - 1])) continue;
    const row = rows[i].trimStart();
    if (MODE_ROW.test(row) || row.startsWith("❯")) return i;
  }
  return -1;
}

/** A mode glyph replaces the prompt and belongs to the draft only while the box has content. */
function boxDraft(box: string[]): string | null {
  if (!box.length) return null;
  const first = box[0].trimStart();
  const mode = MODE_ROW.test(first) ? first[0] : "";
  const text = [
    first.slice(1).replace(/^[ \u00a0]/, ""),
    ...box.slice(1).map((row) => row.replace(/^ {2}/, "")),
  ].join("\n");
  if (!text.trim() || (!mode && HINT.test(text.trim()))) return null;
  return mode + text;
}

/** A stopped prompt can contain blank rows and rules, so only the bottom border ends the draft. */
export function readInterruptPane(pane: string): {
  text: string | null;
  busy: boolean;
  interrupted: boolean;
} {
  const rows = pane.split("\n");
  let bottom = rows.length - 1;
  while (bottom >= 0 && !RULE_LINE.test(rows[bottom])) bottom--;
  const prompt = boxStart(rows, bottom);
  if (
    bottom < prompt &&
    rows.slice(prompt).some((row) => /esc to cancel/i.test(row))
  )
    return { text: null, busy: false, interrupted: false };

  let previous = prompt - 2;
  while (previous >= 0 && rows[previous].trim() === "") previous--;
  const end =
    bottom > prompt
      ? bottom
      : rows.findIndex(
          (row, i) =>
            i > prompt &&
            (row.trim() === "" ||
              /⏵⏵|\? for shortcuts|│.*warming up|esc to interrupt/i.test(row)),
        );
  const box = prompt < 0 ? [] : rows.slice(prompt, end < 0 ? rows.length : end);
  const footer = prompt < 0 ? pane : rows.slice(prompt + box.length).join("\n");
  return {
    text: boxDraft(box),
    busy: /esc to interrupt/i.test(footer),
    interrupted:
      rows[previous]?.includes(
        "Interrupted · What should Claude do instead?",
      ) ?? false,
  };
}

/** Compare the delivered line without terminal wrapping, but return only what the person typed. */
export function restoredDraft(
  box: string,
  send?: { line: string; text: string },
): string | null {
  if (!send) return box;
  const compact = (text: string) => text.replace(/\s/g, "");
  const draft = compact(box);
  if (draft !== compact(send.line) && draft !== compact(send.text)) return box;
  return send.text.trim() ? send.text : null;
}
