import type { ReactNode } from "react";
import {
  Ban,
  BadgeCheck,
  CircleCheck,
  CircleX,
  Eye,
  MessageSquare,
  Send,
} from "lucide-react";
import {
  REVIEW_TEXT_MAX,
  type PostPreview,
  type PostPreviewItem,
  type ReviewFinding,
} from "../../../../shared/pr-review.js";
import type { ReviewEvent } from "../../../../shared/pr-review-payload.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { FileTypeIcon } from "@/components/icons/FileTypeIcon";
import { Markdown } from "@/components/markdown/Markdown";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { shortSha } from "@/modules/pull-requests/domain/pr-review";
import { reviewBodyText } from "../../../../shared/pr-review-payload.js";
import { PrSeverity } from "./PrSeverity";

interface PrReviewConfirmProps {
  number: number;
  runHeadSha: string;
  preview: PostPreview;
  findings: readonly ReviewFinding[];
  edited: ReadonlySet<string>;
  summary: string;
  event: ReviewEvent;
  approveBlocked: string | null;
  posting: boolean;
  error: string | null;
  onEventChange: (event: ReviewEvent) => void;
  onSummaryChange: (text: string) => void;
  onConfirm: () => void;
  onBack: () => void;
}

function ItemList({
  title,
  note,
  items,
  findings,
  edited,
}: {
  title: string;
  note: string;
  items: PostPreviewItem[];
  findings: readonly ReviewFinding[];
  edited: ReadonlySet<string>;
}) {
  return (
    <Card className="gap-0 py-0 shadow-none">
      <h4 className="m-0 flex gap-2 border-b border-border px-4 py-3 text-sm font-medium">
        {title}
        <span className="font-normal text-muted-foreground">{note}</span>
      </h4>
      {items.map((item) => {
        const severity = findings.find(
          (f) => f.id === item.findingId,
        )?.severity;
        return (
          <div
            key={item.findingId}
            className="flex flex-col gap-1.5 border-b border-border px-4 py-3 text-sm last:border-b-0"
          >
            <span className="flex min-w-0 items-center gap-2">
              {severity && <PrSeverity severity={severity} iconOnly />}
              <span className="flex min-w-0 font-mono text-xs text-muted-foreground">
                <span dir="rtl" className="min-w-0 truncate text-left">
                  <bdi dir="ltr">{item.file}</bdi>
                </span>
                <span className="shrink-0">:{item.line}</span>
              </span>
              {edited.has(item.findingId) && (
                <Badge tone="accent">Edited</Badge>
              )}
            </span>
            <Markdown source={item.comment} />
          </div>
        );
      })}
    </Card>
  );
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span
      className={`flex items-center gap-2 ${ok ? "" : "text-destructive-text"}`}
    >
      {ok ? (
        <CircleCheck
          aria-hidden="true"
          className="size-3.5 text-(--status-ok)"
        />
      ) : (
        <CircleX aria-hidden="true" className="size-3.5" />
      )}
      {children}
    </span>
  );
}

