import type { Card } from "../../../shared/types.js";

const sessionCosts = new Map<string, { last: number; base: number }>();

/** The cost of one session across claude restarts. See docs/adr/usage-cost.md. */
function runningCost(sessionId: string, meter: number): number {
  const seen = sessionCosts.get(sessionId) ?? { last: 0, base: 0 };
  const base = meter < seen.last ? seen.base + seen.last : seen.base;
  sessionCosts.set(sessionId, { last: meter, base });
  return base + meter;
}

/** The cost of a group. See docs/adr/usage-cost.md. */
export function groupCost(card: Card): number {
  return (card.sessions ?? []).reduce(
    (sum, s) => sum + runningCost(s.id, s.cost ?? 0),
    0,
  );
}
