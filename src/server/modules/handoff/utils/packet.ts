import { containsSecret } from "../../../shared/utils/index.js";
import {
  handoffByteCap,
  historyCost,
  historyResponseItems,
  renderHistoricalMessage,
  renderHistory,
  selectHistory,
} from "./budget.js";
import type { historyItems } from "./history-items.js";

export function check(text: string, kind: string, index: number) {
  if (containsSecret(text)) throw new Error(`Secret in ${kind} ${index}`);
}

function checkNeighbors(
  items: readonly { text: string; kind: string; index?: number }[],
  message: string,
) {
  for (const [index, item] of items.entries()) {
    const next = items[index + 1]?.text ?? message;
    check(item.text + next, item.kind, item.index ?? index);
    check(item.text + " " + next, item.kind, item.index ?? index);
  }
}

function quoteSlashCommands(text: string) {
  return text.replace(/(?<=^|\s)\/(?=[^\s/]+(?:\s|$))/gu, "/\u2060");
}

export function buildPacket(
  history: ReturnType<typeof historyItems>,
  input: {
    fromModel: string;
    toModel: string;
    message: string;
    budget?: number;
  },
) {
  const coverage = `Context handoff (${history.strategy}). From model: ${input.fromModel}. To model: ${input.toModel}.`;
  check(coverage, "header", 0);
  check(input.message, "message", 0);
  let lastPlan = -1;
  for (const [index, item] of history.items.entries()) {
    check(renderHistoricalMessage(item), item.kind, index);
    for (const name of item.attachmentNames ?? [])
      check(name, item.kind, index);
    if (item.kind === "proposed_plan") lastPlan = index;
  }
  checkNeighbors(history.items, input.message);
  const omitted: string[] = [];
  const cleaned = history.items.flatMap((item, index) => {
    if (item.kind === "proposed_plan" && index !== lastPlan) return [];
    const itemId = quoteSlashCommands(item.itemId);
    if (
      item.text.includes("\n[truncated]") ||
      ((item.kind === "error" || item.kind === "run_interrupt_result") &&
        item.text.length === 501 &&
        item.text.endsWith("…"))
    ) {
      omitted.push(itemId);
      return [];
    }
    const text =
      item.role === "user"
        ? item.text.replace(/(?:^|\r?\n\r?\n)Attached files: [^\r\n]*$/u, "")
        : item.text;
    if (!text.trim()) return [];
    return [{ ...item, itemId, text, index }];
  });
  if (!cleaned.length && !omitted.length) return null;
  checkNeighbors(cleaned, input.message);
  const messages = cleaned.map((item) => ({
    ...item,
    text: quoteSlashCommands(item.text),
  }));
  const budget = handoffByteCap(input.budget);
  const selected = selectHistory(
    messages,
    quoteSlashCommands(coverage),
    budget,
    omitted,
  );
  if (
    !Number.isSafeInteger(budget) ||
    historyCost(selected.messages, selected.context) > budget
  )
    throw new Error("Handoff budget too small");
  const context = renderHistory(selected.messages, selected.context);
  check(context, "header", 0);
  return {
    context,
    items: historyResponseItems(selected.messages, selected.context),
  };
}
