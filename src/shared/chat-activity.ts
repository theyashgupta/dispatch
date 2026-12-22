import { hasLiveSession, isStreamCard } from "./stream-session.js";
import type { Card } from "./types.js";
import { pendingToolLabel, workSummary } from "./chat-groups.js";
import type { ActivityItem, SessionActivity } from "./session-activity.js";
import type { SessionTone } from "./session-states.js";
import type { ChatEvent } from "./transcript-events.js";

export const QUIET_AFTER_MS = 5 * 60_000;

export interface ActivityView {
  word: string;
  tokens: string | null;
  thinking: boolean;
  models: ActivityItem[];
  tool: ActivityItem | null;
  quietMinutes: number | null;
}

/**
 * The parts of the live activity line for one clock reading.
 *
 * @remarks Quiet counts from the newest of the last transcript event and the last activity frame, so a changing token count keeps a long tool from reading as silent.
 */
export function activityView(
  activity: SessionActivity | null | undefined,
  events: readonly ChatEvent[],
  now: number,
): ActivityView {
  const items = activity?.items ?? [];
  const status = items.find((item) => item.kind === "status");
  let last = Date.parse(activity?.at ?? "");
  for (const event of events) {
    const at = Date.parse(event.at ?? "");
    if (!Number.isNaN(at) && !(at <= last)) last = at;
  }
  const tool = items.find((item) => item.kind === "tool");
  const label = pendingToolLabel(
    events,
    tool && (tool.work ? workSummary(tool.work) : `Running ${tool.label}`),
  );
  const quiet = Number.isNaN(last) ? 0 : now - last;
  return {
    word: status?.label ?? "Working",
    tokens: status?.detail ?? null,
    thinking: items.some((item) => item.thinking === true),
    models: items.filter((item) => item.kind === "model"),
    tool: label === null ? null : { ...tool, kind: "tool", label },
    quietMinutes: quiet >= QUIET_AFTER_MS ? Math.floor(quiet / 60_000) : null,
  };
}

export function stoppedLabel(
  status: { label: string; tone: SessionTone } | null,
): string | null {
  return status !== null &&
    (status.tone === "attention" || status.tone === "error")
    ? status.label
    : null;
}

export function endsTurn(event: ChatEvent): boolean {
  return (
    event.type === "turn" ||
    event.type === "context_cleared" ||
    (event.type === "notice" && event.text === "Stopped by you")
  );
}

export function transcriptRunning(
  events: readonly ChatEvent[],
  endedAt?: string,
): boolean {
  const end = endedAt === undefined ? undefined : Date.parse(endedAt);
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i];
    if (event.parent !== undefined) continue;
    if (end === undefined)
      return event.type === "tool" && event.result === undefined;
    if (endsTurn(event)) return false;
    if (
      event.type === "assistant" ||
      event.type === "thinking" ||
      event.type === "tool"
    ) {
      return (
        Date.parse(event.at ?? "") > end &&
        !(event.type === "tool" && event.result?.decision === "deny")
      );
    }
  }
  return false;
}

export function canShowTurn(
  card: Parameters<typeof hasLiveSession>[0] & Pick<Card, "state" | "paused">,
  alive?: boolean,
): boolean {
  return (
    hasLiveSession(card) &&
    card.paused == null &&
    card.state !== "paused" &&
    card.state !== "released" &&
    card.state !== "lost" &&
    card.state !== "stopped" &&
    card.state !== "shell_prompt" &&
    (!isStreamCard(card) || alive !== false)
  );
}

interface ChatObservation {
  sessionId?: string;
  streamRunning: boolean;
  closedId?: string;
  marker?: string;
  promptId?: string;
  inPane?: boolean;
}

/** A result can reach the chat before the transcript has the last tool result. */
export function observeChat(
  previous: ChatObservation | undefined,
  current: {
    sessionId?: string;
    streamRunning: boolean;
    eventId?: string;
    cardPrompt?: boolean;
    marker?: string;
    promptId?: string;
    inPane?: boolean;
  },
): ChatObservation {
  const {
    sessionId,
    streamRunning,
    eventId,
    cardPrompt,
    marker,
    promptId,
    inPane,
  } = current;
  const last = previous?.sessionId === sessionId ? previous : undefined;
  const closedId = streamRunning
    ? undefined
    : last?.streamRunning
      ? eventId
      : last?.closedId;
  const samePrompt = cardPrompt && (!marker || marker === last?.marker);
  const next = {
    sessionId,
    streamRunning,
    closedId,
    marker: cardPrompt ? (marker ?? last?.marker) : undefined,
    promptId: promptId ?? (samePrompt ? last?.promptId : undefined),
    inPane: promptId ? inPane : samePrompt ? last?.inPane : undefined,
  };
  return last &&
    last.streamRunning === streamRunning &&
    last.closedId === closedId &&
    last.marker === next.marker &&
    last.promptId === next.promptId &&
    last.inPane === next.inPane
    ? last
    : next;
}
