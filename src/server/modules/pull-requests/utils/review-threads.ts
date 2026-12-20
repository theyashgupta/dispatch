import {
  BODY_ITEM_PREFIX,
  type ReReviewThread,
  type ThreadOrigin,
} from "../../../../shared/pr-re-review.js";
import type { ReviewPost, ReviewRun } from "../../../../shared/pr-review.js";

export interface ThreadComment {
  id: number;
  reviewId: number | null;
  originalCommit: string;
  author: string;
  isBot: boolean;
  body: string;
  createdAt: string;
}

export interface ThreadInput {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  originalLine: number | null;
  comments: ThreadComment[];
}

export interface ThreadCheck {
  head: string;
  at: string;
}

export const THREADS_MAX = 300;

export const FIRST_COMMENT_MAX = 500;

export const COMMENTS_MAX = 20;

const REVIEW_URL_RE = /#pullrequestreview-(\d+)$/;

/**
 * The GitHub review ids of the reviews that Dispatch posted.
 *
 * @remarks An old post has no `reviewId`, so its id comes from the `#pullrequestreview-<id>` anchor of its URL.
 */
export function dispatchReviewIds(posts: readonly ReviewPost[]): Set<number> {
  const ids = new Set<number>();
  for (const post of posts) {
    if (post.reviewId !== undefined) {
      ids.add(post.reviewId);
      continue;
    }
    const match = REVIEW_URL_RE.exec(post.reviewUrl);
    if (match) ids.add(Number(match[1]));
  }
  return ids;
}

/**
 * Who started a thread, from its first comment.
 *
 * @remarks Dispatch posts with the token of the user, so the review id join comes before the login
 * check. A failed join shows as the user, which has the same Approve rules.
 */
export function threadOrigin(
  first: Pick<ThreadComment, "reviewId" | "author" | "isBot">,
  { login, dispatchIds }: { login: string; dispatchIds: ReadonlySet<number> },
): ThreadOrigin {
  if (first.reviewId !== null && dispatchIds.has(first.reviewId)) {
    return "dispatch";
  }
  if (first.isBot) return "bot";
  if (first.author.toLowerCase() === login.toLowerCase()) return "user";
  return "other";
}

/**
 * The time of a timestamp in milliseconds.
 *
 * @remarks GitHub writes `...00Z` and `toISOString` writes `...00.000Z`, so a text compare puts the
 * same second in the wrong order.
 */
function ms(iso: string): number {
  return Date.parse(iso);
}

/**
 * The newest `createdAt` of the comments that another person wrote, else of the first comment.
 *
 * @remarks Dispatch replies with the token of the user, so a comment of the user never makes a
 * thread due again. Only an answer of the author or another reviewer does.
 */
function lastCommentAt(
  comments: readonly ThreadComment[],
  login: string,
): string {
  const own = login.toLowerCase();
  return comments
    .filter((c) => c.author.toLowerCase() !== own)
    .reduce(
      (newest, c) => (ms(c.createdAt) > ms(newest) ? c.createdAt : newest),
      comments[0].createdAt,
    );
}

/**
 * Turn the open GitHub review threads into re-review threads.
 *
 * @remarks Over the limit the threads with the newest comments stay, because an old thread that
 * nobody touched is the least likely to have changed. The kept threads keep the GitHub order.
 */
