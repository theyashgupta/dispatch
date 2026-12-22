export const THREAD_VERDICTS = [
  "handled",
  "partly",
  "not-handled",
  "not-correct",
] as const;

export type ThreadVerdictKind = (typeof THREAD_VERDICTS)[number];

export type ThreadOrigin = "dispatch" | "user" | "bot" | "other";

export const BODY_ITEM_PREFIX = "body:";

export function isBodyItem(id: string): boolean {
  return id.startsWith(BODY_ITEM_PREFIX);
}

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

export interface EffectiveVerdict {
  verdict: ThreadVerdictKind | null;
  proven: boolean;
  byUser: boolean;
}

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

interface ThreadCheck {
  threads: readonly Pick<ReReviewThread, "id" | "origin">[];
  verdicts: readonly ThreadVerdict[];
  edits: Readonly<Record<string, ThreadVerdictKind>>;
}
export function openReviewThreadCount(input: ThreadCheck): number {
  return input.threads.filter((t) => {
    if (t.origin !== "dispatch" && t.origin !== "user") return false;
    const v = effectiveVerdict(t.id, input.verdicts, input.edits);
    if (v.verdict === "not-correct") return false;
    return !(v.verdict === "handled" && v.proven);
  }).length;
}
/**
 * The reason Approve is blocked on a re-review.
 *
 * @remarks Only the threads of Dispatch and of the user block Approve. The threads of bots and other people show in the summary but are the call of the user.
 */
export function reReviewApproveBlock(
  input: ThreadCheck & {
    keptNewSeverities: readonly string[];
  },
): string | null {
  const open = openReviewThreadCount(input);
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
