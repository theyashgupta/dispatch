import {
  effectiveVerdict,
  isBodyItem,
  type ReReviewThread,
  type ReReviewPostRequest,
  type ThreadVerdict,
  type ThreadVerdictKind,
} from "../../../../shared/pr-re-review.js";
import type { ReviewRun, ReviewPost } from "../../../../shared/pr-review.js";

type Snapshot = Pick<
  ReviewRun,
  "threads" | "verdicts" | "verdictEdits" | "findings"
>;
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

export function replyDraft(
  thread: ReReviewThread,
  answer: ThreadVerdict | undefined,
  kind: ThreadVerdictKind | null,
): Draft {
  return {
    selected:
      !isBodyItem(thread.id) &&
      (thread.origin === "dispatch" || thread.origin === "user") &&
      (kind === "not-handled" || kind === "partly"),
    text: answer?.reply?.trim() ? answer.reply : (answer?.reason ?? ""),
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

export function summaryText(run: Snapshot) {
  const groups = threadGroups(run);
  const n = run.threads?.length ?? 0;
  const problems = run.findings.length;
  const counts = groups
    .map((g) => `${g.rows.length} ${g.label.toLowerCase()}`)
    .join(", ");
  return [
    `${n} ${n === 1 ? "thread" : "threads"}: ${counts}. ${problems} new ${problems === 1 ? "problem" : "problems"}.`,
    ...groups[0].rows.map(
      (r) =>
        `- ${r.location}: ${(r.answer?.reason || r.thread.firstComment).replace(/\s+/g, " ")}`,
    ),
  ].join("\n");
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
      .filter(([id, d]) => d.selected && !isBodyItem(id))
      .map(([threadId, d]) => ({ threadId, body: d.text.trim() })),
    findingIds,
    ...(summary.selected && { summary: summary.text.trim() }),
    event,
  };
}

export function replyPlan(
  run: Snapshot & Pick<ReviewRun, "id">,
  posts: readonly Pick<ReviewPost, "runId" | "reviewUrl" | "replyThreadIds">[],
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
  const done = retry
    ? retry.replies.length - replies.length
    : history.reduce(
        (n, p) => (p.reviewUrl ? 0 : n + (p.replyThreadIds?.length ?? 0)),
        0,
      );
  const progress =
    retry || (done && remaining)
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
