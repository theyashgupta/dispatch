import type { ReactNode } from "react";
import type { ReviewRun } from "../../../../shared/pr-review.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  SEVERITY_LABEL,
  runningTitle,
} from "@/modules/pull-requests/domain/pr-review";
import { groupBySeverity } from "@/modules/pull-requests/domain/pr-review-findings";
import { PrReviewStage } from "./PrReviewStage";
import { PrSeverity } from "./PrSeverity";

interface PrReviewRunningProps {
  run: ReviewRun;
  costLine: string;
  terminal: ReactNode;
  live: boolean;
  stopping: boolean;
  capText: string;
  capValid: boolean;
  raising: boolean;
  runningAgain: boolean;
  error: string | null;
  onCancel: () => void;
  onCapTextChange: (text: string) => void;
  onRaiseCap: () => void;
  onRunAgain: () => void;
  onSkip: () => void;
}

export function PrReviewRunning({
  run,
  costLine,
  terminal,
  live,
  stopping,
  capText,
  capValid,
  raising,
  runningAgain,
  error,
  onCancel,
  onCapTextChange,
  onRaiseCap,
  onRunAgain,
  onSkip,
}: PrReviewRunningProps) {
  const capped = run.status === "capped" && live;
  const waiting = run.status === "waiting" && live;
  return (
    <>
      <PrReviewStage
        title={runningTitle(run)}
        costLine={`${costLine} · ${run.playbook}`}
        findings={run.findings}
        countText={`Findings · ${run.findings.length} so far`}
        terminal={terminal}
        actions={
          live && (
            <>
              <LoadingButton
                variant="secondary"
                loading={stopping}
                onClick={onCancel}
              >
                Cancel
              </LoadingButton>
              {capped && (
                <>
                  <div className="flex items-center gap-2">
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
                      className="w-24 font-mono"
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
                </>
              )}
              {waiting && (
                <LoadingButton
                  variant="primary"
                  loading={runningAgain}
                  onClick={onRunAgain}
                >
                  Run again
                </LoadingButton>
              )}
            </>
          )
        }
      >
        {capped && (
          <p className="m-0 text-sm text-muted-foreground">
            The session is kept. Raise the cap to let the review continue, or
            cancel it.
          </p>
        )}
        {waiting && (
          <p className="m-0 text-sm text-muted-foreground">
            Claude ended its answer before the review finished. Answer it in the
            chat to continue, or run the review again.
          </p>
        )}
      </PrReviewStage>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <div className="flex flex-col gap-6">
        {groupBySeverity(run.findings).map((group) => (
          <section
            key={group.severity}
            aria-label={`${SEVERITY_LABEL[group.severity]} findings`}
            className="flex flex-col gap-2"
          >
            <div className="flex items-center gap-3 px-4 text-sm">
              <PrSeverity severity={group.severity} />
              <span className="text-muted-foreground tabular-nums">
                {group.findings.length}
              </span>
            </div>
            {group.findings.map((finding) => (
              <Card
                key={finding.id}
                className="flex-row items-center gap-3 px-4 py-3 text-sm shadow-none"
              >
                <span className="max-w-1/2 shrink-0 truncate font-mono text-xs text-muted-foreground">
                  {finding.file}:{finding.line}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {finding.comment.split("\n")[0]}
                </span>
              </Card>
            ))}
          </section>
        ))}
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        You can select and post when the review is done.{" "}
        <Button variant="link" className="text-xs" onClick={onSkip}>
          Skip to the finished review
        </Button>
      </p>
    </>
  );
}
