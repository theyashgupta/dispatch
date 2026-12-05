import type { ReviewRun } from "../../../../shared/pr-review.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  formatUsd,
  shortSha,
  sortBySeverity,
} from "@/modules/pull-requests/domain/pr-review";
import { PrSeverity } from "./PrSeverity";

interface PrReviewRunningProps {
  run: ReviewRun;
  costLine: string;
  live: boolean;
  stopping: boolean;
  capText: string;
  capValid: boolean;
  raising: boolean;
  error: string | null;
  onCancel: () => void;
  onCapTextChange: (text: string) => void;
  onRaiseCap: () => void;
  onSkip: () => void;
}

export function PrReviewRunning({
  run,
  costLine,
  live,
  stopping,
  capText,
  capValid,
  raising,
  error,
  onCancel,
  onCapTextChange,
  onRaiseCap,
  onSkip,
}: PrReviewRunningProps) {
  const capped = run.status === "capped";
  return (
    <>
      <Card className="flex-row flex-wrap items-center justify-between gap-4 px-4 py-3 shadow-none">
        <div className="flex min-w-0 flex-col gap-1 text-sm">
          {capped ? (
            <span>
              Stopped at the {formatUsd(run.capUsd)} spend cap at{" "}
              <span className="font-mono text-xs">{shortSha(run.headSha)}</span>{" "}
              with {run.playbook}
            </span>
          ) : (
            <span>
              Reviewing at{" "}
              <span className="font-mono text-xs">{shortSha(run.headSha)}</span>{" "}
              with {run.playbook}
            </span>
          )}
          <span className="font-mono text-xs text-muted-foreground">
            {costLine}
          </span>
        </div>
        {live && (
          <LoadingButton
            variant="secondary"
            loading={stopping}
            onClick={onCancel}
          >
            Cancel
          </LoadingButton>
        )}
      </Card>
      {capped && live && (
        <Card className="gap-3 px-4 py-3 shadow-none">
          <p className="m-0 text-sm">
            The session is kept. Raise the cap to let the review continue, or
            cancel it.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex w-24 flex-col gap-1">
              <Label
                htmlFor="pr-review-raise-cap"
                className="text-xs text-muted-foreground"
              >
                New cap
              </Label>
              <Input
                id="pr-review-raise-cap"
                value={capText}
                aria-invalid={!capValid || undefined}
                className="font-mono"
                onChange={(event) => onCapTextChange(event.target.value)}
              />
            </div>
            <LoadingButton
              variant="primary"
              loading={raising}
              disabled={!capValid}
              onClick={onRaiseCap}
            >
              Raise cap and continue
            </LoadingButton>
          </div>
        </Card>
      )}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <div className="text-xs text-muted-foreground">
        Findings · {run.findings.length} so far
      </div>
      {sortBySeverity(run.findings).map((finding) => (
        <Card
          key={finding.id}
          className="gap-1 px-4 py-3 text-sm opacity-70 shadow-none"
        >
          <div className="flex flex-wrap gap-3">
            <PrSeverity severity={finding.severity} />
            <span className="font-mono text-xs text-muted-foreground">
              {finding.file}:{finding.line}
            </span>
          </div>
          <div>{finding.comment}</div>
        </Card>
      ))}
      <div className="text-xs text-muted-foreground">
        You can select and post when the review is done.{" "}
        <Button variant="link" className="text-xs" onClick={onSkip}>
          Skip to the finished review
        </Button>
      </div>
    </>
  );
}