export function PrReviewConfirm({
  number,
  runHeadSha,
  preview,
  findings,
  edited,
  summary,
  event,
  approveBlocked,
  posting,
  error,
  onEventChange,
  onSummaryChange,
  onConfirm,
  onBack,
}: PrReviewConfirmProps) {
  const count = preview.inline.length + preview.body.length;
  const approve = event === "APPROVE";
  const ready =
    preview.headMatches &&
    preview.prOpen &&
    (approve ? approveBlocked === null : count > 0);
  const confirmLabel = error
    ? "Try again"
    : !approve
      ? `Confirm and post ${count}`
      : count > 0
        ? `Approve and post ${count}`
        : "Approve";
  const body = reviewBodyText(summary, preview.body);
  return (
    <div className="flex flex-col gap-6 @3xl:flex-row @3xl:items-start">
      <div className="flex min-w-0 flex-col gap-3 @3xl:flex-1">
        <h3 className="m-0 text-xl font-medium">Your review of #{number}</h3>
        {preview.inline.length > 0 && (
          <ItemList
            title="On lines"
            note={String(preview.inline.length)}
            items={preview.inline}
            findings={findings}
            edited={edited}
          />
        )}
        {preview.body.length > 0 && (
          <ItemList
            title="In the review body"
            note={`${preview.body.length}, line not in the diff`}
            items={preview.body}
            findings={findings}
            edited={edited}
          />
        )}
        <section
          aria-label="How the review shows on GitHub"
          className="flex flex-col gap-3 pt-3"
        >
          <h4 className="m-0 flex items-center gap-2 text-sm font-medium">
            <Eye aria-hidden="true" className="size-4 text-muted-foreground" />
            How the review shows on GitHub
            <span className="flex-1" />
            <span className="text-xs font-normal text-muted-foreground">
              Preview
            </span>
          </h4>
          <Card className="gap-0 py-0 shadow-none">
            <div className="border-b border-border px-4 py-2.5 text-sm">
              <span className="font-medium">You</span>{" "}
              <span className="text-muted-foreground">
                {approve ? "approved these changes" : "left a comment review"}
              </span>
            </div>
            <div className="px-4 py-3 text-sm">
              {body ? (
                <Markdown source={body} />
              ) : (
                <span className="text-muted-foreground">
                  No review body. Add a summary to write one.
                </span>
              )}
            </div>
          </Card>
          {preview.inline.map((item) => (
            <Card key={item.findingId} className="gap-0 py-0 shadow-none">
              <div className="flex min-w-0 items-center gap-2 border-b border-border bg-(--surface-inset) px-4 py-2 font-mono text-xs">
                <FileTypeIcon path={item.file} />
                <span className="flex min-w-0">
                  <span dir="rtl" className="min-w-0 truncate text-left">
                    <bdi dir="ltr">{item.file}</bdi>
                  </span>
                  <span className="shrink-0">:{item.line}</span>
                </span>
              </div>
              <div className="flex items-center gap-2 border-b border-border px-4 py-2.5 text-sm">
                <span className="font-medium">You</span>
                <Badge tone="neutral">Pending</Badge>
              </div>
              <div className="px-4 py-3 text-sm">
                <Markdown source={item.comment} />
              </div>
            </Card>
          ))}
        </section>
      </div>
      <Card className="order-first gap-0 py-0 shadow-none @3xl:sticky @3xl:top-4 @3xl:order-none @3xl:w-88 @3xl:shrink-0">
        <h4 className="m-0 flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-medium">
          <Send aria-hidden="true" className="size-4 text-(--accent-text)" />
          Post one review
        </h4>
        <div className="flex flex-col gap-3 px-4 py-3">
          <div className="flex flex-col gap-2 text-sm">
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
              <ToggleGroupItem value="COMMENT">
                <MessageSquare aria-hidden="true" />
                Comment
              </ToggleGroupItem>
              <ToggleGroupItem
                value="APPROVE"
                disabled={approveBlocked !== null}
              >
                <BadgeCheck aria-hidden="true" />
                Approve
              </ToggleGroupItem>
            </ToggleGroup>
            <span className="flex items-center gap-2 text-muted-foreground">
              <Ban aria-hidden="true" className="size-3.5" />
              {approveBlocked
                ? `Approve is off: ${approveBlocked}`
                : "Never request changes"}
            </span>
            <Check ok={preview.headMatches}>
              {preview.headMatches ? (
                <span>
                  Head <span className="font-mono">{shortSha(runHeadSha)}</span>{" "}
                  matches GitHub
                </span>
              ) : (
                <span>
                  Head moved to{" "}
                  <span className="font-mono">{shortSha(preview.headSha)}</span>{" "}
                  on GitHub. Run the review again.
                </span>
              )}
            </Check>
            <Check ok={preview.prOpen}>
              {preview.prOpen
                ? "The pull request is open"
                : "The pull request is not open, so nothing can be posted"}
            </Check>
          </div>
          <div className="flex flex-col gap-1">
            <Label
              htmlFor="pr-review-summary"
              className="text-xs text-muted-foreground"
            >
              Review summary, optional
            </Label>
            <Textarea
              id="pr-review-summary"
              rows={3}
              maxLength={REVIEW_TEXT_MAX}
              value={summary}
              onChange={(event) => onSummaryChange(event.target.value)}
            />
          </div>
          {error && <ErrorAlert>{error}</ErrorAlert>}
          <LoadingButton
            variant="primary"
            loading={posting}
            disabled={!ready}
            onClick={onConfirm}
          >
            {confirmLabel}
          </LoadingButton>
          <LoadingButton
            variant="secondary"
            disabled={posting}
            onClick={onBack}
          >
            Back to the findings
          </LoadingButton>
          <p className="m-0 text-xs text-muted-foreground">
            If the head moves before you confirm, the post stops and asks for a
            new review.
          </p>
        </div>
      </Card>
    </div>
  );
}
