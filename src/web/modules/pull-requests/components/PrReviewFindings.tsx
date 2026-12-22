import { type ReactNode, useEffect, useRef } from "react";
import {
  CircleCheck,
  Focus,
  List,
  RotateCcw,
  Send,
  TriangleAlert,
} from "lucide-react";
import { ErrorAlert } from "@/components/ErrorAlert";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { LoadingButton } from "@/components/LoadingButton";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Kbd } from "@/components/ui/kbd";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { ReviewStage } from "@/modules/pull-requests/domain/pr-review";
import type {
  PassTally,
  StripSegment,
} from "@/modules/pull-requests/domain/pr-review-pass";
import { PrPassStrip } from "./PrPassStrip";

export type PassView = "one" | "all";

interface PrReviewFindingsProps {
  scopeId: string;
  number: number;
  phone: boolean;
  view: PassView;
  stage: ReviewStage;
  costLine: string;
  overCap: string | null;
  context: ReactNode;
  runError: string | undefined;
  findingsError: string | undefined;
  error: string | null;
  segments: StripSegment[];
  tally: PassTally;
  position: string | null;
  postLabel: string | null;
  reviewUrl: string | null;
  locked: boolean;
  raiseCap?: ReactNode;
  previewing: boolean;
  runningAgain: boolean;
  onView: (view: PassView) => void;
  onJump: (id: string) => void;
  onPost: () => void;
  onFullReview: () => void;
  onRunAgain: () => void;
  onReReview: () => void;
  chat?: ReactNode;
  children: ReactNode;
}

const TYPING = "input, textarea, select, [contenteditable='true']";

const BANNER: Partial<Record<ReviewStage["kind"], string>> = {
  failed: "Fix the cause, then run the review again.",
  stopped:
    "The review was stopped before it finished. Run it again for a full review.",
  "head-moved":
    "The author pushed new commits. Re-review to check your comments, then approve.",
  capped: "The review stopped before it ended. These are the findings so far.",
  waiting:
    "The review stopped before it finished. These are the findings so far.",
  running: "Findings arrive here as the review runs.",
  posted: "Findings you keep now go in a new review.",
};

const RERUN_KINDS = new Set<ReviewStage["kind"]>([
  "failed",
  "stopped",
  "head-moved",
]);

