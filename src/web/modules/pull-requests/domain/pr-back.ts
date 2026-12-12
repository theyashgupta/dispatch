/**
 * Count the history entries to go back over from a detail to the list that opened it.
 *
 * @remarks
 * Going back over the entries the list pushed keeps a later browser Back off a second copy of the
 * list. Zero means no list lies behind the detail, so the caller replaces the entry with the list.
 */
export function stepsBackToList(
  listIndex: number | null,
  index: number,
): number {
  if (listIndex === null) return 0;
  const steps = index - listIndex;
  return Number.isInteger(steps) && steps > 0 ? steps : 0;
}
