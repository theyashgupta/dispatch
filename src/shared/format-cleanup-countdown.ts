/**
 * Format the remaining time until a scheduled deferred cleanup.
 *
 * @remarks It stays a pure function so it recomputes on the board's existing ~2s SSE re-render cadence, which is finer than its own minute-level granularity. No dedicated per-card ticker (that would break the standing "board interactions instant" constraint). The boot sweep/tick loop reaches a due card within one tick interval, so a due-or-past `dueAtMs` floors into the same `<1m` bucket.
 */
export function formatCleanupCountdown(dueAtMs: number, now: number): string {
  const remainingMs = dueAtMs - now;
  if (!Number.isFinite(remainingMs)) return "";
  const minutes = Math.floor(remainingMs / 60_000);
  if (minutes < 1) return "cleans in <1m";
  const hours = Math.floor(minutes / 60);
  if (hours < 1) return `cleans in ${minutes}m`;
  const days = Math.floor(hours / 24);
  if (days < 1) return `cleans in ${hours}h`;
  return `cleans in ${days}d`;
}
