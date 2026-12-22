import { sessionAgentLabel } from "../../../../shared/server-version.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import type { ReactNode } from "react";
import type { ReviewRun } from "../../../../shared/pr-review.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  SEVERITY_LABEL,
  runningTitle,
} from "@/modules/pull-requests/domain/pr-review";
import { groupBySeverity } from "@/modules/pull-requests/domain/pr-review-findings";
import { PrReviewStage } from "./PrReviewStage";
import { PrSeverity } from "./PrSeverity";

interface PrReviewRunningProps {
  agentLabel?: string;
  run: ReviewRun;
  context: ReactNode;
  costLine: string;
  chat: ReactNode;
  live: boolean;
  locked: boolean;
  stopping: boolean;
  raiseCap: ReactNode;
  runningAgain: boolean;
  error: string | null;
  onCancel: () => void;
  onRunAgain: () => void;
  onSkip: () => void;
}

export function PrReviewRunning({
  agentLabel,
  run,
  context,
  costLine,
  chat,
  live,
  locked,
  stopping,
  raiseCap,
  runningAgain,
  error,
  onCancel,
  onRunAgain,
  onSkip,
}: PrReviewRunningProps) {
  const label = sessionAgentLabel(agentLabel, DEFAULT_AGENT_LABEL);
  const capped = run.status === "capped" && live && !locked;
  const waiting = run.status === "waiting" && live && !locked;
  return (
    <>
      <PrReviewStage
        title={runningTitle(run, label)}
        costLine={!run.playbook ? costLine : `${costLine} · ${run.playbook}`}
        findings={run.findings}
        countText={`Findings · ${run.findings.length} so far`}
        chat={chat}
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
              {capped && raiseCap}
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
            {run.error
              ? `${label} stopped before the review finished. Run the review again to continue.`
              : "The review stopped before it finished. Answer in the chat to continue, or run the review again."}
          </p>
        )}
      </PrReviewStage>
      {context}
      {run.status === "waiting" && run.error && (
        <ErrorAlert>{run.error}</ErrorAlert>
      )}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <div className="flex flex-col gap-6">
        {groupBySeverity(run.findings).map((group) => (
          <section
            key={group.severity}
            aria-label={`${SEVERITY_LABEL[group.severity]} findings`}
            className="@container flex flex-col gap-2"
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
                className="flex-row items-center gap-3 px-4 py-3 text-sm shadow-none @max-sm:flex-col @max-sm:items-stretch @max-sm:gap-1"
              >
                <span
                  title={`${finding.file}:${finding.line}`}
                  className="flex min-w-0 shrink-0 font-mono text-xs text-muted-foreground @sm:max-w-1/2"
                >
                  <span dir="rtl" className="min-w-0 truncate text-left">
                    <bdi dir="ltr">{finding.file}</bdi>
                  </span>
                  <span className="shrink-0">:{finding.line}</span>
                </span>
                <span
                  title={finding.comment}
                  className="min-w-0 text-muted-foreground @max-sm:wrap-anywhere @sm:flex-1 @sm:truncate"
                >
                  {finding.comment.split("\n")[0]}
                </span>
              </Card>
            ))}
          </section>
        ))}
      </div>
      <p className="m-0 text-xs text-muted-foreground">
        You can select and post when the review is done.{" "}
        <Button variant="link" className="min-h-6 text-xs" onClick={onSkip}>
          Skip to the finished review
        </Button>
      </p>
    </>
  );
}
