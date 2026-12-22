import {
  effectiveVerdict,
  isBodyItem,
  type ReReviewThread,
  type ReReviewPostRequest,
  type ThreadVerdict,
  type ThreadVerdictKind,
} from "../../../../shared/pr-re-review.js";
import { reviewFailureText } from "./pr-error-copy.js";
import {
  REPLY_MAX,
  REVIEW_TEXT_MAX,
  type ReviewRun,
  type ReviewPost,
} from "../../../../shared/pr-review.js";

type Snapshot = Pick<
  ReviewRun,
  "threads" | "verdicts" | "verdictEdits" | "findings"
> &
  Partial<Pick<ReviewRun, "kept" | "dismissed">>;
export interface Draft {
  selected: boolean;
  text: string;
}
export const verdictLabels = {
  "not-handled": "Not handled",
  partly: "Partly handled",
  "not-correct": "Not correct",
  none: "No verdict",
  handled: "Handled",
};
const order = [
  "not-handled",
  "partly",
  "not-correct",
  "none",
  "handled",
] as const;

export function emptyReply(text: string) {
  return /^[\s\p{Cf}]*$/u.test(text);
}

export function replyDraft(
  thread: ReReviewThread,
  answer: ThreadVerdict | undefined,
  kind: ThreadVerdictKind | null,
): Draft {
  const initial = answer?.verdict;
  const text =
    kind && initial !== kind
      ? verdictLabels[kind]
      : answer?.reply?.trim()
        ? answer.reply
        : (answer?.reason ?? "");
  return {
    selected:
      !isBodyItem(thread.id) &&
      (thread.origin === "dispatch" || thread.origin === "user") &&
      (initial === "not-handled" || initial === "partly") &&
      !emptyReply(text),
    text,
  };
}

export function draftForVerdict(
  run: Snapshot,
  id: string,
  kind: ThreadVerdictKind | null,
  draft: Draft,
): Draft {
  const thread = run.threads?.find((t) => t.id === id);
  if (!thread) return draft;
  const answer = run.verdicts?.find((v) => v.threadId === id);
  const before = replyDraft(
    thread,
    answer,
    run.verdictEdits?.[id] ?? answer?.verdict ?? null,
  );
  if (draft.text !== before.text && !emptyReply(draft.text)) return draft;
  const next = replyDraft(thread, answer, kind ?? answer?.verdict ?? null);
  return {
    selected: draft.selected && !emptyReply(next.text),
    text: next.text,
  };
}

export function threadGroups(run: Snapshot) {
  const rows = (run.threads ?? []).map((thread) => {
    const answer = run.verdicts?.find((v) => v.threadId === thread.id);
    const { verdict, byUser } = effectiveVerdict(
      thread.id,
      run.verdicts ?? [],
      run.verdictEdits ?? {},
    );
    return {
      thread,
      answer,
      kind: verdict ?? ("none" as const),
      byUser,
      location: thread.path + (thread.line === null ? "" : `:${thread.line}`),
      draft: replyDraft(thread, answer, verdict),
    };
  });
  return order.map((kind) => ({
    kind,
    label: verdictLabels[kind],
    rows: rows.filter((r) => r.kind === kind),
  }));
}

export function keptProblems(
  run: Pick<Snapshot, "findings" | "kept" | "dismissed">,
) {
  const kept = new Set(run.kept);
  const dismissed = new Set(run.dismissed);
  return run.findings.filter((f) => kept.has(f.id) && !dismissed.has(f.id));
}
export function summaryText(run: Snapshot) {
  const groups = threadGroups(run);
  const n = run.threads?.length ?? 0;
  const problems = keptProblems(run).length;
  const counts = groups
    .map((g) => `${g.rows.length} ${g.label.toLowerCase()}`)
    .join(", ");
  const header = `${n} ${n === 1 ? "thread" : "threads"}: ${counts}. ${problems} new ${problems === 1 ? "problem" : "problems"}.`;
  const rows = groups[0].rows;
  let result = header;
  for (const [i, row] of rows.entries()) {
    const reason =
      row.answer?.verdict === "not-handled" ? row.answer.reason : "";
    const line =
      "\n- " +
      row.location +
      ": " +
      (reason || row.thread.firstComment).replace(/\s+/g, " ");
    const left = rows.length - i - 1;
    const footer = left ? "\nand " + String(left) + " more" : "";
    if (result.length + line.length + footer.length > REVIEW_TEXT_MAX)
      return result + "\nand " + String(left + 1) + " more";
    result += line;
  }
  return result;
}

