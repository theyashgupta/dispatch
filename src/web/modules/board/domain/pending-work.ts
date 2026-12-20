import { formatAge } from "../../../../shared/format-age.js";
import type { Card } from "../../../../shared/types.js";

/**
 * The card line that names the background work an In Progress card waits on, or null.
 *
 * @remarks
 * Only In Progress cards show it: the line explains why a quiet session still counts as working. The
 * work of the active session counts, because a sibling session does not hold the column.
 */
export function pendingWorkLine(
  card: Pick<Card, "column" | "sessions" | "activeSessionId">,
  now: number,
): string | null {
  if (card.column !== "in_progress") return null;
  const sessions = card.sessions ?? [];
  const session =
    card.activeSessionId != null
      ? sessions.find((s) => s.id === card.activeSessionId)
      : sessions.length === 1
        ? sessions[0]
        : undefined;
  const pending = session?.pendingWork;
  if (pending == null) return null;
  const description =
    pending.description.replace(/\s+/g, " ").trim() || "background task";
  const age = formatAge(pending.since, now);
  return age === ""
    ? `Background: ${description}`
    : `Background, listed ${age}: ${description}`;
}
