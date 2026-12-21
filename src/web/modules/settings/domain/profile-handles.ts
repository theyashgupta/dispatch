/** Trims each entry, drops blanks and keeps the first of any duplicate, so the order the user typed survives. */
export function parseHandles(text: string): string[] {
  const seen = new Set<string>();
  for (const part of text.split(",")) {
    const handle = part.trim();
    if (handle) seen.add(handle);
  }
  return [...seen];
}

export function formatHandles(list: readonly string[]): string {
  return list.join(", ");
}
