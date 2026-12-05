import { BookOpen } from "lucide-react";
import type { Playbook, PrDetail } from "../../../../shared/types.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { LoadingButton } from "@/components/LoadingButton";
import { Markdown } from "@/components/markdown/Markdown";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  checksSummary,
  type PrTone,
} from "@/modules/pull-requests/domain/pr-detail-state";
import {
  REVIEW_EFFORTS,
  REVIEW_GUIDE_URL,
  REVIEW_MODELS,
} from "@/modules/pull-requests/domain/pr-review";
import { PrEmpty } from "./PrEmpty";

interface PrReviewStartProps {
  detail: PrDetail | null;
  mine: boolean;
  playbooks: Playbook[] | null;
  playbooksError: boolean;
  playbook: string;
  model: string;
  effort: string;
  capText: string;
  capValid: boolean;
  helper: string;
  starting: boolean;
  error: string | null;
  onPlaybookChange: (name: string) => void;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: string) => void;
  onCapTextChange: (text: string) => void;
  onStart: () => void;
}

const TONE_TEXT: Record<PrTone, string> = {
  success: "text-(--status-ok)",
  danger: "text-destructive-text",
  warning: "text-(--status-stale)",
  accent: "text-(--accent-text)",
  neutral: "text-muted-foreground",
};

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function PrReviewStart({
  detail,
  mine,
  playbooks,
  playbooksError,
  playbook,
  model,
  effort,
  capText,
  capValid,
  helper,
  starting,
  error,
  onPlaybookChange,
  onModelChange,
  onEffortChange,
  onCapTextChange,
  onStart,
}: PrReviewStartProps) {
  const checks = detail ? checksSummary(detail.checks) : null;
  return (
    <div className="flex max-w-190 flex-col gap-6">
      {playbooksError ? (
        <ErrorAlert>
          Couldn't read the review playbooks. Reload the page to try again.
        </ErrorAlert>
      ) : playbooks === null ? (
        <Skeleton className="h-28 w-full" />
      ) : playbooks.length === 0 ? (
        <PrEmpty
          icon={<BookOpen aria-hidden="true" />}
          title="No review playbook yet"
          description={
            <>
              A review playbook has <code>review: colleague</code>,{" "}
              <code>own</code> or <code>both</code> in its front matter. None
              matches{" "}
              {mine ? "your own pull request" : "a colleague's pull request"}.{" "}
              <ExternalTextLink href={REVIEW_GUIDE_URL}>
                Read the review playbook guide
              </ExternalTextLink>
            </>
          }
        />
      ) : (
        <Card className="gap-4 p-4 shadow-none">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex min-w-60 flex-1 flex-col gap-1">
              <Label
                htmlFor="pr-review-playbook"
                className="text-xs text-muted-foreground"
              >
                Playbook
              </Label>
              <Select value={playbook} onValueChange={onPlaybookChange}>
                <SelectTrigger id="pr-review-playbook" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {playbooks.map((p) => (
                    <SelectItem key={p.name} value={p.name}>
                      {p.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label
                htmlFor="pr-review-model"
                className="text-xs text-muted-foreground"
              >
                Model
              </Label>
              <Select value={model} onValueChange={onModelChange}>
                <SelectTrigger id="pr-review-model">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REVIEW_MODELS.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label
                htmlFor="pr-review-effort"
                className="text-xs text-muted-foreground"
              >
                Effort
              </Label>
              <Select value={effort} onValueChange={onEffortChange}>
                <SelectTrigger id="pr-review-effort">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {REVIEW_EFFORTS.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex w-24 flex-col gap-1">
              <Label
                htmlFor="pr-review-cap"
                className="text-xs text-muted-foreground"
              >
                Spend cap
              </Label>
              <Input
                id="pr-review-cap"
                value={capText}
                aria-invalid={!capValid || undefined}
                className="font-mono"
                onChange={(event) => onCapTextChange(event.target.value)}
              />
            </div>
            <LoadingButton
              variant="primary"
              loading={starting}
              disabled={!capValid || playbook === ""}
              onClick={onStart}
            >
              Start review
            </LoadingButton>
          </div>
          <p className="m-0 text-xs text-muted-foreground">{helper}</p>
          {error && <ErrorAlert>{error}</ErrorAlert>}
        </Card>
      )}
      {detail && (
        <>
          <section className="flex flex-col gap-2">
            <h3 className="m-0 text-xs font-normal text-muted-foreground">
              Description
            </h3>
            {detail.body.trim() ? (
              <Markdown source={detail.body} />
            ) : (
              <div className="text-base text-muted-foreground">
                No description
              </div>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="m-0 text-xs font-normal text-muted-foreground">
              The playbook also gets
            </h3>
            <Card className="gap-2 px-4 py-3 text-sm shadow-none">
              <div className="flex justify-between gap-4">
                <span>
                  {plural(detail.changedFiles, "changed file", "changed files")}
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {detail.additions} added, {detail.deletions} removed
                </span>
              </div>
              <div className="flex justify-between gap-4">
                <span>
                  {plural(
                    detail.reviewCommentCount,
                    "review comment",
                    "review comments",
                  )}{" "}
                  already on the pull request
                </span>
              </div>
              {checks && (
                <div className="flex justify-between gap-4">
                  <span>Checks</span>
                  <span
                    className={cn("font-mono text-xs", TONE_TEXT[checks.tone])}
                  >
                    {checks.text}
                  </span>
                </div>
              )}
            </Card>
          </section>
        </>
      )}
    </div>
  );
}
