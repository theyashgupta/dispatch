import type { ReactNode } from "react";
import {
  BookOpen,
  Check,
  Clock,
  FileText,
  ListChecks,
  MessageSquare,
  X,
} from "lucide-react";
import type {
  Playbook,
  PrCheckState,
  PrDetail,
} from "../../../../shared/types.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { Button } from "@/components/ui/button";
import { LoadingButton } from "@/components/LoadingButton";
import { Markdown } from "@/components/markdown/Markdown";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Kbd } from "@/components/ui/kbd";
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
  CAP_RANGE_TEXT,
  REVIEW_EFFORTS,
  REVIEW_GUIDE_URL,
  REVIEW_MODELS,
  shortSha,
} from "@/modules/pull-requests/domain/pr-review";
import { ChatDiffStat } from "@/components/chat/ChatDiff";
import { PrEmpty } from "./PrEmpty";

interface PrReviewStartProps {
  title: string;
  headerLine: string;
  detail: PrDetail | null;
  loading: boolean;
  mine: boolean;
  playbooks: Playbook[] | null;
  playbooksError: boolean;
  playbook: string;
  model: string;
  effort: string;
  capText: string;
  capValid: boolean;
  locked: boolean;
  helper: string;
  starting: boolean;
  error: string | null;
  onPlaybookChange: (name: string) => void;
  onModelChange: (model: string) => void;
  onEffortChange: (effort: string) => void;
  onCapTextChange: (text: string) => void;
  onStart: () => void;
  showReReview: boolean;
  onReReview: () => void;
  onCancel?: () => void;
}

const TONE_TEXT: Record<PrTone, string> = {
  success: "text-(--status-ok)",
  danger: "text-destructive-text",
  warning: "text-(--status-stale)",
  accent: "text-(--accent-text)",
  neutral: "text-muted-foreground",
};

const CHECK_ICON: Record<PrCheckState, ReactNode> = {
  pass: <Check aria-hidden="true" className="size-3.5 text-(--status-ok)" />,
  fail: <X aria-hidden="true" className="size-3.5 text-destructive-text" />,
  pending: (
    <Clock aria-hidden="true" className="size-3.5 text-(--status-stale)" />
  ),
};

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function BriefCard({
  title,
  icon,
  meta,
  children,
}: {
  title?: string;
  icon?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card className="gap-0 py-0 shadow-none">
      {title ? (
        <div className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-medium">
          {icon}
          <h3 className="m-0 text-sm font-medium">{title}</h3>
          <span className="flex-1" />
          {meta}
        </div>
      ) : null}
      <div className="flex flex-col gap-3 px-4 py-3">{children}</div>
    </Card>
  );
}

const LATER_STEPS = [
  {
    title: "You decide each finding",
    body: "Keep, edit or dismiss, with the code beside it. Ask Claude when unsure.",
  },
  {
    title: "Post one review",
    body: "Comment or Approve, never Request changes. Nothing goes to GitHub before you confirm.",
  },
];

