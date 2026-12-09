import {
  REVIEW_TEXT_MAX,
  type ReviewFinding,
  type ReviewRun,
} from "../../../../shared/pr-review.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import { LoadingButton } from "@/components/LoadingButton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  findingsCountLabel,
  hiddenLabel,
  shortSha,
} from "@/modules/pull-requests/domain/pr-review";
import { PrSeverity } from "./PrSeverity";

interface PrReviewFindingsProps {
  run: ReviewRun;
  latestHeadSha: string;
  costLine: string;
  findings: ReviewFinding[];
  hidden: ReviewFinding[];
  showAll: boolean;
  selected: ReadonlySet<string>;
  posted: ReadonlySet<string>;
  dismissed: ReadonlySet<string>;
  texts: Record<string, string>;
  runningAgain: boolean;
  previewing: boolean;
  error: string | null;
  onToggleShowAll: () => void;
  onSelect: (id: string, selected: boolean) => void;
  onTextChange: (id: string, text: string) => void;
  onAsk: (id: string) => void;
  onRecheck: (id: string) => void;
  onDismiss: (id: string, dismissed: boolean) => void;
  onRunAgain: () => void;
  onReview: () => void;
}

export function PrReviewFindings({
  run,
  latestHeadSha,
  costLine,
  findings,
  hidden,
  showAll,
  selected,
  posted,
  dismissed,
  texts,
  runningAgain,
  previewing,
  error,
  onToggleShowAll,
  onSelect,
  onTextChange,
  onAsk,
  onRecheck,
  onDismiss,
  onRunAgain,
  onReview,
}: PrReviewFindingsProps) {
  const total = run.findings.length;
  const count = selected.size;
  const sha = (
    <span className="font-mono text-xs">{shortSha(run.headSha)}</span>
  );
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1 text-sm">
          {run.status === "failed" ? (
            <span>Review failed at {sha}</span>
          ) : latestHeadSha === run.headSha ? (
            <span>Reviewed at {sha}, head has not moved</span>
          ) : (
            <span>
              Reviewed at {sha}, head moved to{" "}
              <span className="font-mono text-xs">
                {shortSha(latestHeadSha)}
              </span>
              . Run again to review the new commits.
            </span>
          )}
          <span className="font-mono text-xs text-muted-foreground">
            {costLine}
          </span>
        </div>
        <LoadingButton
          variant="secondary"
          loading={runningAgain}
          onClick={onRunAgain}
        >
          Run again
        </LoadingButton>
      </div>
      {run.error && <ErrorAlert>{run.error}</ErrorAlert>}
      {run.findingsError && (
        <ErrorAlert>
          The findings file is not valid: {run.findingsError}. The list shows
          the last valid findings.
        </ErrorAlert>
      )}
      <div className="text-xs text-muted-foreground">
        Findings · {findingsCountLabel(run.findings)}
        {hidden.length > 0 && !showAll && (
          <>
            . {hiddenLabel(hidden)}:{" "}
            <Button
              variant="link"
              className="text-xs"
              onClick={onToggleShowAll}
            >
              show all {total}
            </Button>
          </>
        )}
        {showAll && dismissed.size > 0 && (
          <>
            .{" "}
            <Button
              variant="link"
              className="text-xs"
              onClick={onToggleShowAll}
            >
              Hide dismissed
            </Button>
          </>
        )}
      </div>
      {findings.map((finding) => {
        const isDismissed = dismissed.has(finding.id);
        const where = `${finding.file}:${finding.line}`;
        return (
          <Card
            key={finding.id}
            className="flex-row items-start gap-3 px-4 py-3 shadow-none"
          >
            <Checkbox
              className="mt-1"
              checked={selected.has(finding.id)}
              disabled={isDismissed}
              aria-label={`Post finding at ${where}`}
              onCheckedChange={(value) => onSelect(finding.id, value === true)}
            />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <PrSeverity severity={finding.severity} />
                <span className="flex min-w-0 items-center gap-(--space-xs) font-mono text-xs wrap-anywhere text-muted-foreground">
                  <FileTypeIcon path={finding.file} />
                  {where}
                </span>
                {finding.state && (
                  <Badge
                    tone={finding.state === "fixed" ? "success" : "neutral"}
                  >
                    {finding.state === "fixed" ? "Fixed" : "Open"}
                  </Badge>
                )}
                {posted.has(finding.id) && <Badge tone="neutral">Posted</Badge>}
                {isDismissed && <Badge tone="neutral">Dismissed</Badge>}
              </div>
              <Textarea
                aria-label="Comment text"
                rows={2}
                maxLength={REVIEW_TEXT_MAX}
                value={texts[finding.id] ?? finding.comment}
                onChange={(event) =>
                  onTextChange(finding.id, event.target.value)
                }
              />
              <div className="flex flex-wrap justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  Why: {finding.reason}
                </span>
                <span className="flex gap-3">
                  <Button
                    variant="link"
                    className="text-xs"
                    onClick={() => onAsk(finding.id)}
                  >
                    Ask
                  </Button>
                  <Button
                    variant="link"
                    className="text-xs"
                    onClick={() => onRecheck(finding.id)}
                  >
                    Recheck
                  </Button>
                  <Button
                    variant="link"
                    className="text-xs"
                    onClick={() => onDismiss(finding.id, !isDismissed)}
                  >
                    {isDismissed ? "Restore" : "Dismiss"}
                  </Button>
                </span>
              </div>
            </div>
          </Card>
        );
      })}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <div className="sticky bottom-0 z-1 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-background py-3 text-sm">
        <span>
          {count} of {total} selected{" "}
          <span className="text-muted-foreground">
            · {count} inline {count === 1 ? "comment" : "comments"}
          </span>
        </span>
        <LoadingButton
          variant="primary"
          loading={previewing}
          disabled={count === 0}
          onClick={onReview}
        >
          Review and post {count}
        </LoadingButton>
      </div>
    </>
  );
}
