import type { Card as CardModel, StartError } from "./types.js";

const ATTENTION_TITLES: ReadonlyArray<(card: CardModel) => string | null> = [
  (card) =>
    card.startError != null
      ? errorCopy(card.startError, card.identifier).heading
      : null,
  (card) =>
    card.sessionLost === true &&
    card.column !== "in_review" &&
    card.column !== "parked" &&
    card.column !== "done"
      ? "Session lost"
      : null,
  (card) =>
    card.cleanupBlocked != null && card.cleanupBlocked.length > 0
      ? "Uncommitted work: cleanup blocked"
      : null,
];

export function needsAttention(card: CardModel): boolean {
  return ATTENTION_TITLES.some((title) => title(card) != null);
}

export function errorCopy(
  err: StartError,
  identifier: string,
): {
  heading: string;
  detail?: string;
} {
  switch (err.variant) {
    case "branch-conflict":
      return {
        heading: "Start failed: branch checked out elsewhere",
        detail: `Branch ${identifier} is attached to another worktree.`,
      };
    case "repl-timeout":
      return { heading: "Start failed: Claude didn't start" };
    default:
      return { heading: `Start failed: ${err.step}` };
  }
}
