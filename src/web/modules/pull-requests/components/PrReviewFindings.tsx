import { type KeyboardEvent, type ReactNode, useState } from "react";
import type { ReviewFinding, ReviewRun } from "../../../../shared/pr-review.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import { LoadingButton } from "@/components/LoadingButton";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  type ReviewStage,
  SEVERITY_LABEL,
} from "@/modules/pull-requests/domain/pr-review";
import {
  groupBySeverity,
  bulkSkipIds,
  findingKeyAction,
  groupSelection,
  nextFindingId,
  startsCollapsed,
} from "@/modules/pull-requests/domain/pr-review-findings";
import { PrFindingCard } from "./PrFindingCard";
import { PrReviewStage } from "./PrReviewStage";
import { PrSeverity } from "./PrSeverity";

const CARD_ID_PREFIX = "pr-finding-";

interface PrReviewFindingsProps {
  run: ReviewRun;
  costLine: string;
  stage: ReviewStage;
  terminal: ReactNode;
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
  onSelectMany: (ids: string[], on: boolean) => void;
  onTextChange: (id: string, text: string) => void;
  onAsk: (id: string) => void;
  onRecheck: (id: string) => void;
  onDismiss: (id: string, dismissed: boolean) => void;
  onRunAgain: () => void;
  onReview: () => void;
}

export function PrReviewFindings({
  run,
  costLine,
  stage,
  terminal,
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
  onSelectMany,
  onTextChange,
  onAsk,
  onRecheck,
  onDismiss,
  onRunAgain,
  onReview,
}: PrReviewFindingsProps) {
  const [openOverrides, setOpenOverrides] = useState<Record<string, boolean>>(
    {},
  );
  const total = run.findings.length;
  const count = selected.size;
  const groups = groupBySeverity(findings);
  const skipped = bulkSkipIds(run.findings, dismissed, posted);
  const ids = groups.flatMap((group) => group.findings.map((f) => f.id));
  const isOpen = (finding: ReviewFinding) =>
    openOverrides[finding.id] ?? !startsCollapsed(finding, total);
  const toggleOpen = (finding: ReviewFinding) =>
    setOpenOverrides((current) => ({
      ...current,
      [finding.id]: !isOpen(finding),
    }));

  function focusFinding(id: string | null) {
    if (id === null) return;
    const el = document.getElementById(`${CARD_ID_PREFIX}${id}`);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: "nearest" });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const card = target.closest<HTMLElement>(`[id^="${CARD_ID_PREFIX}"]`);
    const current = card ? card.id.slice(CARD_ID_PREFIX.length) : null;
    const finding = findings.find((f) => f.id === current);
    const action = findingKeyAction({
      key: event.key,
      modified: event.metaKey || event.ctrlKey || event.altKey,
      editable:
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLInputElement ||
        target.isContentEditable,
      onCard: target === card,
    });
    if (action === null) return;
    if (action === "next" || action === "previous") {
      focusFinding(nextFindingId(ids, current, action === "next" ? 1 : -1));
    } else if (!finding) {
      return;
    } else if (action === "open") {
      toggleOpen(finding);
    } else if (dismissed.has(finding.id)) {
      return;
    } else {
      onSelect(finding.id, !selected.has(finding.id));
    }
    event.preventDefault();
  }

  const review = (variant: "primary" | "secondary") => (
    <LoadingButton
      variant={variant}
      loading={previewing}
      disabled={count === 0}
      onClick={onReview}
    >
      Review and post {count}
    </LoadingButton>
  );
  const again = (variant: "primary" | "secondary") => (
    <LoadingButton
      variant={variant}
      loading={runningAgain}
      onClick={onRunAgain}
    >
      Run again
    </LoadingButton>
  );
  const actions =
    stage.kind === "head-moved" ? (
      <>
        {review("secondary")}
        {again("primary")}
      </>
    ) : stage.kind === "failed" ? (
      <>
        {run.findings.length > 0 && review("secondary")}
        {again("primary")}
      </>
    ) : stage.kind === "no-findings" ? (
      again("secondary")
    ) : (
      <>
        {again("secondary")}
        {review("primary")}
      </>
    );

  return (
    <>
      <PrReviewStage
        title={stage.title}
        costLine={costLine}
        findings={run.findings}
        countText={total > 0 ? `${count} of ${total} selected` : undefined}
        terminal={terminal}
        actions={actions}
        hint={ids.length > 0}
      >
        {stage.kind === "no-findings" && (
          <p className="m-0 text-sm text-muted-foreground">Nothing to post</p>
        )}
      </PrReviewStage>
      {run.error && <ErrorAlert>{run.error}</ErrorAlert>}
      {run.findingsError && (
        <ErrorAlert>
          The findings file is not valid: {run.findingsError}. The list shows
          the last valid findings.
        </ErrorAlert>
      )}
      {error && <ErrorAlert>{error}</ErrorAlert>}
      {hidden.length > 0 && !showAll && (
        <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {hidden.length} dismissed{" "}
            {hidden.length === 1 ? "finding is" : "findings are"} hidden
          </span>
          <Button variant="link" className="text-xs" onClick={onToggleShowAll}>
            Show all {total}
          </Button>
        </p>
      )}
      {showAll && dismissed.size > 0 && (
        <p className="m-0 text-xs">
          <Button variant="link" className="text-xs" onClick={onToggleShowAll}>
            Hide dismissed
          </Button>
        </p>
      )}
      <div className="flex flex-col gap-6" onKeyDown={onKeyDown}>
        {groups.map((group) => {
          const label = SEVERITY_LABEL[group.severity];
          const { state, eligible } = groupSelection(
            group.findings.map((f) => f.id),
            selected,
            skipped,
          );
          return (
            <section
              key={group.severity}
              aria-label={`${label} findings`}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center gap-3 px-4 text-sm">
                <Checkbox
                  checked={
                    state === "all"
                      ? true
                      : state === "some"
                        ? "indeterminate"
                        : false
                  }
                  disabled={eligible.length === 0}
                  aria-label={`Select every ${label.toLowerCase()} finding`}
                  className="data-[state=indeterminate]:border-primary data-[state=indeterminate]:text-primary"
                  onCheckedChange={() =>
                    onSelectMany(eligible, state !== "all")
                  }
                />
                <PrSeverity severity={group.severity} />
                <span className="text-muted-foreground tabular-nums">
                  {group.findings.length}
                </span>
              </div>
              {group.findings.map((finding) => (
                <PrFindingCard
                  key={finding.id}
                  finding={finding}
                  open={isOpen(finding)}
                  selected={selected.has(finding.id)}
                  posted={posted.has(finding.id)}
                  dismissed={dismissed.has(finding.id)}
                  text={texts[finding.id] ?? finding.comment}
                  onToggleOpen={() => toggleOpen(finding)}
                  onSelect={(on) => onSelect(finding.id, on)}
                  onTextChange={(text) => onTextChange(finding.id, text)}
                  onAsk={() => onAsk(finding.id)}
                  onRecheck={() => onRecheck(finding.id)}
                  onDismiss={(value) => onDismiss(finding.id, value)}
                />
              ))}
            </section>
          );
        })}
      </div>
    </>
  );
}
