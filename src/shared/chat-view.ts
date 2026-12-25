import { SESSION_STATES, type SessionTone } from "./session-states.js";
import { hasLiveSession, isStreamCard } from "./stream-session.js";
import type { ChatEvent, TranscriptFormat } from "./transcript-events.js";
import type { Card } from "./types.js";

/**
 * Whether the detail panel shows the Chat and Terminal tabs for a card.
 *
 * @remarks A PR review card keeps its plain terminal panel, because the chat does not cover review sessions.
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

export function chatStatus(
  card: Pick<
    Card,
    | "state"
    | "paused"
    | "tmuxSession"
    | "sessionRuntime"
    | "sessionLost"
    | "activeSessionId"
    | "sessions"
    | "sessionSummaries"
  >,
  agentLabel?: string,
): { label: string; tone: SessionTone } | null {
  if (!hasLiveSession(card)) {
    return { label: "Session finished", tone: "muted" };
  }
  if (card.paused != null) return SESSION_STATES.paused;
  if (card.state === "shell_prompt" && agentLabel)
    return { ...SESSION_STATES.shell_prompt, label: `${agentLabel} exited` };
  if (card.state === "working" && !isStreamCard(card)) {
    const session = (card.sessions ?? card.sessionSummaries)?.find(
      (s) => s.id === card.activeSessionId,
    );
    if (
      session?.turnEndedAt !== undefined &&
      (session.stateSince === undefined ||
        Date.parse(session.turnEndedAt) > Date.parse(session.stateSince))
    ) {
      return SESSION_STATES.idle;
    }
  }
  return card.state === undefined ? null : SESSION_STATES[card.state];
}

export function formatNotice(format: TranscriptFormat): string | null {
  if (format.unknownCount === 0) return null;
  return format.unknownCount === 1
    ? "1 transcript entry was not recognized."
    : `${format.unknownCount} transcript entries were not recognized.`;
}

export function shortDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function thinkingLabel(durationMs: number | undefined): string {
  return durationMs === undefined
    ? "Thought"
    : `Thought for ${shortDuration(durationMs)}`;
}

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

export function compactionLabel(preTokens: number | undefined): string {
  return preTokens === undefined
    ? "Context compacted"
    : `Context compacted from ${Math.round(preTokens / 1000)}k tokens`;
}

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
 * @remarks It folds only at twice the folded height, so opening a fold always at least doubles what shows.
 */
export function foldsUserMessage(text: string): boolean {
  let lines = 0;
  for (const line of text.trimEnd().split("\n")) {
    lines += Math.max(1, Math.ceil(line.length / USER_LINE_CHARS));
    if (lines >= USER_FOLD_LINES * 2) return true;
  }
  return false;
}
