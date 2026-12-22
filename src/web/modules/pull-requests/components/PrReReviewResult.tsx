import type { ReactNode } from "react";
import {
  isBodyItem,
  THREAD_VERDICTS,
  type ThreadVerdictKind,
} from "../../../../shared/pr-re-review.js";
import {
  REPLY_MAX,
  REVIEW_TEXT_MAX,
  type ReviewRun,
} from "../../../../shared/pr-review.js";
import { sessionAgentLabel } from "../../../../shared/server-version.js";
import { DEFAULT_AGENT_LABEL } from "../../../../shared/stream-session.js";
import { ErrorAlert } from "@/components/ErrorAlert";
import { ExternalTextLink } from "@/components/ExternalTextLink";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { ChevronRight } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { shortSha } from "@/modules/pull-requests/domain/pr-review";
import {
  threadGroups,
  emptyReply,
  summaryLine,
  verdictMenuLabel,
  verdictChange,
  newProblemCount,
  verdictLabels,
  type Draft,
} from "@/modules/pull-requests/domain/pr-re-review";

interface PrReReviewResultProps {
  agentLabel?: string;
  run: ReviewRun;
  repository: string;
  costLine: string;
  context: ReactNode;
  chat: ReactNode;
  children: ReactNode;
  drafts: Record<string, Draft>;
  posted: ReadonlySet<string>;
  summary: Draft;
  notice: string | null;
  progress: string | null;
  locked: boolean;
  busy: boolean;
  moved: boolean;
  postLabel: string | null;
  onReply: (id: string, draft: Draft) => void;
  onSummary: (draft: Draft) => void;
  onVerdict: (id: string, kind: ThreadVerdictKind | null) => void;
  onFull: () => void;
  onReReview: () => void;
  onPost: () => void;
}

function DraftField({
  label,
  draft,
  limit,
  disabled,
  onChange,
}: {
  label: string;
  draft: Draft;
  limit: number;
  disabled: boolean;
  onChange: (value: Draft) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label className="min-h-6">
        <Checkbox
          disabled={disabled}
          checked={draft.selected}
          onCheckedChange={(checked) =>
            onChange({ ...draft, selected: checked === true })
          }
        />
        {label}
      </Label>
      {draft.selected && (
        <Textarea
          aria-label={label}
          disabled={disabled}
          className={
            limit === REPLY_MAX
              ? "max-h-52 resize-none overflow-y-auto leading-5"
              : undefined
          }
          rows={limit === REPLY_MAX ? 2 : 5}
          value={draft.text}
          maxLength={limit}
          onBlur={() => {
            if (limit === REPLY_MAX && emptyReply(draft.text))
              onChange({ ...draft, selected: false });
          }}
          onChange={(e) => onChange({ ...draft, text: e.target.value })}
        />
      )}
      {draft.selected && (!draft.text.trim() || draft.text.length > limit) && (
        <span className="text-xs text-destructive-text">
          Enter 1 to {limit} characters.
        </span>
      )}
    </div>
  );
}

