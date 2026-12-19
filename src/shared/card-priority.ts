const CARD_PRIORITY: Record<number, number> = { 1: 100, 2: 75, 3: 50, 4: 25 };

export function cardPriorityScore(priority: number): number {
  return CARD_PRIORITY[priority] ?? 0;
}
