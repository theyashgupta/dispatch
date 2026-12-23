import { formatCount } from "../../../../shared/format-count.js";
import type { Board, BoardCount, BoardKey } from "../../../../shared/types.js";

export interface SwitcherItem {
  key: BoardKey;
  name: string;
  attention: number;
  liveCards: number;
  selected: boolean;
}

/**
 * The active boards in list order with their attention count, live card count and selected mark.
 *
 * @remarks liveCards reads running, not loops, because a card can have a live session outside a loop group.
 */
export function switcherItems(
  boards: readonly Pick<Board, "key" | "name" | "archived">[],
  counts: readonly BoardCount[] | undefined,
  selected: BoardKey | null,
): SwitcherItem[] {
  return boards
    .filter((board) => !board.archived)
    .map((board) => {
      const count = counts?.find((entry) => entry.key === board.key);
      return {
        key: board.key,
        name: board.name,
        attention: count?.attention ?? 0,
        liveCards: count?.running ?? 0,
        selected: board.key === selected,
      };
    });
}

export function attentionLabel(n: number): string {
  return n === 1
    ? "1 item needs attention"
    : `${formatCount(n)} items need attention`;
}

export function liveText(liveCards: number): string | null {
  return liveCards > 0 ? `${formatCount(liveCards)} live` : null;
}
