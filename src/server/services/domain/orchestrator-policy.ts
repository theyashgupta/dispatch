import type { BoardPolicy, BudgetWarning } from "../../../shared/types.js";

export type PolicyCheck = { ok: true } | { ok: false; reason: string };

/** Refuse a new loop when the running loops already fill the board's concurrency cap. */
export function checkCap({
  policy,
  runningLoops,
}: {
  policy: Pick<BoardPolicy, "concurrencyCap">;
  runningLoops: number;
}): PolicyCheck {
  const cap = policy.concurrencyCap;
  return runningLoops < cap
    ? { ok: true }
    : {
        ok: false,
        reason: `concurrency cap reached: ${runningLoops} of ${cap} loops running`,
      };
}

/**
 * Decide whether the budget warning mark of a group card is set, cleared or kept.
 *
 * @remarks A mark clears when the budget goes away, or when the budget or percent changed and the
 * cost is below the new threshold. A changed budget or percent that the cost still passes refreshes
 * the mark without a new event. A plain cost drop keeps the mark, because the running cost is in
 * memory and can drop after a server restart.
 */
export function budgetWarningStep({
  budget,
  percent,
  cost,
  mark,
}: {
  budget: number | null;
  percent: number;
  cost: number;
  mark: BudgetWarning | undefined;
}): "set" | "clear" | "refresh" | "keep" {
  if (budget === null) return mark ? "clear" : "keep";
  const threshold = (budget * percent) / 100;
  if (mark) {
    const changed = mark.budget !== budget || mark.percent !== percent;
    if (!changed) return "keep";
    return cost < threshold ? "clear" : "refresh";
  }
  return cost >= threshold ? "set" : "keep";
}
