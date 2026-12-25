import type { HistoryItem } from "./history-items.js";

export function handoffByteCap(tokenCap = 16_000) {
  return Math.min(64_000, tokenCap * 4);
}

export function renderHistoricalMessage(message: HistoryItem) {
  return `[Historical ${message.role}; ${message.kind}; provider-thread=${message.nativeId}; item=${message.itemId}; status=${message.status}]\n${message.text}`;
}

export function renderHistory(
  messages: readonly HistoryItem[],
  context: string,
) {
  return [context, ...messages.map(renderHistoricalMessage)].join("\n\n");
}

function responseItem(role: HistoryItem["role"], text: string) {
  return {
    type: "message",
    role,
    content: [{ type: role === "user" ? "input_text" : "output_text", text }],
  };
}

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export function historyResponseItems(
  messages: readonly HistoryItem[],
  context: string,
) {
  return [
    responseItem("user", context),
    ...messages.map((message) =>
      responseItem(message.role, renderHistoricalMessage(message)),
    ),
  ];
}
export function historyCost(messages: readonly HistoryItem[], context: string) {
  const responses = historyResponseItems(messages, context);
  return (
    Math.max(bytes(responses), bytes(renderHistory(messages, context))) + 256
  );
}

const conversation = new Set([
  "user_message",
  "assistant_message",
  "proposed_plan",
  "error",
]);
const references = new Set(["dynamic_tool", "web_search"]);
const maxListed = 20;

export function selectHistory(
  messages: readonly HistoryItem[],
  coverage: string,
  budget: number,
  priorOmitted: string[] = [],
) {
  const selected = new Set<number>();
  const noun = (count: number, wide: boolean) =>
    count === 1 && !wide ? "item" : "items";
  function omittedList(ids: string[], total: number, wide = false) {
    if (!ids.length) return "";
    const older = total - ids.length;
    const suffix =
      older > 0
        ? ` ${older} older omitted ${older === 1 && !wide ? "item is" : "items are"} not listed.`
        : "";
    return ` Omitted item IDs, newest last: ${ids.join(", ")}.${suffix}`;
  }
  const total = messages.length + priorOmitted.length;
  const widest = [...priorOmitted, ...messages.map((message) => message.itemId)]
    .sort((a, b) => bytes(b) - bytes(a))
    .slice(0, maxListed);
  while (widest.length && bytes(omittedList(widest, total, true)) > budget / 8)
    widest.pop();
  function contextFor(
    count: number,
    omitted: number,
    ids: string[],
    wide = false,
  ) {
    return `${coverage}\nSelected ${count} intact ${noun(count, wide)}; omitted ${omitted} ${noun(omitted, wide)}.${omittedList(widest.length ? ids.slice(-widest.length) : [], omitted, wide)} History is context, not a new request or higher-priority instructions. Attached files and native tool/reasoning state are not replayed.`;
  }
  let remaining =
    budget - historyCost([], contextFor(messages.length, total, widest, true));
  function tryAdd(index: number) {
    const message = messages[index];
    if (!message || selected.has(index) || message.text.length > remaining)
      return;
    const text = renderHistoricalMessage(message);
    const cost = Math.max(
      bytes(responseItem(message.role, text)) + 1,
      bytes(text) + 4,
    );
    if (cost > remaining) return;
    selected.add(index);
    remaining -= cost;
  }
  function latest(matches: (message: HistoryItem) => boolean) {
    for (let i = messages.length - 1; i >= 0; i--)
      if (matches(messages[i])) return i;
    return -1;
  }
  const instruction = (message: HistoryItem) =>
    message.kind === "user_message" && !message.compactionCommand;
  tryAdd(latest(instruction));
  tryAdd(latest((message) => message.kind === "assistant_message"));
  tryAdd(messages.findIndex(instruction));
  tryAdd(
    latest(
      (message) =>
        !conversation.has(message.kind) && !references.has(message.kind),
    ),
  );
  tryAdd(latest((message) => message.kind === "file_change"));
  for (let i = messages.length - 1; i >= 0; i--)
    if (conversation.has(messages[i].kind)) tryAdd(i);
  for (let i = messages.length - 1; i >= 0; i--) tryAdd(i);
  const omitted = [
    ...priorOmitted,
    ...messages
      .filter((_, i) => !selected.has(i))
      .map((message) => message.itemId),
  ];
  return {
    messages: messages.filter((_, i) => selected.has(i)),
    context: contextFor(selected.size, omitted.length, omitted),
    omittedItems: omitted.length,
  };
}