export function PrReviewFindings({
  scopeId,
  number,
  phone,
  view,
  stage,
  costLine,
  overCap,
  context,
  runError,
  findingsError,
  error,
  segments,
  tally,
  position,
  postLabel,
  reviewUrl,
  locked,
  raiseCap = null,
  previewing,
  runningAgain,
  onView,
  onJump,
  onPost,
  onFullReview,
  onRunAgain,
  onReReview,
  chat = null,
  children,
}: PrReviewFindingsProps) {
  const total = segments.length;
  const scopeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.matches(TYPING)) {
      scopeRef.current?.focus({ preventScroll: true });
    }
  }, []);
  useEffect(() => {
    if (document.activeElement === document.body) {
      scopeRef.current?.focus({ preventScroll: true });
    }
  });
  const post = postLabel !== null && (
    <LoadingButton
      variant="primary"
      size="sm"
      loading={previewing}
      aria-keyshortcuts="p"
      onClick={onPost}
    >
      <Send aria-hidden="true" />
      {postLabel}
      {!phone && <Kbd aria-hidden="true">p</Kbd>}
    </LoadingButton>
  );
  const again = (variant: "primary" | "secondary" | "ghost") =>
    !locked &&
    stage.kind !== "head-moved" && (
      <LoadingButton
        variant={variant}
        size="sm"
        loading={runningAgain}
        onClick={onRunAgain}
      >
        Run again
      </LoadingButton>
    );
  const switcher = (
    <ToggleGroup
      type="single"
      variant="segmented"
      aria-label="View"
      value={view}
      className={phone ? "w-full *:flex-1" : undefined}
      onValueChange={(value) => {
        if (value === "one" || value === "all") onView(value);
      }}
    >
      <ToggleGroupItem value="one" aria-keyshortcuts="1">
        <Focus aria-hidden="true" />
        {phone ? "Finding" : "One"}
        {!phone && <Kbd aria-hidden="true">1</Kbd>}
      </ToggleGroupItem>
      <ToggleGroupItem value="all" aria-keyshortcuts="2">
        <List aria-hidden="true" />
        All {phone ? total : null}
        {!phone && <Kbd aria-hidden="true">2</Kbd>}
      </ToggleGroupItem>
    </ToggleGroup>
  );
  const note =
    locked && RERUN_KINDS.has(stage.kind)
      ? "The pull request is no longer open on GitHub."
      : BANNER[stage.kind];

  return (
    <div
      ref={scopeRef}
      id={scopeId}
      tabIndex={-1}
      className="@container flex min-w-0 flex-col gap-4 outline-none"
    >
      {total > 0 &&
        (phone ? (
          <div className="sticky top-0 z-1 -mx-4 flex flex-col gap-2 border-b border-border bg-(--surface-column) px-4 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                #{number}
                {view === "one" && position ? `, finding ${position}` : ""}
              </span>
              {stage.kind !== "running" &&
                stage.kind !== "head-moved" &&
                !locked && (
                  <LoadingButton
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Run again"
                    loading={runningAgain}
                    onClick={onRunAgain}
                  >
                    {!runningAgain && <RotateCcw aria-hidden="true" />}
                  </LoadingButton>
                )}
              {chat}
              {post}
            </div>
            {switcher}
          </div>
        ) : (
          <PrPassStrip
            segments={segments}
            undecided={tally.undecided}
            lead={switcher}
            onJump={onJump}
            tail={
              <>
                {chat}
                {stage.kind !== "running" && again("ghost")}
                {post}
              </>
            }
          />
        ))}
      {note && (
        <Alert>
          <AlertTitle>{stage.title}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {note}
              {stage.kind === "posted" && reviewUrl && (
                <>
                  {" "}
                  <ExternalTextLink href={reviewUrl}>
                    View on GitHub
                  </ExternalTextLink>
                </>
              )}
            </span>
            {stage.kind === "head-moved" && !locked && (
              <span className="flex flex-wrap gap-2">
                <LoadingButton
                  variant="primary"
                  loading={runningAgain}
                  onClick={onReReview}
                >
                  Re-review
                </LoadingButton>
                <LoadingButton
                  variant="secondary"
                  loading={runningAgain}
                  onClick={onFullReview}
                >
                  Run full review
                </LoadingButton>
              </span>
            )}
            {(total === 0 || raiseCap) && (
              <span className="flex flex-wrap items-center gap-2">
                {raiseCap}
                {total === 0 && chat}
                {total === 0 &&
                  stage.kind !== "running" &&
                  again(
                    stage.kind === "posted" || raiseCap
                      ? "secondary"
                      : "primary",
                  )}
              </span>
            )}
          </AlertDescription>
        </Alert>
      )}
      {overCap && (
        <Alert role="status">
          <TriangleAlert aria-hidden="true" className="text-(--status-stale)" />
          <AlertDescription className="text-foreground">
            {overCap}
          </AlertDescription>
        </Alert>
      )}
      {context}
      {runError && <ErrorAlert>{runError}</ErrorAlert>}
      {findingsError && (
        <ErrorAlert>
          The findings file is not valid: {findingsError}. The list shows the
          last valid findings.
        </ErrorAlert>
      )}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {stage.kind === "no-findings" ? (
        <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
          <CircleCheck
            aria-hidden="true"
            className="size-6 text-(--status-ok)"
          />
          <h3 className="m-0 text-base font-medium">{stage.title}</h3>
          <p className="m-0 font-mono text-xs text-muted-foreground">
            {costLine}
          </p>
          <p className="m-0 text-sm text-muted-foreground">Nothing to post.</p>
          <span className="flex flex-wrap justify-center gap-2">
            {chat}
            {again("secondary")}
            {post}
          </span>
        </div>
      ) : (
        children
      )}
    </div>
  );
}
