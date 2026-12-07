import type { Card } from "../../../shared/types.js";

const sessionCosts = new Map<string, { last: number; base: number }>();

/**
 * The cost of one session across claude restarts: a meter that drops below its last value started again from zero.
 *
 * @remarks The status line cost belongs to the current claude process, so a relaunch resets it.
 * The total lives in server memory and starts again after a server restart.
 */
function runningCost(sessionId: string, meter: number): number {
  const seen = sessionCosts.get(sessionId) ?? { last: 0, base: 0 };
  const base = meter < seen.last ? seen.base + seen.last : seen.base;
  sessionCosts.set(sessionId, { last: meter, base });
  return base + meter;
}

/**
 * The cost of a group: the sum of its sessions' running costs (U2-22).
 *
 * @remarks Every read is one observation of each meter, so the supervisor budget stop and the
 * orchestration summary share one total that a relaunch does not reset.
 */
export function groupCost(card: Card): number {
  return (card.sessions ?? []).reduce(
    (sum, s) => sum + runningCost(s.id, s.cost ?? 0),
    0,
  );
}
