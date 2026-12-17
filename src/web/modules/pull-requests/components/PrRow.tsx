import {
  CircleCheck,
  CircleDashed,
  CircleX,
  GitCommitHorizontal,
  LoaderCircle,
  type LucideIcon,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import type { FindingSeverity } from "../../../../shared/pr-review.js";
import type { PrRow as PrRowData } from "../../../../shared/pr-rows.js";
import { formatAge, nowMs } from "../../../../shared/format-age.js";
import { withoutBubbling } from "@/components/without-bubbling";
import { ListItemRow } from "@/components/ListItemRow";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  NextStep,
  RowAction,
} from "@/modules/pull-requests/domain/pr-list-rows";
import { ChatDiffStat } from "@/components/chat/ChatDiff";
import { PrAuthorAvatar } from "./PrAuthorAvatar";
import { PrSeverity } from "./PrSeverity";

const STEP_ICON: Record<NextStep, { icon: LucideIcon; className: string }> = {
  decide: { icon: TriangleAlert, className: "text-(--status-stale)" },
  reviewing: { icon: LoaderCircle, className: "text-(--accent-text)" },
  "new-commits": {
    icon: GitCommitHorizontal,
    className: "text-(--status-stale)",
  },
  failed: { icon: CircleX, className: "text-destructive-text" },
  "not-reviewed": { icon: CircleDashed, className: "text-muted-foreground" },
  done: { icon: CircleCheck, className: "text-(--status-ok)" },
};

const ACTION_VARIANT: Record<
  RowAction["kind"],
  "primary" | "secondary" | "ghost"
> = {
  decide: "primary",
  watch: "secondary",
  "raise-cap": "secondary",
  "run-again": "secondary",
  start: "secondary",
  open: "ghost",
};

export function PrStepIcon({
  step,
  className,
}: {
  step: NextStep;
  className?: string;
}) {
  const { icon: Icon, className: tone } = STEP_ICON[step];
  return (
    <Icon
      aria-hidden="true"
      className={cn("size-4 shrink-0", tone, className)}
    />
  );
}

interface PrRowProps {
  row: PrRowData;
  step: NextStep;
  action: RowAction;
  stateText: string;
  severities: { severity: FindingSeverity; count: number }[];
  layout: "table" | "pane";
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onAction: () => void;
  onRemove?: () => void;
}

export function PrRow({
  row,
  step,
  action,
  stateText,
  severities,
  layout,
  selected,
  busy,
  onSelect,
  onAction,
  onRemove,
}: PrRowProps) {
  const table = layout === "table";
  const state =
    step === "decide" && severities.length > 0 ? (
      <span className="inline-flex items-center gap-3 text-sm tabular-nums">
        {severities.map(({ severity, count }) => (
          <span key={severity} className="inline-flex items-center gap-1">
            <PrSeverity severity={severity} iconOnly />
            {count}
          </span>
        ))}
      </span>
    ) : (
      <span className="inline-flex min-w-0 items-center gap-1.5 text-sm">
        <PrStepIcon step={step} />
        <span
          className={cn(
            "truncate",
            STEP_ICON[step].className,
            !table && step !== "new-commits" && "sr-only",
          )}
        >
          {stateText}
        </span>
      </span>
    );

  return (
    <ListItemRow
      id={`pr-row-${row.key}`}
      selected={selected}
      unread={row.unread}
      onSelect={onSelect}
      leading={
        <PrAuthorAvatar author={row.author} authorAvatar={row.authorAvatar} />
      }
      title={
        <>
          {row.title}
          {table && row.reviewRequestedFromMe ? (
            <Badge tone="accent" className="ml-2 align-middle font-normal">
              Requested
            </Badge>
          ) : null}
          {table && row.state === "Draft" ? (
            <Badge tone="neutral" className="ml-2 align-middle font-normal">
              Draft
            </Badge>
          ) : null}
        </>
      }
      detail={[`${row.repo} #${row.number}`, table ? row.author : ""]
        .filter((part) => part !== "")
        .join(" · ")}
      metaClassName={table ? "gap-4" : undefined}
      meta={
        <>
          {table ? (
            <>
              <span className="flex w-24 justify-end">
                {row.lines && (
                  <ChatDiffStat
                    added={row.lines.additions}
                    removed={row.lines.deletions}
                  />
                )}
              </span>
              <span className="flex w-44 min-w-0">{state}</span>
              <span className="w-16 text-right text-sm text-muted-foreground">
                {formatAge(row.createdAt, nowMs()).replace(/ ago$/, "")}
              </span>
              <span className="flex w-32 justify-end">
                <LoadingButton
                  variant={ACTION_VARIANT[action.kind]}
                  size="sm"
                  loading={busy}
                  onClick={withoutBubbling(onAction)}
                >
                  {action.kind === "run-again" && !busy ? (
                    <RotateCcw aria-hidden="true" />
                  ) : null}
                  {action.label}
                </LoadingButton>
              </span>
            </>
          ) : (
            state
          )}
          {onRemove && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Remove ${row.repo}#${row.number} from Recent`}
              onClick={withoutBubbling(onRemove)}
            >
              <X aria-hidden="true" />
            </Button>
          )}
        </>
      }
    />
  );
}
