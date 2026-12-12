import { type ReactNode, useId, useState } from "react";
import {
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Info,
  MessageCircleQuestion,
  Pencil,
  RefreshCw,
} from "lucide-react";
import type { ReviewFinding } from "../../../../shared/pr-review.js";
import { LoadingButton } from "@/components/LoadingButton";
import { Markdown } from "@/components/markdown/Markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { commentProblem } from "@/modules/pull-requests/domain/pr-review";
import type { PassDecision } from "@/modules/pull-requests/domain/pr-review-pass";
import { useToastClearance } from "@/modules/pull-requests/hooks/use-toast-clearance";
import { PrSeverity } from "./PrSeverity";

interface PrFindingStageProps {
  finding: ReviewFinding;
  decision: PassDecision;
  posted: boolean;
  locked: boolean;
  inBody: boolean;
  text: string;
  code: ReactNode;
  editing: boolean;
  draft: string;
  saving: boolean;
  index: number;
  total: number;
  onDraftChange: (text: string) => void;
  onEdit: () => void;
  onSaveEdit: () => void;
  onCancelEdit: () => void;
  onKeep: () => void;
  onDismiss: () => void;
  onAsk: () => void;
  onRecheck: () => void;
  onPrevious: () => void;
  onNext: () => void;
}

const PRESSED =
  "aria-pressed:bg-(--accent-soft) aria-pressed:text-(--accent-text) aria-pressed:hover:text-(--accent-text)";

const CHIP: Record<
  Exclude<PassDecision, "none">,
  { label: string; tone: "success" | "accent" | "neutral" }
> = {
  keep: { label: "Kept", tone: "success" },
  edit: { label: "Edited", tone: "accent" },
  dismiss: { label: "Dismissed", tone: "neutral" },
};

function Hint({ children }: { children: ReactNode }) {
  return (
    <Kbd aria-hidden="true" className="hidden md:inline-flex">
      {children}
    </Kbd>
  );
}

export function PrFindingStage({
  finding,
  decision,
  posted,
  locked,
  inBody,
  text,
  code,
  editing,
  draft,
  saving,
  index,
  total,
  onDraftChange,
  onEdit,
  onSaveEdit,
  onCancelEdit,
  onKeep,
  onDismiss,
  onAsk,
  onRecheck,
  onPrevious,
  onNext,
}: PrFindingStageProps) {
  const kept = decision === "keep" || decision === "edit";
  const chip = decision === "none" ? null : CHIP[decision];
  const problem = editing ? commentProblem(draft) : null;
  const problemId = useId();
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  useToastClearance(bar);
  return (
    <section
      aria-label={`Finding ${index + 1} of ${total}`}
      className="flex min-w-0 flex-col gap-4"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <PrSeverity severity={finding.severity} />
        <span
          title={`${finding.file}:${finding.line}`}
          className="flex min-w-0 flex-1 font-mono text-sm text-muted-foreground"
        >
          <span dir="rtl" className="min-w-0 truncate text-left">
            <bdi dir="ltr">{finding.file}</bdi>
          </span>
          <span className="shrink-0">:{finding.line}</span>
        </span>
        {finding.state === "fixed" && <Badge tone="success">Fixed</Badge>}
        {posted && <Badge tone="neutral">Posted</Badge>}
        {chip && (
          <Badge tone={chip.tone}>
            {kept && <Check aria-hidden="true" />}
            {chip.label}
          </Badge>
        )}
      </div>
      {code}
      <Card className="gap-0 py-0 shadow-none">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-2.5 text-sm">
          <span className="font-medium">
            {inBody ? "In the review body" : `Comment on line ${finding.line}`}
          </span>
          <span className="text-muted-foreground">as GitHub shows it</span>
          <span className="flex-1" />
          <Badge tone="neutral">{posted ? "Posted" : "Pending"}</Badge>
        </div>
        {editing ? (
          <div className="flex flex-col gap-2 px-4 py-3">
            <Textarea
              aria-label="Comment text"
              aria-invalid={problem !== null || undefined}
              aria-describedby={problem === null ? undefined : problemId}
              autoFocus
              rows={4}
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  onCancelEdit();
                } else if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  !locked &&
                  problem === null
                ) {
                  event.preventDefault();
                  onSaveEdit();
                }
              }}
            />
            {problem !== null && (
              <p id={problemId} className="m-0 text-xs text-destructive-text">
                {problem}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <LoadingButton
                variant="primary"
                size="sm"
                loading={saving}
                disabled={problem !== null || locked}
                aria-keyshortcuts="Meta+Enter"
                onClick={onSaveEdit}
              >
                Save and keep
                <Hint>⌘↵</Hint>
              </LoadingButton>
              <Button
                size="sm"
                disabled={saving}
                aria-keyshortcuts="Escape"
                onClick={onCancelEdit}
              >
                Cancel
                <Hint>Esc</Hint>
              </Button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 text-base">
            <Markdown source={text} />
          </div>
        )}
        <p className="m-0 flex gap-2 px-4 pb-3 text-sm text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>Why: {finding.reason}</span>
        </p>
      </Card>
      <div
        ref={setBar}
        className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap items-center gap-2 border-t border-border bg-(--surface-column) px-4 py-3"
      >
        <Button
          aria-pressed={kept}
          className={PRESSED}
          aria-keyshortcuts="k"
          disabled={posted || locked}
          onClick={onKeep}
        >
          <Check aria-hidden="true" />
          Keep
          <Hint>k</Hint>
        </Button>
        <Button
          aria-keyshortcuts="e"
          disabled={posted || editing || locked}
          onClick={onEdit}
        >
          <Pencil aria-hidden="true" />
          Edit
          <Hint>e</Hint>
        </Button>
        <Button
          aria-pressed={decision === "dismiss"}
          className={PRESSED}
          aria-keyshortcuts="d"
          disabled={posted || locked}
          onClick={onDismiss}
        >
          <Ban aria-hidden="true" />
          Dismiss
          <Hint>d</Hint>
        </Button>
        <Button
          variant="ghost"
          aria-keyshortcuts="a"
          disabled={locked}
          onClick={onAsk}
        >
          <MessageCircleQuestion aria-hidden="true" />
          Ask
          <Hint>a</Hint>
        </Button>
        <Button variant="ghost" disabled={locked} onClick={onRecheck}>
          <RefreshCw aria-hidden="true" />
          Recheck
        </Button>
        <span className="flex-1" />
        <span className="flex items-center gap-1">
          <Button
            size="icon-md"
            aria-label="Previous finding"
            aria-keyshortcuts="ArrowLeft"
            disabled={total < 2}
            onClick={onPrevious}
          >
            <ChevronLeft aria-hidden="true" />
          </Button>
          <span className="px-1 text-sm text-muted-foreground tabular-nums">
            {index + 1} of {total}
          </span>
          <Button
            size="icon-md"
            aria-label="Next finding"
            aria-keyshortcuts="ArrowRight"
            disabled={total < 2}
            onClick={onNext}
          >
            <ChevronRight aria-hidden="true" />
          </Button>
          <span className="hidden items-center gap-1 pl-1 md:inline-flex">
            <Hint>←</Hint>
            <Hint>→</Hint>
          </span>
        </span>
      </div>
    </section>
  );
}
