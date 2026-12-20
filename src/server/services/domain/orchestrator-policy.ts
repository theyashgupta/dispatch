import type { BoardPolicy, BudgetWarning } from "../../../shared/types.js";

export type PolicyCheck = { ok: true } | { ok: false; reason: string };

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

/** Decide whether the budget warning mark of a group card is set, cleared or kept. See docs/adr/usage-cost.md. */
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
