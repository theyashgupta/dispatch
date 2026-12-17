import { isParked } from "./session-park.js";
import { SESSION_STATES, type SessionTone } from "./session-states.js";
import { hasLiveSession } from "./stream-session.js";
import type { ChatEvent, TranscriptFormat } from "./transcript-events.js";
import type { Card } from "./types.js";

/**
 * Whether the detail panel shows the Chat and Terminal tabs for a card.
 *
 * @remarks A PR review card keeps its plain terminal panel, because the chat does not cover review sessions yet.
 */
export function showsSessionTabs(
  card: Pick<
    Card,
    | "reviewPr"
    | "activeSessionId"
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
  >,
): boolean {
  if (card.reviewPr) return false;
  return card.activeSessionId != null || hasLiveSession(card);
}

/** The label and tone of the chat status line, or null before the supervisor names a state. */
export function chatStatus(
  card: Pick<
    Card,
    "state" | "paused" | "tmuxSession" | "sessionRuntime" | "sessionLost"
  >,
): { label: string; tone: SessionTone } | null {
  if (isParked(card)) return SESSION_STATES.released;
  if (!hasLiveSession(card)) {
    return { label: "Session finished", tone: "muted" };
  }
  if (card.paused != null) return SESSION_STATES.paused;
  return card.state === undefined ? null : SESSION_STATES[card.state];
}

/**
 * The note on unrecognized transcript entries or an untested Claude Code version, or null.
 */
export function formatNotice(format: TranscriptFormat): string | null {
  const parts: string[] = [];
  if (format.unknownCount > 0) {
    parts.push(
      format.unknownCount === 1
        ? "1 transcript entry was not recognized."
        : `${format.unknownCount} transcript entries were not recognized.`,
    );
  }
  const other = format.versions.filter((v) => v !== format.testedVersion);
  if (other.length > 0) {
    parts.push(
      `Chat was tested with Claude Code ${format.testedVersion}; this session wrote ${format.versions.join(", ")}.`,
    );
  }
  return parts.length === 0 ? null : parts.join(" ");
}

/** A short duration such as "12s" or "3m 4s", or "1h 2m" past an hour. */
export function shortDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

/** The label of a thinking row: "Thought for 12s", or "Thought" with no duration. */
export function thinkingLabel(durationMs: number | undefined): string {
  return durationMs === undefined
    ? "Thought"
    : `Thought for ${shortDuration(durationMs)}`;
}

/** The turn footer text from its duration and cost, or null when neither is known. */
export function turnFooter(
  durationMs: number | undefined,
  costUsd: number | undefined,
): string | null {
  const parts: string[] = [];
  if (durationMs !== undefined)
    parts.push(`Worked for ${shortDuration(durationMs)}`);
  if (costUsd !== undefined) parts.push(`$${costUsd.toFixed(2)}`);
  return parts.length === 0 ? null : parts.join(" · ");
}

/** The compaction divider text, with the token count before compaction when known. */
export function compactionLabel(
  trigger: string | undefined,
  preTokens: number | undefined,
): string {
  const how =
    trigger === "manual"
      ? "Conversation compacted by request"
      : "Conversation compacted";
  return preTokens === undefined
    ? how
    : `${how} from ${Math.round(preTokens / 1000)}k tokens`;
}

/** The time the running turn started: the newest top level user message's time, or null. */
export function workingSince(events: readonly ChatEvent[]): string | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.parent === undefined && e.type === "user") return e.at ?? null;
  }
  return null;
}

/**
 * The text a folded user message shows: blank and whitespace only lines removed.
 *
 * @remarks The line clamp counts a blank line as a line, so without this the fold can end on one and leave the ellipsis alone.
 */
export function foldedUserText(text: string): string {
  return text
    .trimEnd()
    .replace(/^(?:[ \t]*\n)+/, "")
    .replace(/\n(?:[ \t]*\n)+/g, "\n");
}

export const USER_FOLD_LINES = 6;
const USER_LINE_CHARS = 80;

/**
 * Whether a user message folds to its first lines behind a Show more toggle.
 *
 * @remarks It estimates wrapped lines at 80 characters to a bubble line, and folds only at twice the
 * folded height, as T3 Code does, so opening a fold always at least doubles what shows.
 */
export function foldsUserMessage(text: string): boolean {
  let lines = 0;
  for (const line of text.trimEnd().split("\n")) {
    lines += Math.max(1, Math.ceil(line.length / USER_LINE_CHARS));
    if (lines >= USER_FOLD_LINES * 2) return true;
  }
  return false;
}