export function toReReviewThreads(
  input: readonly ThreadInput[],
  { login, posts }: { login: string; posts: readonly ReviewPost[] },
): { threads: ReReviewThread[]; skippedResolved: number; truncated: boolean } {
  const dispatchIds = dispatchReviewIds(posts);
  const skippedResolved = input.filter((t) => t.isResolved).length;
  const open = input.filter((t) => !t.isResolved && t.comments.length > 0);
  const threads = open.map((t): ReReviewThread => {
    const first = t.comments[0];
    const line = t.line ?? t.originalLine;
    return {
      id: t.id,
      origin: threadOrigin(first, { login, dispatchIds }),
      author: first.author,
      path: t.path,
      line,
      outdated: t.isOutdated || t.line === null,
      firstComment: first.body.slice(0, FIRST_COMMENT_MAX),
      firstCommentId: first.id,
      diffBase: first.originalCommit,
      lastCommentAt: lastCommentAt(t.comments, login),
    };
  });
  if (threads.length <= THREADS_MAX) {
    return { threads, skippedResolved, truncated: false };
  }
  const kept = new Set(
    [...threads]
      .sort((a, b) => ms(b.lastCommentAt) - ms(a.lastCommentAt))
      .slice(0, THREADS_MAX),
  );
  return {
    threads: threads.filter((t) => kept.has(t)),
    skippedResolved,
    truncated: true,
  };
}

/**
 * One re-review item for each Dispatch finding that went in a review body.
 *
 * @remarks A body finding has no GitHub thread, so it is checked like a thread with the head of its
 * post as the diff base. The text is the edited comment when the user edited it before the post.
 * Finding ids are unique only in one run, so for a repeated id the latest post wins.
 */
export function bodyItems(
  posts: readonly ReviewPost[],
  runs: readonly ReviewRun[],
): ReReviewThread[] {
  const items = new Map<string, ReReviewThread>();
  const ordered = [...posts].sort((a, b) => ms(a.postedAt) - ms(b.postedAt));
  for (const post of ordered) {
    const run = runs.find((r) => r.id === post.runId);
    if (!run) continue;
    for (const findingId of post.bodyFindingIds) {
      const finding = run.findings.find((f) => f.id === findingId);
      if (!finding) continue;
      const comment = Object.hasOwn(run.edits, findingId)
        ? run.edits[findingId]
        : finding.comment;
      const id = `${BODY_ITEM_PREFIX}${findingId}`;
      items.set(id, {
        id,
        origin: "dispatch",
        author: "Dispatch",
        path: finding.file,
        line: finding.line,
        outdated: false,
        firstComment: comment.slice(0, FIRST_COMMENT_MAX),
        firstCommentId: null,
        diffBase: post.headSha,
        lastCommentAt: post.postedAt,
      });
    }
  }
  return [...items.values()];
}

/**
 * The last check of each thread: the head and start time of the latest finished re-review that gave it a verdict.
 *
 * @remarks The start time is used, not the finish time, so a comment that came while the run worked
 * makes the thread due again. A capped run counts, because its verdicts so far are kept.
 */
export function lastChecks(
  runs: readonly ReviewRun[],
): Map<string, ThreadCheck> {
  const checks = new Map<string, ThreadCheck>();
  for (const run of runs) {
    if (run.kind !== "re-review") continue;
    if (run.status !== "done" && run.status !== "capped") continue;
    for (const v of run.verdicts ?? []) {
      const prev = checks.get(v.threadId);
      if (prev && ms(prev.at) > ms(run.startedAt)) continue;
      checks.set(v.threadId, { head: run.headSha, at: run.startedAt });
    }
  }
  return checks;
}

/** True when a thread needs a new check at this head. */
export function isDue(
  thread: Pick<ReReviewThread, "diffBase" | "lastCommentAt">,
  check: ThreadCheck | undefined,
  head: string,
): boolean {
  if (!check) return thread.diffBase !== head;
  if (check.head !== head) return true;
  return ms(thread.lastCommentAt) > ms(check.at);
}

/**
 * Keep at most `max` comments of a thread: the first and the newest.
 *
 * @remarks The first comment holds the request and the newest ones hold the answer of the author,
 * so the middle of a long talk is the part to lose.
 */
export function trimComments<T>(list: readonly T[], max = COMMENTS_MAX): T[] {
  if (list.length <= max) return [...list];
  if (max <= 1) return list.slice(0, max);
  return [list[0], ...list.slice(list.length - (max - 1))];
}
