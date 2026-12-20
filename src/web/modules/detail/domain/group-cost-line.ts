import { spentOfBudget } from "../../../../shared/cost-text.js";

export function groupCostLine(
  card: { id: string; source?: string } | null,
  groups: readonly { cardId: string; cost: number; budget: number | null }[],
): string | null {
  if (card === null || card.source !== "group") return null;
  const group = groups.find((g) => g.cardId === card.id);
  return group === undefined
    ? null
    : `Cost ${spentOfBudget(group.cost, group.budget)}`;
}
