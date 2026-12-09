import { hasLiveSession } from "../../../../shared/stream-session.js";
import type { ActionRefusal } from "../../../../shared/memory-refusal.js";
import type { Card } from "../../../../shared/types.js";

type DoneSessionCard = Pick<
  Card,
  | "column"
  | "tmuxSession"
  | "sessionRuntime"
  | "sessionLost"
  | "sessionSummaries"
>;

const NETWORK_COPY = "Couldn't reach the server. Try again.";

/**
 * Tell whether a Done card has a live session to stop, or a stopped one to restart.
 *
 * @remarks
 * A card outside Done is always null, so the Stop button never shows in another column. The state comes from the active session summary, the only session data on the wire, because a lost session in Done has no tmux session either.
 */
export function doneSessionKind(
  card: DoneSessionCard,
): "running" | "stopped" | null {
  if (card.column !== "done") return null;
  if (hasLiveSession(card)) return "running";
  const active = card.sessionSummaries?.find((s) => s.active);
  return active?.state === "stopped" ? "stopped" : null;
}

/**
 * Build the "Cleanup on <date>" line of a stopped Done card.
 *
 * @remarks
 * The card's `cleanupDueAt` mirrors the active session's date. The line is null when there is no schedule.
 */
export function cleanupDateLine(
  card: Pick<Card, "cleanupDueAt">,
  locales: Intl.LocalesArgument = [],
): string | null {
  const due = card.cleanupDueAt;
  if (due == null || !Number.isFinite(due)) return null;
  const date = new Date(due).toLocaleDateString(locales, {
    dateStyle: "medium",
  });
  return `Cleanup on ${date}`;
}

/** Map a refused stop to the toast copy; a 409 reads as a card that already left Done or has no live session. */
export function stopFailureCopy(result: ActionRefusal): string {
  if (result.status === 409) {
    return "Can't stop: the card is not in Done or has no live session.";
  }
  return result.status === 404 ? "This card no longer exists." : NETWORK_COPY;
}
