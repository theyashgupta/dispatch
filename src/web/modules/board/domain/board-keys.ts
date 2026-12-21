import { COLUMNS, type Card } from "../../../../shared/types.js";

export type BoardDirection = "j" | "k" | "h" | "l";

export const CARD_DOM_PREFIX = "board-card-";

export function awaitingCleanup(
  card: Pick<Card, "tmuxSession" | "workspacePath">,
): boolean {
  return card.tmuxSession != null || card.workspacePath != null;
}

/**
 * The board's card ids per column in display order.
 *
 * @remarks Ungrouped cards, Done cards awaiting first.
 */
export function boardLanes(cards: readonly Card[]): string[][] {
  return COLUMNS.map((column) => {
    const lane = cards.filter((c) => c.column === column && c.groupId == null);
    const ordered =
      column === "done"
        ? [
            ...lane.filter(awaitingCleanup),
            ...lane.filter((c) => !awaitingCleanup(c)),
          ]
        : lane;
    return ordered.map((c) => c.id);
  });
}

export function nextFocusedCard(
  lanes: readonly (readonly string[])[],
  focused: string | null,
  direction: BoardDirection,
  startLane = 0,
): string | null {
  const col =
    focused == null ? -1 : lanes.findIndex((l) => l.includes(focused));
  if (col === -1 || focused == null)
    return (
      [...lanes.slice(startLane), ...lanes.slice(0, startLane)].find(
        (lane) => lane.length > 0,
      )?.[0] ?? null
    );
  const lane = lanes[col] ?? [];
  const row = lane.indexOf(focused);
  if (direction === "j")
    return lane[Math.min(row + 1, lane.length - 1)] ?? focused;
  if (direction === "k") return lane[Math.max(row - 1, 0)] ?? focused;
  const step = direction === "l" ? 1 : -1;
  for (let c = col + step; c >= 0 && c < lanes.length; c += step) {
    const target = lanes[c] ?? [];
    if (target.length > 0)
      return target[Math.min(row, target.length - 1)] ?? focused;
  }
  return focused;
}