export function PrReviewStart({
  title,
  headerLine,
  detail,
  loading,
  mine,
  playbooks,
  playbooksError,
  playbook,
  model,
  effort,
  capText,
  capValid,
  locked,
  helper,
  starting,
  error,
  onPlaybookChange,
  onModelChange,
  onEffortChange,
  onCapTextChange,
  onStart,
  showReReview,
  onReReview,
  onCancel,
}: PrReviewStartProps) {
  const checks = detail ? checksSummary(detail.checks) : null;
  const head = detail ? ` of ${shortSha(detail.headSha)}` : "";
  const steps = [
    {
      title: "Claude reviews",
      body: `In its own worktree${head}, as a Claude Code chat you can open beside the findings.`,
    },
    ...LATER_STEPS,
  ];
  return (
    <div className="@container p-2">
      <div className="flex flex-col gap-6 @3xl:flex-row @3xl:items-start">
        <div className="contents @3xl:flex @3xl:min-w-0 @3xl:flex-1 @3xl:flex-col @3xl:gap-4">
          <header className="order-1 flex min-w-0 flex-col gap-1.5">
            <h2 className="m-0 text-xl leading-7 font-medium wrap-anywhere">
              {title}
            </h2>
            <span className="font-mono text-xs wrap-anywhere text-muted-foreground">
              {headerLine}
            </span>
          </header>

          <div className="order-3 flex min-w-0 flex-col gap-4">
            {detail === null ? (
              loading ? (
                <>
                  <Skeleton className="h-16 w-full" />
                  <Skeleton className="h-40 w-full" />
                </>
              ) : null
            ) : (
              <>
                {detail.body.trim() ? (
                  <Markdown source={detail.body} />
                ) : (
                  <p className="m-0 text-base text-muted-foreground">
                    No description
                  </p>
                )}
                <BriefCard
                  title={plural(
                    detail.changedFiles,
                    "changed file",
                    "changed files",
                  )}
                  icon={
                    <FileText
                      aria-hidden="true"
                      className="size-4 text-muted-foreground"
                    />
                  }
                  meta={
                    <ChatDiffStat
                      added={detail.additions}
                      removed={detail.deletions}
                    />
                  }
                >
                  <ul className="m-0 flex list-none flex-col p-0">
                    {detail.files.map((file) => (
                      <li
                        key={file.filename}
                        className="flex h-8 min-w-0 items-center gap-2"
                      >
                        <FileText
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 flex-1 truncate font-mono text-xs">
                          {file.filename}
                        </span>
                        <ChatDiffStat
                          added={file.additions}
                          removed={file.deletions}
                        />
                      </li>
                    ))}
                  </ul>
                  {detail.filesTruncated ? (
                    <p className="m-0 text-xs text-muted-foreground">
                      GitHub sent the first {detail.files.length} files.
                    </p>
                  ) : null}
                </BriefCard>
                <BriefCard
                  title="Checks and comments"
                  icon={
                    <ListChecks
                      aria-hidden="true"
                      className={cn(
                        "size-4",
                        checks ? TONE_TEXT[checks.tone] : undefined,
                      )}
                    />
                  }
                  meta={
                    checks && detail.checks.length > 0 ? (
                      <span
                        className={cn(
                          "font-mono text-xs font-normal",
                          TONE_TEXT[checks.tone],
                        )}
                      >
                        {checks.text}
                      </span>
                    ) : undefined
                  }
                >
                  <ul className="m-0 flex list-none flex-col gap-2 p-0 text-sm">
                    {detail.checks.length === 0 ? (
                      <li className="text-muted-foreground">No checks</li>
                    ) : (
                      detail.checks.map((check) => (
                        <li
                          key={check.name}
                          className="flex min-w-0 items-center gap-2"
                        >
                          {CHECK_ICON[check.state]}
                          {check.url ? (
                            <ExternalTextLink
                              href={check.url}
                              className="block truncate py-0.5"
                            >
                              {check.name}
                            </ExternalTextLink>
                          ) : (
                            <span className="truncate">{check.name}</span>
                          )}
                        </li>
                      ))
                    )}
                    <li className="flex items-center gap-2">
                      <MessageSquare
                        aria-hidden="true"
                        className="size-3.5 text-(--accent-text)"
                      />
                      {detail.reviewCommentCount === 0
                        ? "No review comments on GitHub yet"
                        : `${plural(detail.reviewCommentCount, "review comment", "review comments")} already on the pull request`}
                    </li>
                  </ul>
                  {detail.checksTruncated ? (
                    <p className="m-0 text-xs text-muted-foreground">
                      GitHub sent the first {detail.checks.length} checks.
                    </p>
                  ) : null}
                </BriefCard>
              </>
            )}
          </div>
        </div>
        <div className="contents @3xl:flex @3xl:w-88 @3xl:shrink-0 @3xl:flex-col @3xl:gap-4 @6xl:w-96">
          <div className="order-2 flex min-w-0 flex-col gap-4">
            {playbooksError ? (
              <ErrorAlert>
                Couldn't read the review playbooks. Reload the page to try
                again.
              </ErrorAlert>
            ) : playbooks === null ? (
              <Skeleton className="h-44 w-full" />
            ) : playbooks.length === 0 ? (
              <BriefCard>
                <PrEmpty
                  icon={<BookOpen aria-hidden="true" />}
                  title="No review playbook yet"
                  description={
                    <>
                      A review playbook has <code>review: colleague</code>,{" "}
                      <code>own</code> or <code>both</code> in its front matter.
                      None matches{" "}
                      {mine
                        ? "your own pull request"
                        : "a colleague's pull request"}
                      .{" "}
                      <ExternalTextLink href={REVIEW_GUIDE_URL}>
                        Read the review playbook guide
                      </ExternalTextLink>
                    </>
                  }
                />
              </BriefCard>
            ) : null}
            <BriefCard title="Start the review">
              <div className="flex flex-wrap gap-2">
                {playbooks?.length ? (
                  <Select value={playbook} onValueChange={onPlaybookChange}>
                    <SelectTrigger
                      id="pr-review-playbook"
                      aria-label="Playbook"
                      className="max-w-full min-w-0"
                    >
                      <BookOpen aria-hidden="true" />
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
                ) : null}
                <Select value={model} onValueChange={onModelChange}>
                  <SelectTrigger id="pr-review-model" aria-label="Model">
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
                <Select value={effort} onValueChange={onEffortChange}>
                  <SelectTrigger id="pr-review-effort" aria-label="Effort">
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
                <Input
                  id="pr-review-cap"
                  aria-label="Spend cap"
                  value={capText}
                  aria-invalid={!capValid || undefined}
                  aria-describedby={
                    capValid
                      ? "pr-review-cap-hint"
                      : "pr-review-cap-hint pr-review-cap-reason"
                  }
                  className="w-20 font-mono"
                  onChange={(event) => onCapTextChange(event.target.value)}
                />
              </div>
              <p
                id="pr-review-cap-hint"
                className="m-0 text-xs text-muted-foreground"
              >
                Dispatch checks the cap at the end of each model message.
              </p>
              {!capValid && (
                <p
                  id="pr-review-cap-reason"
                  className="m-0 text-xs text-destructive-text"
                >
                  {CAP_RANGE_TEXT}
                </p>
              )}
              {!locked && (
                <div className="flex flex-wrap gap-2">
                  <LoadingButton
                    variant="primary"
                    className="h-10 flex-1"
                    loading={starting}
                    disabled={!capValid || playbook === ""}
                    onClick={onStart}
                  >
                    Start review
                    <Kbd className="hidden border border-current/40 bg-transparent text-inherit md:inline-flex">
                      r
                    </Kbd>
                  </LoadingButton>
                  {showReReview && (
                    <LoadingButton
                      className="h-10 flex-1"
                      variant="secondary"
                      loading={starting}
                      disabled={!capValid}
                      onClick={onReReview}
                    >
                      Re-review comments
                    </LoadingButton>
                  )}
                </div>
              )}
              {onCancel && (
                <Button variant="ghost" disabled={starting} onClick={onCancel}>
                  Back to re-review
                </Button>
              )}
              <p className="m-0 text-xs text-muted-foreground">{helper}</p>
              {error && <ErrorAlert>{error}</ErrorAlert>}
            </BriefCard>
          </div>

          <div className="order-4 min-w-0">
            <BriefCard>
              <ol className="m-0 flex list-none flex-col p-0">
                {steps.map((step, index) => (
                  <li key={step.title} className="flex gap-3 py-2">
                    <span className="inline-flex size-6 flex-none items-center justify-center rounded-full border border-(--border-strong) text-xs text-muted-foreground">
                      {index + 1}
                    </span>
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium">{step.title}</span>
                      <span className="text-sm text-muted-foreground">
                        {step.body}
                      </span>
                    </div>
                  </li>
                ))}
              </ol>
            </BriefCard>
          </div>
        </div>
      </div>
    </div>
  );
}
