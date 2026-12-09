import {
  REVIEW_TEXT_MAX,
  type PostPreview,
  type PostPreviewItem,
} from "../../../../shared/pr-review.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { LoadingButton } from "@/components/LoadingButton";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { shortSha } from "@/modules/pull-requests/domain/pr-review";

interface PrReviewConfirmProps {
  number: number;
  author: string;
  runHeadSha: string;
  preview: PostPreview;
  summary: string;
  posting: boolean;
  error: string | null;
  onSummaryChange: (text: string) => void;
  onConfirm: () => void;
  onBack: () => void;
}

function PreviewRow({ item }: { item: PostPreviewItem }) {
  return (
    <div className="flex flex-col gap-1 border-t border-border px-4 py-3 text-sm">
      <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
        {item.file}:{item.line}
      </span>
      <span className="whitespace-pre-wrap">{item.comment}</span>
    </div>
  );
}

export function PrReviewConfirm({
  number,
  author,
  runHeadSha,
  preview,
  summary,
  posting,
  error,
  onSummaryChange,
  onConfirm,
  onBack,
}: PrReviewConfirmProps) {
  const inline = preview.inline.length;
  const ready = preview.headMatches && preview.prOpen;
  return (
    <div className="flex max-w-180 flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h3 className="m-0 text-base font-medium">
          Post one review on #{number}
        </h3>
        <span className="text-sm text-muted-foreground">
          Nothing is on GitHub yet. This sends one review with {inline} inline{" "}
          {inline === 1 ? "comment" : "comments"} to {author}.
        </span>
      </div>
      {error && <ErrorAlert>{error}</ErrorAlert>}
      <Card className="gap-0 py-0 shadow-none">
        <div className="flex flex-wrap justify-between gap-4 px-4 py-3 text-sm">
          <span>
            Review type <span className="font-mono text-xs">COMMENT</span>{" "}
            <span className="text-muted-foreground">
              · never approve, never request changes
            </span>
          </span>
          {preview.headMatches ? (
            <span className="font-mono text-xs text-(--status-ok)">
              head {shortSha(runHeadSha)} matches GitHub
            </span>
          ) : (
            <span className="font-mono text-xs text-destructive-text">
              head moved to {shortSha(preview.headSha)} on GitHub
            </span>
          )}
        </div>
        {!preview.prOpen && (
          <div className="border-t border-border px-4 py-3 text-sm text-destructive-text">
            The pull request is not open on GitHub, so nothing can be posted.
          </div>
        )}
        {preview.inline.map((item) => (
          <PreviewRow key={item.findingId} item={item} />
        ))}
      </Card>
      {preview.body.length > 0 && (
        <section className="flex flex-col gap-2">
          <h4 className="m-0 text-xs font-normal text-muted-foreground">
            Not in the diff.{" "}
            {preview.body.length === 1
              ? "This finding is"
              : "These findings are"}{" "}
            on lines that the pull request does not change, so{" "}
            {preview.body.length === 1 ? "it goes" : "they go"} in the review
            body.
          </h4>
          <Card className="gap-0 py-0 shadow-none [&>*:first-child]:border-t-0">
            {preview.body.map((item) => (
              <PreviewRow key={item.findingId} item={item} />
            ))}
          </Card>
        </section>
      )}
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
          onChange={(event) => onSummaryChange(event.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <LoadingButton
          variant="primary"
          loading={posting}
          disabled={!ready}
          onClick={onConfirm}
        >
          {error ? "Try again" : "Confirm and post"}
        </LoadingButton>
        <LoadingButton variant="secondary" disabled={posting} onClick={onBack}>
          Back
        </LoadingButton>
        <span className="text-xs text-muted-foreground">
          If the head moves before you confirm, the post stops and asks for a
          new review.
        </span>
      </div>
    </div>
  );
}
