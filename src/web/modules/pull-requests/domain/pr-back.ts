/**
 * Read the steps back to the list that a detail stored in its history entry.
 *
 * @remarks
 * Going back over the entries the list pushed keeps a later browser Back off a second copy of the
 * list. The value comes from history state, so anything but a positive whole number, or more steps
 * than `index` (the app entries before the current one), means no list lies behind the detail and
 * the caller replaces the entry with the list.
 */
export function stepsBackToList(steps: unknown, index: number): number {
  return typeof steps === "number" &&
    Number.isInteger(steps) &&
    steps > 0 &&
    steps <= index
    ? steps
    : 0;
}

/**
 * Count the steps back to the list for a row about to open.
 *
 * @remarks A row opened from a detail pushes one more entry, so it counts one step more than that
 * detail, and stays at zero when that detail has no list behind it.
 */
export function stepsAfterOpen(
  fromList: boolean,
  current: unknown,
  index: number,
): number {
  if (fromList) return 1;
  const steps = stepsBackToList(current, index);
  return steps > 0 ? steps + 1 : 0;
}
