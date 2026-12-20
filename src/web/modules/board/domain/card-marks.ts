import type { Card, Column } from "../../../../shared/types.js";
import { COLUMN_LABELS } from "../../../../shared/column-labels.js";

/**
 * Whether the card's Linear state says nothing its column does not already say.
 *
 * @remarks Only the plain pairs match (To Do with a not-started type, in progress with a started
 * state, in review with a started "review" state, done with completed). Every other column keeps
 * the chip, since Linear lagging behind Dispatch is what the chip then tells the reader.
 */
export function linearStateMatchesColumn(
  card: Pick<Card, "column" | "linearState">,
): boolean {
  const state = card.linearState;
  if (!state) return false;
  const inReview = /review/i.test(state.name);
  switch (card.column) {
    case "todo":
      return ["triage", "backlog", "unstarted"].includes(state.type);
    case "in_progress":
      return state.type === "started" && !inReview;
    case "in_review":
      return state.type === "started" && inReview;
    case "done":
      return state.type === "completed";
    default:
      return false;
  }
}

export function commonSource(
  cards: readonly Pick<Card, "source">[],
): string | null {
  const [head] = cards;
  if (head === undefined) return null;
  const first = head.source ?? "linear";
  return cards.every((card) => (card.source ?? "linear") === first)
    ? first
    : null;
}

export function columnLabelSentence(column: Column): string {
  const label = COLUMN_LABELS[column];
  return label.charAt(0) + label.slice(1).toLowerCase();
}
