import type { Card } from "../../../../shared/types.js";

export function cleanupRequestFailedCopy(identifier: string): string {
  return `Couldn't clean up ${identifier}. Try again.`;
}

/** True once a manual cleanup attempt tracked from `attempt` has fully ended on the server. See docs/adr/cleanup-outcomes.md. */
export function cleanupAttemptEnded(
  card: Card,
  attempt: number | undefined,
): boolean {
  return card.cleaningUp !== true && card.cleanupAttempt !== attempt;
}

/** Toast copy for a cleanup that ended without the workspace teardown. See docs/adr/cleanup-outcomes.md. */
export function cleanupOutcomeCopy(card: Card): string | null {
  const blocked =
    card.sessionSummaries == null
      ? (card.cleanupBlocked?.length ?? 0) > 0
      : card.sessionSummaries.some((s) => (s.cleanupBlocked?.length ?? 0) > 0);
  if (blocked) {
    return `${card.identifier}: cleanup blocked by uncommitted work. Open the ticket to discard and clean up.`;
  }
  if (card.cleanupWarning != null && card.cleanupWarning.trim() !== "") {
    return `${card.identifier}: ${card.cleanupWarning}`;
  }
  return null;
}
