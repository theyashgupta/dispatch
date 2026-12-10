import type { ReactNode } from "react";
import { CircleCheck } from "lucide-react";
import { cn } from "cn";
import type { FindingSeverity } from "../../../../shared/pr-review.js";
import { Button } from "@/components/ui/button";
import { SEVERITY_LABEL } from "@/modules/pull-requests/domain/pr-review";
import {
  isWideStrip,
  type PassDecision,
  type StripSegment,
} from "@/modules/pull-requests/domain/pr-review-pass";
import { PrSeverity } from "./PrSeverity";

interface PrPassStripProps {
  segments: StripSegment[];
  undecided: number;
  lead?: ReactNode;
  tail: ReactNode;
  onJump?: (id: string) => void;
}

const SOFT: Record<FindingSeverity, string> = {
  blocker: "bg-(--danger-soft)",
  "should-fix": "bg-(--warn-soft)",
  nit: "bg-muted",
};

const SOLID: Record<FindingSeverity, string> = {
  blocker: "bg-(--destructive)",
  "should-fix": "bg-(--status-stale)",
  nit: "bg-muted-foreground",
};

const DECISION_LABEL: Record<PassDecision, string> = {
  keep: "kept",
  edit: "edited",
  dismiss: "dismissed",
  none: "undecided",
};

function segmentLabel(segment: StripSegment, index: number): string {
  const state = segment.posted ? "posted" : DECISION_LABEL[segment.decision];
  return `Finding ${index + 1}, ${SEVERITY_LABEL[segment.severity]}, ${state}`;
}

function isKept(segment: StripSegment): boolean {
  return segment.decision === "keep" || segment.decision === "edit";
}

function WideSegment({
  segment,
  index,
  onJump,
}: {
  segment: StripSegment;
  index: number;
  onJump?: (id: string) => void;
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      aria-label={segmentLabel(segment, index)}
      aria-current={segment.current ? "step" : undefined}
      disabled={!onJump}
      className={cn(
        "w-14 tabular-nums disabled:opacity-100",
        isKept(segment) && `border-transparent ${SOFT[segment.severity]}`,
        segment.posted && "border-transparent bg-(--ok-soft)",
        segment.decision === "dismiss" && "line-through opacity-50",
        segment.current && "border-(--accent) bg-(--accent-soft)",
      )}
      onClick={() => onJump?.(segment.id)}
    >
      <PrSeverity severity={segment.severity} iconOnly />
      {index + 1}
    </Button>
  );
}

function ThinSegment({
  segment,
  index,
  onJump,
}: {
  segment: StripSegment;
  index: number;
  onJump?: (id: string) => void;
}) {
  const decided = isKept(segment) || segment.posted;
  return (
    <Button
      variant="ghost"
      aria-label={segmentLabel(segment, index)}
      aria-current={segment.current ? "step" : undefined}
      disabled={!onJump}
      className="h-6 max-w-12 min-w-1 flex-1 basis-0 px-0 hover:bg-transparent disabled:opacity-100"
      onClick={() => onJump?.(segment.id)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "block w-full rounded-xs",
          segment.current ? "h-4" : "h-2",
          segment.decision === "dismiss"
            ? "bg-(--border-strong)"
            : decided || segment.current
              ? SOLID[segment.severity]
              : SOFT[segment.severity],
          segment.current && "outline-1 outline-offset-1 outline-(--accent)",
        )}
      />
    </Button>
  );
}

export function PrPassStrip({
  segments,
  undecided,
  lead,
  tail,
  onJump,
}: PrPassStripProps) {
  const wide = isWideStrip(segments.length);
  const Segment = wide ? WideSegment : ThinSegment;
  return (
    <div className="sticky top-0 z-1 -mx-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border bg-(--surface-column) px-4 py-2.5">
      {lead}
      {undecided === 0 && (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs whitespace-nowrap text-(--status-ok)">
          <CircleCheck aria-hidden="true" className="size-3.5" />
          All {segments.length} decided
        </span>
      )}
      <nav
        aria-label="Findings"
        className={cn(
          "flex items-center overflow-x-auto",
          wide ? "max-w-full flex-none gap-1" : "min-w-24 flex-1 gap-0.5",
        )}
      >
        {segments.map((segment, index) => (
          <Segment
            key={segment.id}
            segment={segment}
            index={index}
            onJump={onJump}
          />
        ))}
      </nav>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2">
        {tail}
      </div>
    </div>
  );
}
