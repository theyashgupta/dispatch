import { formatAge } from "../../../../shared/format-age.js";
import type { Card } from "../../../../shared/types.js";

/**
 * The card line that names the background work an In Progress card waits on, or null.
 *
 * @remarks
 * Only In Progress cards show it: the line explains why a quiet session still counts as working.
 */
export function pendingWorkLine(
  card: Pick<Card, "column" | "sessions">,
  now: number,
): string | null {
  if (card.column !== "in_progress") return null;
  const pending = card.sessions?.find((s) => s.pendingWork)?.pendingWork;
  if (pending == null) return null;
  return `Background, listed ${formatAge(pending.since, now)}: ${pending.description}`;
}
