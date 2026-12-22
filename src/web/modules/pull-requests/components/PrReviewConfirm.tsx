import { BadgeCheck, MessageSquare } from "lucide-react";
import {
  REVIEW_TEXT_MAX,
  type PostPreview,
  type ReviewFinding,
} from "../../../../shared/pr-review.js";
import type { ReviewEvent } from "../../../../shared/pr-review-payload.js";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ErrorAlert } from "@/components/ErrorAlert";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { shortSha } from "@/modules/pull-requests/domain/pr-review";
import { postDialogCopy } from "@/modules/pull-requests/domain/pr-review-pass";
import { reReviewCopy } from "@/modules/pull-requests/domain/pr-re-review";
import type { ReReviewPostRequest } from "../../../../shared/pr-re-review.js";
import { PrSeverity } from "./PrSeverity";

interface PrReviewConfirmProps {
  reReview?: ReReviewPostRequest;
  mine?: boolean;
  locations?: ReadonlyMap<string, string>;
  where: string;
  title: string;
  preview: PostPreview;
  findings: readonly ReviewFinding[];
  summary: string;
  event: ReviewEvent;
  approveBlocked: string | null;
  posting: boolean;
  error: string | null;
  onEventChange: (event: ReviewEvent) => void;
  onSummaryChange: (text: string) => void;
  onConfirm: () => void;
  onClose: () => void;
}

export function PrReviewConfirm({
  where,
  reReview,
  mine,
  locations,
  title,
  preview,
  findings,
  summary,
  event,
  approveBlocked,
  posting,
  error,
  onEventChange,
  onSummaryChange,
  onConfirm,
  onClose,
}: PrReviewConfirmProps) {
  const items = [...preview.inline, ...preview.body];
  const approve = event === "APPROVE";
  const count =
    items.length +
    (reReview?.replies.length ?? 0) +
    (reReview?.summary ? 1 : 0);
  const copy = reReview
    ? reReviewCopy(where, count, approve, items.length)
    : postDialogCopy({
        where,
        inline: preview.inline.length,
        body: preview.body.length,
        approve,
      });
  const ready =
    preview.headMatches &&
    preview.prOpen &&
    (approve ? approveBlocked === null : count > 0);
  return (
    <ConfirmDialog
      label={copy.title}
      scrollBody
      title={copy.title}
      description={title}
      descriptionClassName="wrap-anywhere"
      error={error}
      cancelLabel="Cancel"
      confirmLabel={copy.confirm}
      confirmDisabled={!ready}
      pending={posting}
      onClose={onClose}
      onConfirm={onConfirm}
    >
      <div className="flex min-h-0 min-w-0 flex-col gap-3 text-sm">
        <div className="flex flex-col gap-1">
          <ToggleGroup
            type="single"
            variant="segmented"
            aria-label="Review type"
            value={event}
            className="w-full *:flex-1"
            onValueChange={(value) => {
              if (value === "COMMENT" || value === "APPROVE")
                onEventChange(value);
            }}
          >
            <ToggleGroupItem value="COMMENT" disabled={count === 0}>
              <MessageSquare aria-hidden="true" />
              Comment
            </ToggleGroupItem>
            {!mine && (
              <ToggleGroupItem
                value="APPROVE"
                disabled={approveBlocked !== null}
              >
                <BadgeCheck aria-hidden="true" />
                Approve
              </ToggleGroupItem>
            )}
          </ToggleGroup>
          {approveBlocked && (
            <span className="text-xs text-muted-foreground">
              {approveBlocked}
            </span>
          )}
        </div>
        {!preview.headMatches && (
          <ErrorAlert>
            Head moved to{" "}
            <span className="font-mono">{shortSha(preview.headSha)}</span> on
            GitHub. Run the review again.
          </ErrorAlert>
        )}
        {!preview.prOpen && (
          <ErrorAlert>
            The pull request is not open, so nothing can be posted.
          </ErrorAlert>
        )}
        {reReview ? (
          <div className="flex flex-col gap-3 wrap-anywhere whitespace-pre-wrap">
            {reReview.replies.map((r) => (
              <div key={r.threadId}>
                <strong>
                  Reply · {locations?.get(r.threadId) ?? r.threadId}
                </strong>
                <div>{r.body}</div>
              </div>
            ))}
            {reReview.summary && (
              <div>
                <strong>Summary</strong>
                <div>{reReview.summary}</div>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Label
              htmlFor="pr-review-summary"
              className="text-xs text-muted-foreground"
            >
              Review summary, optional
            </Label>
            <Textarea
              id="pr-review-summary"
              rows={2}
              maxLength={REVIEW_TEXT_MAX}
              value={summary}
              onChange={(e) => onSummaryChange(e.target.value)}
            />
          </div>
        )}
        {items.length > 0 && (
          <div className="flex min-h-0 flex-col gap-1">
            <span className="text-xs text-muted-foreground">{copy.counts}</span>
            <ul
              aria-label="Comments to post"
              tabIndex={0}
              className="m-0 flex max-h-40 min-h-16 list-none flex-col overflow-y-auto rounded-md border border-border p-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              {items.map((item) => {
                const severity = findings.find(
                  (f) => f.id === item.findingId,
                )?.severity;
                return (
                  <li
                    key={item.findingId}
                    className="flex min-w-0 flex-col gap-0.5 border-b border-border px-3 py-2 last:border-b-0"
                  >
                    <span className="flex min-w-0 items-center gap-2 font-mono text-xs text-muted-foreground">
                      {severity && <PrSeverity severity={severity} iconOnly />}
                      <span className="flex min-w-0">
                        <span dir="rtl" className="min-w-0 truncate text-left">
                          <bdi dir="ltr">{item.file}</bdi>
                        </span>
                        <span className="shrink-0">:{item.line}</span>
                      </span>
                    </span>
                    <span className="truncate">
                      {item.comment.split("\n", 1)[0]}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}
