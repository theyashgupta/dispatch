import { membersOf } from "./group-members.js";
import type { Card as CardModel } from "./types.js";

export type PinnedCard = {
  card: CardModel;
  kind: "stub" | "hydrated";
  members: CardModel[];
};

/** Returns the pinned card to act on when a live-window lookup misses. See docs/adr/card-search-results.md. */
export function actionablePinnedCard(
  id: string | null | undefined,
  pinned: PinnedCard | null,
): CardModel | null {
  return pinned != null && pinned.kind === "hydrated" && pinned.card.id === id
    ? pinned.card
    : null;
}

/** Decides whether a member row is actionable in the pinned-fallback case. See docs/adr/card-search-results.md. */
export function actionablePinnedMembers(
  id: string | null | undefined,
  pinned: PinnedCard | null,
): boolean {
  return pinned != null && pinned.kind === "hydrated" && pinned.card.id === id;
}

export function pinFromBoard(
  id: string | null,
  cards: CardModel[],
): PinnedCard | null {
  const live = id == null ? undefined : cards.find((card) => card.id === id);
  return live == null
    ? null
    : { card: live, kind: "hydrated", members: membersOf(live, cards) };
}

export function selectedCardOf(
  cards: readonly CardModel[] | undefined,
  selectedId: string | null,
  pinned: PinnedCard | null,
): CardModel | null {
  return (
    cards?.find((card) => card.id === selectedId) ??
    (pinned?.card.id === selectedId ? pinned.card : null)
  );
}
