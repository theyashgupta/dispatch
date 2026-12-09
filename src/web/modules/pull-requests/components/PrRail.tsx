import type { KeyboardEvent } from "react";
import { PanelLeftOpen } from "lucide-react";
import type { PrRow } from "../../../../shared/pr-rows.js";
import type { PrReviewStatus } from "../../../../shared/pr-review.js";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { reviewStatusChip } from "@/modules/pull-requests/domain/pr-review";
import { PrAuthorAvatar } from "./PrAuthorAvatar";
import { PrStatusDot } from "./PrTerminalToggle";

interface PrRailProps {
  id: string;
  rows: readonly PrRow[];
  selectedKey: string | null;
  statusOf: (row: PrRow) => PrReviewStatus;
  onSelect: (row: PrRow) => void;
  onExpand: () => void;
}

export function PrRail({
  id,
  rows,
  selectedKey,
  statusOf,
  onSelect,
  onExpand,
}: PrRailProps) {
  return (
    <nav
      id={id}
      aria-label="Pull requests"
      className="flex h-full min-h-0 w-16 flex-none flex-col border-r border-border bg-(--surface-column)"
    >
      <div className="flex flex-none justify-center border-b border-border py-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Show the pull request list"
          onClick={onExpand}
        >
          <PanelLeftOpen aria-hidden="true" />
        </Button>
      </div>
      <div className="scroll-stable-y flex min-h-0 flex-1 flex-col items-center gap-1 overflow-y-auto py-2">
        {rows.map((row) => {
          const chip = reviewStatusChip(statusOf(row));
          return (
            <Tooltip key={row.key}>
              <TooltipTrigger asChild>
                <button
                  id={`pr-row-${row.key}`}
                  type="button"
                  aria-label={`${row.title}, ${chip.label}`}
                  aria-current={row.key === selectedKey ? "true" : undefined}
                  onClick={() => onSelect(row)}
                  onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                    if (event.key !== "Enter" || event.repeat) return;
                    event.preventDefault();
                    onSelect(row);
                  }}
                  className="flex h-9 w-12 flex-none cursor-pointer items-center justify-center gap-1.5 rounded-md border border-transparent hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-[current=true]:border-(--border-strong) aria-[current=true]:bg-card"
                >
                  <PrAuthorAvatar
                    author={row.author}
                    authorAvatar={row.authorAvatar}
                  />
                  <PrStatusDot tone={chip.tone} />
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" sideOffset={8}>
                <span className="block font-medium">{row.title}</span>
                <span className="block">{chip.label}</span>
              </TooltipContent>
            </Tooltip>
          );
        })}
      </div>
    </nav>
  );
}
