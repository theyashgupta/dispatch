import {
  effectiveVerdict,
  THREAD_VERDICTS,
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
  Partial<Pick<ReviewRun, "kept" | "dismissed" | "skippedResolved">>;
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
export function verdictMenuLabel(
  kind: keyof typeof verdictLabels,
  changed: boolean,
  location: string,
) {
  const label = verdictLabels[kind];
  const source = changed ? "Your verdict" : "Verdict of the review agent";
  return {
    label,
    accessibleName: source + " for " + location + ": " + label,
    changed,
  };
}

export function verdictChange(
  value: string,
  kind: keyof typeof verdictLabels,
  byUser: boolean,
) {
  if (!byUser && value === kind) return undefined;
  return THREAD_VERDICTS.find((v) => v === value) ?? null;
}

const bareLabels = new Set(
  Object.values(verdictLabels).map((label) => label.toLowerCase()),
);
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
  byUser = false,
): Draft {
  if (byUser || !answer || answer.verdict !== kind)
    return { selected: false, text: "" };
  const text =
    [answer.reply, answer.reason].find(
      (value) =>
        value &&
        !emptyReply(value) &&
        !bareLabels.has(value.trim().toLowerCase()),
    ) ?? "";
  return {
    selected:
      !isBodyItem(thread.id) &&
      (thread.origin === "dispatch" || thread.origin === "user") &&
      (kind === "not-handled" || kind === "partly") &&
      text !== "",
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
    run.verdictEdits?.[id] !== undefined,
  );
  if (draft.text !== before.text && !emptyReply(draft.text)) return draft;
  return replyDraft(
    thread,
    answer,
    kind ?? answer?.verdict ?? null,
    kind !== null,
  );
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
      draft: replyDraft(thread, answer, verdict, byUser),
    };
  });
  return order.map((kind) => ({
    kind,
    label: verdictLabels[kind],
    rows: rows.filter((r) => r.kind === kind),
  }));
}

export function newProblemCount(
  run: Pick<Snapshot, "findings" | "dismissed">,
): number {
  const dismissed = new Set(run.dismissed);
  return run.findings.filter((f) => !dismissed.has(f.id)).length;
}

export function summaryLine(run: Snapshot, groups = threadGroups(run)) {
  const n = run.threads?.length ?? 0;
  const problems = newProblemCount(run);
  const skipped = run.skippedResolved ?? 0;
  const counts = groups
    .filter((g) => g.rows.length > 0)
    .map((g) => `${g.rows.length} ${g.label.toLowerCase()}`)
    .join(", ");
  return [
    n && `${n} ${n === 1 ? "thread" : "threads"}: ${counts}.`,
    problems && `${problems} new ${problems === 1 ? "problem" : "problems"}.`,
    skipped &&
      `${skipped} resolved ${skipped === 1 ? "thread" : "threads"} skipped.`,
  ]
    .filter(Boolean)
    .join(" ");
}

export function summaryText(run: Snapshot) {
  const groups = threadGroups(run);
  const rows = groups[0].rows;
  let result = summaryLine(run, groups);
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

export function replyFailureText(
  error: string,
  repliesFailed: boolean,
): string {
  return error === "head-moved" || error === "pr-not-open"
    ? reviewFailureText({ error })
    : repliesFailed
      ? "A reply could not be posted. GitHub said: " + error
      : "The review could not be posted. GitHub said: " + error;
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
