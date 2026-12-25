import { containsSecret } from "../../../shared/utils/index.js";
import {
  handoffByteCap,
  historyCost,
  historyResponseItems,
  renderHistoricalMessage,
  renderHistory,
  selectHistory,
} from "./budget.js";
import type { historyItems, HistoryItem } from "./history-items.js";

type Kind = HistoryItem["kind"] | "header" | "draft" | "filename";

export class HandoffSecret extends Error {
  readonly kind: Kind;
  readonly position?: number;
  readonly relation?: "before" | "after";

  readonly includesDraft: boolean;

  constructor(
    kind: Kind,
    position?: number,
    relation?: "before" | "after",
    includesDraft = false,
  ) {
    super("Possible secret");
    this.includesDraft = includesDraft;
    this.kind = kind;
    this.position = position;
    this.relation = relation;
  }
}

type Candidate = ReturnType<typeof historyItems>["items"][number];

function check(
  text: string,
  item: Pick<Candidate, "position" | "relation"> & { kind: Kind },
  includesDraft = false,
) {
  if (containsSecret(text))
    throw new HandoffSecret(
      item.kind,
      item.position,
      item.relation,
      includesDraft,
    );
}

function checkNeighbors(items: readonly Candidate[], message: string) {
  for (const [index, item] of items.entries()) {
    const next = items[index + 1]?.text ?? message;
    const includesDraft = index === items.length - 1;
    check(item.text + next, item, includesDraft);
    check(item.text + " " + next, item, includesDraft);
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
  check(coverage, { kind: "header" });
  check(input.message, { kind: "draft" });
  let lastPlan = -1;
  for (const [index, item] of history.items.entries()) {
    check(renderHistoricalMessage(item), item);
    for (const name of item.attachmentNames ?? []) check(name, item);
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
    return [{ ...item, itemId, text }];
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
  check(context, { kind: "header" });
  return {
    context,
    items: historyResponseItems(selected.messages, selected.context),
  };
}
