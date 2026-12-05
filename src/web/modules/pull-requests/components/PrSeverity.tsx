import type { FindingSeverity } from "../../../../shared/pr-review.js";
import { SEVERITY_LABEL } from "@/modules/pull-requests/domain/pr-review";

const SEVERITY_TEXT: Record<FindingSeverity, string> = {
  blocker: "text-destructive-text",
  "should-fix": "text-(--status-stale)",
  nit: "text-muted-foreground",
};

export function PrSeverity({ severity }: { severity: FindingSeverity }) {
  return (
    <span className={SEVERITY_TEXT[severity]}>{SEVERITY_LABEL[severity]}</span>
  );
}
