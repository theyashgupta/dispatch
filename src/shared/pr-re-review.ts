export const THREAD_VERDICTS = [
  "handled",
  "partly",
  "not-handled",
  "not-correct",
] as const;

export type ThreadVerdictKind = (typeof THREAD_VERDICTS)[number];

export type ThreadOrigin = "dispatch" | "user" | "bot" | "other";

export const BODY_ITEM_PREFIX = "body:";

export interface ThreadProof {
  commit?: string;
  file?: string;
  lines?: [number, number];
}

export interface ThreadVerdict {
  threadId: string;
  verdict: ThreadVerdictKind;
  reason: string;
  proof?: ThreadProof;
  proven: boolean;
  reply?: string;
}

export interface ReReviewThread {
  id: string;
  origin: ThreadOrigin;
  author: string;
  path: string;
  line: number | null;
  outdated: boolean;
  firstComment: string;
  firstCommentId: number | null;
  diffBase: string;
  lastCommentAt: string;
  warning?: string;
}

export interface ReReviewPostRequest {
  runId: string;
  replies: { threadId: string; body: string }[];
  findingIds: string[];
  summary?: string;
  event?: "COMMENT" | "APPROVE";
}

export interface SetVerdictRequest {
  verdict: ThreadVerdictKind | null;
}

export interface EffectiveVerdict {
  verdict: ThreadVerdictKind | null;
  proven: boolean;
  byUser: boolean;
}

/** True for the id of a Dispatch finding that was posted in a review body, not on a line. */
export function isBodyItem(threadId: string): boolean {
  return threadId.startsWith(BODY_ITEM_PREFIX);
}

/**
 * The verdict of one thread after the choice of the user.
 *
 * @remarks A verdict that the user set needs no proof, because it is the word of the user.
 */
export function effectiveVerdict(
  threadId: string,
  verdicts: readonly ThreadVerdict[],
  edits: Readonly<Record<string, ThreadVerdictKind>>,
): EffectiveVerdict {
  const edit = edits[threadId];
  if (edit) return { verdict: edit, proven: true, byUser: true };
  const found = verdicts.find((v) => v.threadId === threadId);
  if (!found) return { verdict: null, proven: false, byUser: false };
  return { verdict: found.verdict, proven: found.proven, byUser: false };
}

/**
 * The reason Approve is blocked on a re-review, or null when the author handled each comment.
 *
 * @remarks Only the threads of Dispatch and of the user block Approve. The threads of bots and
 * other people show in the summary but are the call of the user.
 */
export function reReviewApproveBlock(input: {
  threads: readonly Pick<ReReviewThread, "id" | "origin">[];
  verdicts: readonly ThreadVerdict[];
  edits: Readonly<Record<string, ThreadVerdictKind>>;
  keptNewSeverities: readonly string[];
}): string | null {
  const open = input.threads.filter((t) => {
    if (t.origin !== "dispatch" && t.origin !== "user") return false;
    const v = effectiveVerdict(t.id, input.verdicts, input.edits);
    if (v.verdict === "not-correct") return false;
    return !(v.verdict === "handled" && v.proven);
  }).length;
  if (open > 0) {
    return `${open} of your ${open === 1 ? "threads is" : "threads are"} not handled.`;
  }
  const blockers = input.keptNewSeverities.filter(
    (s) => s === "blocker",
  ).length;
  if (blockers > 0) {
    return `${blockers} new ${blockers === 1 ? "blocker needs" : "blockers need"} a fix.`;
  }
  return null;
}
