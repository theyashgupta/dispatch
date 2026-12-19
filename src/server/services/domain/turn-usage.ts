import { usageCostUsd } from "./model-pricing.js";
import type { StreamFrame } from "../../modules/providers/index.js";

export interface TurnUsage {
  messages: Map<string, { model: string; usage: Record<string, number> }>;
  lastStart: string;
}

/** An empty usage record for a new turn. */
export function newTurnUsage(): TurnUsage {
  return { messages: new Map(), lastStart: "" };
}

/**
 * Add one usage frame to the turn, by message id.
 *
 * @remarks Each count is cumulative per message, and the same message comes as a partial and as an
 * assistant message, so a count is the largest one seen and never a sum. A `message_delta` has no
 * id and belongs to the last `message_start`.
 */
export function addTurnUsage(
  turn: TurnUsage,
  frame: Extract<StreamFrame, { kind: "usage" }>,
): void {
  if (frame.from === "start") turn.lastStart = frame.messageId;
  const id = frame.from === "delta" ? turn.lastStart : frame.messageId;
  const known = turn.messages.get(id);
  const usage = { ...known?.usage };
  for (const [field, tokens] of Object.entries(frame.usage)) {
    usage[field] = Math.max(usage[field] ?? 0, tokens);
  }
  turn.messages.set(id, {
    model: known?.model || frame.model || "",
    usage,
  });
}

/**
 * The provisional USD cost of the turn at the upper-bound prices of `usageCostUsd`.
 *
 * @remarks A message with no model is priced at the dearest rate, and one whose cost cannot be
 * computed counts as zero.
 */
export function turnUsageCost(turn: TurnUsage): number {
  let cost = 0;
  for (const { model, usage } of turn.messages.values()) {
    cost += usageCostUsd(model, usage) ?? 0;
  }
  return cost;
}