export function PrReReviewResult({
  agentLabel,
  run,
  repository,
  costLine,
  context,
  chat,
  children,
  drafts,
  posted,
  summary,
  notice,
  progress,
  locked,
  busy,
  moved,
  postLabel,
  onReply,
  onSummary,
  onVerdict,
  onFull,
  onReReview,
  onPost,
}: PrReReviewResultProps) {
  const groups = threadGroups(run);
  const line = summaryLine(run, groups);
  const problems = newProblemCount(run);
  const label = sessionAgentLabel(agentLabel, DEFAULT_AGENT_LABEL);
  return (
    <div className="@container flex min-w-0 flex-col gap-4 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="m-0 min-w-40 flex-1 text-base font-semibold">
          Re-review at {shortSha(run.headSha)}
        </h2>
        {chat}
        {!locked && (
          <>
            <Button variant="secondary" disabled={busy} onClick={onFull}>
              Run full review
            </Button>
            <Button
              variant={moved ? "primary" : "secondary"}
              disabled={busy}
              onClick={onReReview}
            >
              Re-review
            </Button>
            {!moved && postLabel && (
              <Button variant="primary" disabled={busy} onClick={onPost}>
                {postLabel}
              </Button>
            )}
          </>
        )}
      </div>
      {line && <div>{line}</div>}
      <div className="text-xs text-muted-foreground">
        {label} · {costLine}
      </div>
      {context}
      {notice && <ErrorAlert>{notice}</ErrorAlert>}
      {progress && <span role="status">{progress}</span>}
      {groups.map((group) => {
        const rows = group.rows.map(
          ({ thread: t, location, answer, kind, byUser, draft }) => {
            const menu = verdictMenuLabel(kind, byUser, location);
            const proof = answer?.proof;
            return (
              <article
                key={t.id}
                className="flex min-w-0 flex-col gap-2 border-t border-border py-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="neutral">
                    {t.origin === "dispatch"
                      ? "Dispatch"
                      : t.origin === "user"
                        ? "You"
                        : t.author}
                  </Badge>
                  <span className="font-mono text-xs">
                    {location}
                    {t.outdated ? " (outdated)" : ""}
                  </span>
                  <Select
                    disabled={locked || busy}
                    value={byUser ? kind : "original"}
                    onValueChange={(value) => {
                      const change = verdictChange(value, kind, byUser);
                      if (change !== undefined) onVerdict(t.id, change);
                    }}
                  >
                    <SelectTrigger
                      aria-label={menu.accessibleName}
                      className="ml-auto"
                    >
                      <SelectValue>{menu.label}</SelectValue>
                      {menu.changed && (
                        <span className="text-xs text-muted-foreground">
                          changed
                        </span>
                      )}
                    </SelectTrigger>
                    <SelectContent>
                      {byUser && (
                        <SelectItem value="original">
                          Restore {label} verdict ·{" "}
                          {verdictLabels[answer?.verdict ?? "none"]}
                        </SelectItem>
                      )}
                      {THREAD_VERDICTS.map((v) => (
                        <SelectItem value={v} key={v}>
                          {verdictLabels[v]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <span
                  className="line-clamp-2 text-muted-foreground"
                  title={t.firstComment}
                >
                  {t.firstComment}
                </span>
                {answer && <span>{answer.reason}</span>}
                {proof && (
                  <div className="flex flex-wrap gap-2 font-mono text-xs">
                    {proof.commit && (
                      <ExternalTextLink
                        href={`https://github.com/${repository}/commit/${encodeURIComponent(proof.commit)}`}
                      >
                        {shortSha(proof.commit)}
                      </ExternalTextLink>
                    )}
                    <span>
                      {proof.file ?? t.path}
                      {proof.lines && `:${proof.lines.join("-")}`}
                    </span>
                  </div>
                )}
                {t.warning && <span>{t.warning}</span>}
                {posted.has(t.id) ? (
                  <span>Reply posted</span>
                ) : (
                  !isBodyItem(t.id) && (
                    <DraftField
                      label="Reply"
                      limit={REPLY_MAX}
                      draft={drafts[t.id] ?? draft}
                      disabled={locked || busy}
                      onChange={(d) => onReply(t.id, d)}
                    />
                  )
                )}
              </article>
            );
          },
        );
        if (!rows.length && !(group.kind === "handled" && run.findings.length))
          return null;
        return (
          <section key={group.kind} className="flex min-w-0 flex-col gap-2">
            {group.kind === "handled" && run.findings.length > 0 && (
              <>
                <h3 className="m-0 font-medium">
                  New problems{problems > 0 && ` (${problems})`}
                </h3>
                {children}
              </>
            )}
            {rows.length > 0 &&
              (group.kind === "handled" ? (
                <Collapsible>
                  <CollapsibleTrigger asChild>
                    <Button variant="ghost" className="group">
                      <ChevronRight
                        aria-hidden="true"
                        className="group-aria-expanded:rotate-90"
                      />
                      Handled ({rows.length})
                    </Button>
                  </CollapsibleTrigger>
                  <CollapsibleContent>{rows}</CollapsibleContent>
                </Collapsible>
              ) : (
                <>
                  <h3 className="m-0 font-medium">
                    {group.label} ({rows.length})
                  </h3>
                  {rows}
                </>
              ))}
          </section>
        );
      })}
      <DraftField
        label="Post a summary comment"
        draft={summary}
        limit={REVIEW_TEXT_MAX}
        disabled={locked || busy}
        onChange={onSummary}
      />
    </div>
  );
}