export function replyFailureText(error: string): string {
  return error === "head-moved" || error === "pr-not-open"
    ? reviewFailureText({ error })
    : "A reply could not be posted. GitHub said: " + error;
}

export function replyDraftError(request: ReReviewPostRequest): string | null {
  if (
    request.replies.some((r) => emptyReply(r.body) || r.body.length > REPLY_MAX)
  )
    return "Enter 1 to " + String(REPLY_MAX) + " characters per reply.";
  if (
    request.summary !== undefined &&
    (!request.summary.trim() || request.summary.length > REVIEW_TEXT_MAX)
  )
    return (
      "Enter 1 to " + String(REVIEW_TEXT_MAX) + " characters for the summary."
    );
  return null;
}

export function postRequest(
  runId: string,
  drafts: Record<string, Draft>,
  findingIds: string[],
  summary: Draft,
  event: "COMMENT" | "APPROVE",
): ReReviewPostRequest {
  return {
    runId,
    replies: Object.entries(drafts)
      .filter(([id, d]) => d.selected && !isBodyItem(id) && !emptyReply(d.text))
      .map(([threadId, d]) => ({ threadId, body: d.text.trim() })),
    findingIds,
    ...(summary.selected && { summary: summary.text.trim() }),
    event,
  };
}

export function replyPlan(
  run: Snapshot & Pick<ReviewRun, "id">,
  posts: readonly Pick<
    ReviewPost,
    "runId" | "reviewUrl" | "replyThreadIds" | "partial"
  >[],
  drafts: Record<string, Draft>,
  summary: Draft | null,
  ids: string[],
  retry: ReReviewPostRequest | null,
) {
  const history = posts.filter((p) => p.runId === run.id);
  const replied = new Set(history.flatMap((p) => p.replyThreadIds ?? []));
  const comment = summary ?? { selected: false, text: summaryText(run) };
  const rows = threadGroups(run).flatMap((group) => group.rows);
  const selected = Object.fromEntries(
    rows
      .filter((r) => !replied.has(r.thread.id))
      .map((r) => [r.thread.id, drafts[r.thread.id] ?? r.draft]),
  );
  const request =
    retry ?? postRequest(run.id, selected, ids, comment, "COMMENT");
  const replies = request.replies.filter((r) => !replied.has(r.threadId));
  const remaining =
    replies.length + request.findingIds.length + Number(!!request.summary);
  const interrupted = history.at(-1)?.partial === true;
  const done = retry
    ? retry.replies.length - replies.length
    : history.reduce(
        (n, p) => (p.partial ? n + (p.replyThreadIds?.length ?? 0) : 0),
        0,
      );
  const progress =
    interrupted && (retry || remaining)
      ? partialText(done, done + replies.length)
      : null;
  const locations = new Map(rows.map((r) => [r.thread.id, r.location]));
  return { comment, replied, request, remaining, progress, locations };
}

export function partialText(done: number, total: number) {
  return `${done} of ${total} replies posted.`;
}
export function reReviewLabel(count: number, partial: boolean, moved: boolean) {
  if (moved) return "Re-review";
  if (partial) return "Post the rest";
  return count ? `Post ${count}` : "Approve";
}
export function reReviewCopy(
  where: string,
  count: number,
  approve: boolean,
  findings: number,
) {
  const confirm = approve
    ? count
      ? `Approve and post ${count}`
      : "Approve"
    : `Post ${count}`;
  return {
    title: approve
      ? `Approve ${where}${count ? ` and post ${count}` : ""}?`
      : `Post ${count} to ${where}?`,
    confirm,
    counts: `${findings} new ${findings === 1 ? "problem" : "problems"}`,
  };
}
