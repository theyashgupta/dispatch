export function dollars(value: number): string {
  return `$${value.toFixed(2)}`;
}

export function spentOfBudget(cost: number, budget: number | null): string {
  return budget === null
    ? dollars(cost)
    : `${dollars(cost)} of ${dollars(budget)}`;
}
