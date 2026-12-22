import { pendingToolLabel } from "./chat-groups.js";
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
  const label = tool ? null : pendingToolLabel(events);
  const quiet = Number.isNaN(last) ? 0 : now - last;
  return {
    word: status?.label ?? "Working",
    tokens: status?.detail ?? null,
    thinking: items.some((item) => item.thinking === true),
    models: items.filter((item) => item.kind === "model"),
    tool: tool ?? (label === null ? null : { kind: "tool", label }),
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
