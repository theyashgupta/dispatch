import type { ReactNode } from "react";
import type { ReviewFinding } from "../../../../shared/pr-review.js";
import { Kbd, KbdGroup } from "@/components/ui/kbd";
import { groupBySeverity } from "@/modules/pull-requests/domain/pr-review-findings";
import { PrSeverity } from "./PrSeverity";

interface PrReviewStageProps {
  title: string;
  costLine: string;
  findings: readonly ReviewFinding[];
  countText?: string | undefined;
  terminal: ReactNode;
  actions?: ReactNode;
  hint?: boolean;
  children?: ReactNode;
}

export function PrReviewStage({
  title,
  costLine,
  findings,
  countText,
  terminal,
  actions,
  hint = false,
  children,
}: PrReviewStageProps) {
  const groups = groupBySeverity(findings);
  return (
    <div className="sticky top-0 z-1 flex flex-col gap-3 border-b border-border bg-background py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="m-0 text-base font-semibold">{title}</h3>
          <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
            {costLine}
          </span>
        </div>
        {terminal}
      </div>
      {(groups.length > 0 || countText || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-center gap-4 text-sm tabular-nums">
            {groups.map((group) => (
              <span
                key={group.severity}
                className="inline-flex items-center gap-1"
              >
                <PrSeverity severity={group.severity} iconOnly />
                {group.findings.length}
              </span>
            ))}
            {countText && (
              <span className="text-muted-foreground">{countText}</span>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          )}
        </div>
      )}
      {children}
      {hint && (
        <p className="m-0 hidden flex-wrap items-center gap-4 text-xs text-muted-foreground md:flex">
          <span className="inline-flex items-center gap-1">
            <KbdGroup>
              <Kbd>j</Kbd>
              <Kbd>k</Kbd>
            </KbdGroup>
            move
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>x</Kbd>
            select
          </span>
          <span className="inline-flex items-center gap-1">
            <Kbd>o</Kbd>
            open
          </span>
        </p>
      )}
    </div>
  );
}
