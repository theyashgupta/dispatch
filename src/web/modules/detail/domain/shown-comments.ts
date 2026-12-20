/** TanStack drops placeholder data when a refetch errors. */
export function shownComments<T>(
  cardId: string,
  data: T[] | undefined,
  loaded: { cardId: string; comments: T[] } | null,
): T[] {
  return data ?? (loaded?.cardId === cardId ? loaded.comments : []);
}
