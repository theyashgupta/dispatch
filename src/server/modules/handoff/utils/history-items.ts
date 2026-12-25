import type { ChatEvent } from "../../../../shared/transcript-events.js";

export interface HistoryItem {
  kind:
    | "user_message"
    | "assistant_message"
    | "error"
    | "run_interrupt_result"
    | "command_execution"
    | "file_change"
    | "dynamic_tool"
    | "web_search"
    | "proposed_plan";
  text: string;
  role: "user" | "assistant";
  nativeId: string;
  itemId: string;
  status: string;
  compactionCommand?: boolean;
}

function historicalMessage(
  event: ChatEvent,
  nativeId: string,
): HistoryItem | null {
  const item = (
    kind: HistoryItem["kind"],
    text: string,
    status = "completed",
  ): HistoryItem => ({
    kind,
    text,
    status,
    nativeId,
    itemId: event.id,
    role: kind === "user_message" ? "user" : "assistant",
  });
  switch (event.type) {
    case "user":
      if (event.text === "[image]") return null;
      return {
        ...item("user_message", event.text),
        compactionCommand: event.text.trim().toLowerCase() === "/compact",
      };
    case "assistant":
      return item(
        "assistant_message",
        event.text,
        event.partial ? "partial" : "completed",
      );
    case "error":
      return item("error", event.text, "failed");
    case "notice":
      return /^(?:stopped|interrupted|cancelled)\b/i.test(event.text)
        ? item("run_interrupt_result", event.text, "stopped")
        : null;
    case "tool": {
      const { name, detail, result } = event;
      const status = result ? (result.isError ? "failed" : "ok") : "unknown";
      switch (detail.kind) {
        case "bash":
          return item(
            "command_execution",
            `Tool call: ${name}\nCommand: ${detail.command}\nStatus: ${status}`,
            status,
          );
        case "edit":
          return item(
            "file_change",
            `Tool call: ${name}\nFile change: ${detail.path} (+${detail.added} -${detail.removed})`,
            status,
          );
        case "search":
          return item(
            "web_search",
            `Tool call: ${name}\nSearch: ${detail.pattern} ${detail.path ?? ""} (results not included)`,
            status,
          );
        case "fetch":
          return item(
            "web_search",
            `Tool call: ${name}\nWeb search: ${detail.target} (results not included)`,
            status,
          );
        case "plan":
          return item(
            "proposed_plan",
            `Tool call: ${name}\n${detail.plan}`,
            status,
          );
        default:
          return item(
            "dynamic_tool",
            `Tool call: ${name}${detail.kind === "read" ? " " + detail.path : ""} (arguments and result not included)`,
            status,
          );
      }
    }
    default:
      return null;
  }
}

/** Track each transcript independently because an earlier source can gain rows after delivery. */
export function historyItems(
  logs: readonly {
    nativeId: string;
    events: ChatEvent[];
    stopped?: ReadonlySet<string>;
  }[],
  target: string,
  lastDelivered: Record<string, number> | null,
) {
  const end = new Map<string, number>();
  let delta = lastDelivered !== null;
  const rows = [];
  let boundary = 0;
  for (const { nativeId, events, stopped } of logs) {
    const cursor =
      lastDelivered && Object.hasOwn(lastDelivered, nativeId)
        ? lastDelivered[nativeId]
        : 0;
    for (const event of events) {
      if (event.parent !== undefined) continue;
      end.set(nativeId, Math.max(end.get(nativeId) ?? 0, event.seq + 1));
      if (event.type === "context_cleared") {
        boundary = rows.length;
        delta = lastDelivered !== null && event.seq < cursor;
      } else if (nativeId !== target)
        rows.push({ event, nativeId, cursor, stopped });
    }
  }
  const items: HistoryItem[] = [];
  for (const { event, nativeId, cursor, stopped } of rows.slice(boundary)) {
    if (delta && event.seq < cursor) continue;
    const message = historicalMessage(event, nativeId);
    if (!message) continue;
    if (event.type === "assistant" && stopped?.has(event.id))
      message.status = "stopped";
    items.push(message);
  }
  return {
    strategy: delta ? "delta" : "full",
    items,
    end: Object.fromEntries(end),
  };
}
