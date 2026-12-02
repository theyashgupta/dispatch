import { Check, ExternalLink, MoreHorizontal, Play } from "lucide-react";
import type { Card } from "../../../../shared/types.js";
import { LinearStateChip } from "@/components/badges";
import { ListItemRow } from "@/components/ListItemRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { withoutBubbling } from "@/components/without-bubbling";
import { ticketActionsFor } from "@/modules/tickets/domain/ticket-actions";
import { dispatchChipLabel } from "@/modules/tickets/domain/ticket-rows";

interface TicketRowProps {
  card: Card;
  selected: boolean;
  onSelect: () => void;
  onStart: () => void;
  onDone: () => void;
  iconOnly: boolean;
  showState: boolean;
  showTeam: boolean;
  showCycle: boolean;
}

const PRIORITY_DOT: Record<number, { dot: string; label: string }> = {
  1: { dot: "bg-(--prio-urgent)", label: "Urgent priority" },
  2: { dot: "bg-(--prio-high)", label: "High priority" },
  3: { dot: "bg-(--prio-medium)", label: "Medium priority" },
  4: { dot: "bg-(--prio-low)", label: "Low priority" },
};

export function TicketRow({
  card,
  selected,
  onSelect,
  onStart,
  onDone,
  iconOnly,
  showState,
  showTeam,
  showCycle,
}: TicketRowProps) {
  const actions = ticketActionsFor(card);
  const priorityDot = PRIORITY_DOT[card.priority];
  const dispatchLabel = dispatchChipLabel(card);
  const canDone = actions.includes("done");
  const canOpen = actions.includes("open");

  return (
    <ListItemRow
      id={`ticket-row-${card.id}`}
      selected={selected}
      unread={false}
      onSelect={onSelect}
      leading={
        <>
          {priorityDot ? (
            <span
              role="img"
              aria-label={priorityDot.label}
              title={priorityDot.label}
              className={`size-1.5 shrink-0 rounded-full ${priorityDot.dot}`}
            />
          ) : null}
          {showState ? <LinearStateChip card={card} /> : null}
        </>
      }
      title={
        <>
          <span className="mr-2 inline-block font-mono text-xs font-semibold text-muted-foreground">
            {card.identifier}
          </span>
          {card.title}
        </>
      }
      metaClassName="flex-wrap gap-1"
      meta={
        <>
          {showCycle && card.cycle != null ? (
            <Badge tone="neutral">{`Cycle ${card.cycle}`}</Badge>
          ) : null}
          {showTeam && card.team ? (
            <Badge tone="neutral">{card.team.key}</Badge>
          ) : null}
          {dispatchLabel !== null ? (
            <Badge tone="neutral">{dispatchLabel}</Badge>
          ) : null}
          {iconOnly ? null : (
            <div className="pointer-events-none flex items-center gap-1 opacity-0 group-focus-within/item:pointer-events-auto group-focus-within/item:opacity-100 group-hover/item:pointer-events-auto group-hover/item:opacity-100">
              {canDone ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="md"
                  onClick={withoutBubbling(onDone)}
                >
                  <Check aria-hidden="true" strokeWidth={2} />
                  Done
                </Button>
              ) : null}
              {canOpen ? (
                <Button asChild variant="secondary" size="md">
                  <a
                    href={card.url ?? ""}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <ExternalLink aria-hidden="true" strokeWidth={2} />
                    Open in Linear
                  </a>
                </Button>
              ) : null}
            </div>
          )}
          {actions.includes("start") ? (
            <Button
              type="button"
              variant="secondary"
              size="md"
              aria-label={iconOnly ? "Start" : undefined}
              onClick={withoutBubbling(onStart)}
            >
              <Play aria-hidden="true" strokeWidth={2} />
              {!iconOnly && "Start"}
            </Button>
          ) : null}
          {iconOnly && (canDone || canOpen) ? (
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-md"
                  aria-label="Row actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  <MoreHorizontal aria-hidden="true" strokeWidth={2} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                onClick={(event) => event.stopPropagation()}
              >
                {canDone ? (
                  <DropdownMenuItem onSelect={onDone}>
                    <Check aria-hidden="true" />
                    Done
                  </DropdownMenuItem>
                ) : null}
                {canOpen ? (
                  <DropdownMenuItem asChild>
                    <a
                      href={card.url ?? ""}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <ExternalLink aria-hidden="true" />
                      Open in Linear
                    </a>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </>
      }
    />
  );
}
