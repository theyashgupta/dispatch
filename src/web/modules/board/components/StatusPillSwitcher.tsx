import { isInboxDismissed } from "../../../../shared/inbox-count.js";
import { columnCount } from "../../../../shared/snapshot-counts.js";
import { COLUMNS } from "../../../../shared/types.js";
import type { Card, Column as ColumnId } from "../../../../shared/types.js";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import { columnLabelSentence } from "@/modules/board/domain/card-marks";

interface StatusPillSwitcherProps {
  cards: Card[];
  doneTotal?: number;
  active: ColumnId | null;
  onSelect: (column: ColumnId) => void;
}

export function StatusPillSwitcher({
  cards,
  doneTotal,
  active,
  onSelect,
}: StatusPillSwitcherProps) {
  return (
    <nav
      aria-label="Jump to board column"
      className="flex flex-none items-center gap-(--space-sm) overflow-x-auto border-b border-border bg-background px-(--space-lg) py-(--space-sm)"
    >
      <ToggleGroup
        type="single"
        value={active ?? ""}
        rovingFocus={false}
        role={undefined}
        className="shrink-0 gap-(--space-sm)"
      >
        {COLUMNS.map((column) => {
          const loaded = cards.filter(
            (c) =>
              c.column === column && c.groupId == null && !isInboxDismissed(c),
          ).length;
          const count = columnCount(column, loaded, doneTotal);
          const isActive = column === active;
          return (
            <ToggleGroupItem
              key={column}
              value={column}
              role={undefined}
              aria-checked={undefined}
              aria-current={isActive ? "true" : undefined}
              aria-label={`${columnLabelSentence(column)}, ${count} card${
                count === 1 ? "" : "s"
              }`}
              onClick={() => onSelect(column)}
              className="-my-2 h-auto rounded-none px-0 py-2 hover:bg-transparent hover:text-inherit data-[spacing=0]:first:rounded-l-none data-[spacing=0]:last:rounded-r-none data-[state=on]:bg-transparent data-[state=on]:text-inherit"
            >
              <span
                className={cn(
                  "inline-flex h-8 items-center gap-(--space-xs) rounded-md border bg-(--surface-column) px-(--space-sm) text-sm font-medium whitespace-nowrap",
                  isActive
                    ? "border-(--accent) text-(--accent-text)"
                    : "border-border text-muted-foreground",
                )}
              >
                {columnLabelSentence(column)}
                <span className="font-mono text-mono font-normal">{count}</span>
              </span>
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    </nav>
  );
}
