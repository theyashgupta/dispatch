export const DONE_PAGE_SIZE = 50;

export const DONE_LIMIT_MAX = 5000;

/** An `EventSource` retries a failed connect forever. */
export function parseDoneLimit(raw: unknown): number | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > DONE_LIMIT_MAX) return null;
  return n;
}
