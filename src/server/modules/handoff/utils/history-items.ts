import { hideNoReplyTurns } from "../../../../shared/chat-groups.js";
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
  attachmentNames?: string[];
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
      if (event.text === "[image]" && !event.attachments?.length) return null;
      return {
        ...item("user_message", event.text),
        attachmentNames: event.attachments?.map((file) => file.name),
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

/** Exclude Claude IDs derived from positions that shift when withdrawn prompts reappear. */
export function isStableId(id: string) {
  return id.length > 0 && !/^(?:unknown|entry):\d+(?::|$)/.test(id);
}

export function historyItems(
  logs: readonly {
    nativeId: string;
    events: ChatEvent[];
    stopped?: ReadonlySet<string>;
    secretBlocks?: ReadonlySet<number>;
  }[],
  target: string,
  lastDelivered: Record<string, string | null> | null,
) {
  const end = new Map<string, string | null>();
  const cursors = new Map<string, number>();
  const rows = [];
  const visible = new Set(hideNoReplyTurns(logs.flatMap((log) => log.events)));
  const messages: number[] = [];
  let secretBlock: number | null = null;
  let boundary = -1;
  for (const { nativeId, events, stopped, secretBlocks } of logs) {
    for (const event of events) {
      if (event.parent !== undefined) continue;
      if (isStableId(event.id)) {
        end.set(nativeId, event.id);
        if (
          lastDelivered &&
          Object.hasOwn(lastDelivered, nativeId) &&
          lastDelivered[nativeId] === event.id
        )
          cursors.set(nativeId, rows.length);
      } else if (!end.has(nativeId)) {
        end.set(nativeId, null);
      }
      if (event.type === "context_cleared") boundary = rows.length;
      if (
        visible.has(event) &&
        (event.type === "user" || event.type === "assistant")
      ) {
        messages.push(rows.length);
        if (secretBlocks?.has(event.seq)) secretBlock = messages.length;
      }
      rows.push({ event, nativeId, stopped });
    }
  }
  const delta =
    lastDelivered !== null &&
    Object.keys(lastDelivered).every((id) => cursors.has(id)) &&
    (boundary < 0 || (cursors.get(rows[boundary].nativeId) ?? -1) >= boundary);
  const items: (HistoryItem & {
    position?: number;
    relation?: "before" | "after";
  })[] = [];
  let count = 0;
  for (let index = boundary + 1; index < rows.length; index++) {
    const { event, nativeId, stopped } = rows[index];
    while (count < messages.length && messages[count] <= index) count++;
    if (
      nativeId === target ||
      (delta && index <= (cursors.get(nativeId) ?? -1))
    )
      continue;
    const message = historicalMessage(event, nativeId);
    if (!message) continue;
    if (event.type === "assistant" && stopped?.has(event.id))
      message.status = "stopped";
    if (messages[count - 1] === index)
      items.push({ ...message, position: count });
    else if (!messages.length) items.push(message);
    else if (
      !count ||
      (count < messages.length &&
        messages[count] - index < index - messages[count - 1])
    )
      items.push({ ...message, position: count + 1, relation: "before" });
    else items.push({ ...message, position: count, relation: "after" });
  }
  return {
    secretBlock,
    strategy: delta ? "delta" : "full",
    items,
    end: Object.fromEntries(end),
  };
}
