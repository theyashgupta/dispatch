import { usageCostUsd } from "./model-pricing.js";

export interface TurnUsage {
  messages: Map<string, { model: string; usage: Record<string, number> }>;
  lastStart: string;
}

export function newTurnUsage(): TurnUsage {
  return { messages: new Map(), lastStart: "" };
}

/** Add one usage frame to the turn, by message id. See docs/adr/usage-cost.md. */
export function addTurnUsage(
  turn: TurnUsage,
  frame: {
    from: "start" | "delta" | "message";
    messageId: string;
    model: string | null;
    usage: Record<string, number>;
  },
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

/** The provisional USD cost of the turn. See docs/adr/usage-cost.md. */
export function turnUsageCost(turn: TurnUsage): number {
  let cost = 0;
  for (const { model, usage } of turn.messages.values()) {
    cost += usageCostUsd(model, usage) ?? 0;
  }
  return cost;
}
