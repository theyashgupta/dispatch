import type { ComponentProps, ReactNode } from "react";
import {
  BookOpen,
  Check,
  Clock,
  FileText,
  FolderGit2,
  ListChecks,
  MessageSquare,
  Plus,
  X,
} from "lucide-react";
import type {
  Playbook,
  PrCheckState,
  PrDetail,
} from "../../../../shared/types.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { LoadingButton } from "@/components/LoadingButton";
import { Markdown } from "@/components/markdown/Markdown";
import { WorkspaceAdd } from "@/components/WorkspaceAdd";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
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
  type CloneChoice,
  REVIEW_EFFORTS,
  REVIEW_GUIDE_URL,
  REVIEW_MODELS,
  shortSha,
} from "@/modules/pull-requests/domain/pr-review";
import { ChatDiffStat } from "@/components/chat/ChatDiff";
import { PrEmpty } from "./PrEmpty";

interface CloneSectionProps {
  choice: CloneChoice;
  repository: string;
  selecting: boolean;
  selectError: string | null;
  browser: ComponentProps<typeof WorkspaceAdd>["browser"];
  reposOpen: boolean;
  repoPicker: ReactNode;
  onSelect: (path: string) => void;
  onConnect: (path: string) => Promise<string | null>;
  onRetry: () => void;
  onReposOpenChange: (open: boolean) => void;
}

interface PrReviewStartProps {
  clone: CloneSectionProps;
  blocked: boolean;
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

function CloneSection({
  choice,
  repository,
  selecting,
  selectError,
  browser,
  reposOpen,
  repoPicker,
  onSelect,
  onConnect,
  onRetry,
  onReposOpenChange,
}: CloneSectionProps) {
  if (choice.kind === "loading") return <Skeleton className="h-8 w-full" />;
  if (choice.kind === "failed") {
    return (
      <>
        <ErrorAlert>Couldn't read the local clones of {repository}.</ErrorAlert>
        <Button className="self-start" onClick={onRetry}>
          Try again
        </Button>
      </>
    );
  }
  if (choice.kind === "none") {
    return (
      <>
        <Empty className="gap-3 p-2 md:p-2">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderGit2 aria-hidden="true" />
            </EmptyMedia>
            <EmptyTitle className="text-base font-semibold">
              No local clone
            </EmptyTitle>
            <EmptyDescription>
              No folder on this Mac has <code>{repository}</code> cloned.
              Connect the folder that holds it to start the review.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
        <WorkspaceAdd
          onAdd={onConnect}
          browser={browser}
          submitLabel="Connect folder"
          hint={`Dispatch checks that the origin is ${repository} and adds the folder to the workspace folders.`}
        />
      </>
    );
  }
  const selected = choice.selected;
  return (
    <>
      {choice.kind === "one" && selected ? (
        <span className="flex min-w-0 items-center gap-2">
          <FolderGit2
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
          <span
            className="min-w-0 font-mono text-xs break-all"
            title={selected.path}
          >
            {selected.path}
          </span>
        </span>
      ) : (
        <>
          <p className="m-0 text-sm text-muted-foreground">
            {choice.clones.length} folders hold {repository}. Choose the one to
            review in; Dispatch keeps the choice.
          </p>
          <Select
            value={selected?.path ?? ""}
            disabled={selecting}
            onValueChange={onSelect}
          >
            <SelectTrigger
              id="pr-review-clone"
              aria-label="Local clone"
              className="w-full min-w-0 font-mono text-xs"
            >
              <FolderGit2 aria-hidden="true" />
              <SelectValue placeholder="Choose a local clone" />
            </SelectTrigger>
            <SelectContent>
              {choice.clones.map((c) => (
                <SelectItem
                  key={c.path}
                  value={c.path}
                  className="font-mono text-xs"
                >
                  {c.path}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {selectError && <ErrorAlert>{selectError}</ErrorAlert>}
        </>
      )}
      {repoPicker !== null &&
        (reposOpen ? (
          <div className="flex flex-col gap-3 border-t border-border pt-3">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-sm font-medium">
                Other repositories
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Remove the other repositories"
                onClick={() => onReposOpenChange(false)}
              >
                <X aria-hidden="true" />
              </Button>
            </div>
            {repoPicker}
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            aria-expanded={false}
            onClick={() => onReposOpenChange(true)}
          >
            <Plus aria-hidden="true" />
            Add repositories
          </Button>
        ))}
    </>
  );
}

export function PrReviewStart({
  clone,
  blocked,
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
                              className="truncate"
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
            <BriefCard
              title="Local clone"
              icon={
                <FolderGit2
                  aria-hidden="true"
                  className="size-4 text-muted-foreground"
                />
              }
            >
              <CloneSection {...clone} />
            </BriefCard>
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
            ) : (
              <BriefCard title="Start the review">
                <div className="flex flex-wrap gap-2">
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
                    className="w-20 font-mono"
                    onChange={(event) => onCapTextChange(event.target.value)}
                  />
                </div>
                <LoadingButton
                  variant="primary"
                  className="h-10 w-full"
                  loading={starting}
                  disabled={!capValid || playbook === "" || locked || blocked}
                  onClick={onStart}
                >
                  Start review
                  <Kbd className="hidden border border-current/40 bg-transparent text-inherit md:inline-flex">
                    r
                  </Kbd>
                </LoadingButton>
                <p className="m-0 text-xs text-muted-foreground">{helper}</p>
                {error && <ErrorAlert>{error}</ErrorAlert>}
              </BriefCard>
            )}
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
