import {
  type LucideIcon,
  MessageSquare,
  OctagonAlert,
  TriangleAlert,
} from "lucide-react";
import type { FindingSeverity } from "../../../../shared/pr-review.js";
import { SEVERITY_LABEL } from "@/modules/pull-requests/domain/pr-review";

const SEVERITY_TEXT: Record<FindingSeverity, string> = {
  blocker: "text-destructive-text",
  "should-fix": "text-(--status-stale)",
  nit: "text-muted-foreground",
};

const SEVERITY_ICON: Record<FindingSeverity, LucideIcon> = {
  blocker: OctagonAlert,
  "should-fix": TriangleAlert,
  nit: MessageSquare,
};

export function PrSeverity({
  severity,
  iconOnly = false,
}: {
  severity: FindingSeverity;
  iconOnly?: boolean;
}) {
  const Icon = SEVERITY_ICON[severity];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 ${SEVERITY_TEXT[severity]}`}
    >
      <Icon aria-hidden="true" className="size-4" />
      <span className={iconOnly ? "sr-only" : undefined}>
        {SEVERITY_LABEL[severity]}
      </span>
    </span>
  );
}
