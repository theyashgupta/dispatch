import type { ReviewPayload } from "../../../shared/pr-review-payload.js";
import type {
  PrCheck,
  PrCheckState,
  PrDetail,
  PrFile,
} from "../../../shared/types.js";
import { GitHubRequestError, githubRequest } from "./github.source.js";

export const PATCH_MAX = 6000;

export const FILES_MAX = 50;

const PASSING_CONCLUSIONS = new Set(["success", "skipped", "neutral"]);

export interface RawPull {
  title: string;
  body?: string | null;
  html_url: string;
  user?: { login?: string } | null;
  state: string;
  merged_at?: string | null;
  draft?: boolean;
  base: { ref: string };
  head: { ref: string; sha: string };
  additions?: number;
  deletions?: number;
  changed_files?: number;
  review_comments?: number;
  mergeable_state?: string | null;
}

export interface RawRepo {
  allow_squash_merge?: boolean;
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean };
}

export interface RawFile {
  filename: string;
  status?: string;
  additions?: number;
  deletions?: number;
  patch?: string;
}

export interface RawCheckRun {
  name: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string | null;
  details_url?: string | null;
}

export interface RawStatus {
  context: string;
  state: string;
  target_url?: string | null;
}

/**
 * Read one check run as pass, pending or fail.
 *
 * @remarks Pass is an allowlist, as in gh.ts: a completed run whose conclusion is not success,
 * skipped or neutral is a failure, so cancelled, timed out, action required and any unknown value
 * never paint a green check.
 */
export function classifyCheckRun(run: RawCheckRun): PrCheckState {
  if (run.status !== undefined && run.status !== "completed") return "pending";
  return PASSING_CONCLUSIONS.has(run.conclusion ?? "") ? "pass" : "fail";
}

/** Read one legacy commit status as pass, pending or fail; anything but success or pending fails. */
export function classifyStatus(state: string): PrCheckState {
  if (state === "success") return "pass";
  if (state === "pending") return "pending";
  return "fail";
}

const RANK: Record<PrCheckState, number> = { fail: 0, pending: 1, pass: 2 };

const webUrl = (url: string | null | undefined) =>
  url && /^https?:\/\//i.test(url) ? url : undefined;

/** Merge check runs and legacy statuses into one list, failing checks first, then by name. */
export function mergeChecks(
  runs: readonly RawCheckRun[],
  statuses: readonly RawStatus[],
): PrCheck[] {
  const checks: PrCheck[] = [
    ...runs.map((r) => {
      const url = webUrl(r.html_url ?? r.details_url);
      return {
        name: r.name,
        state: classifyCheckRun(r),
        ...(url ? { url } : {}),
      };
    }),
    ...statuses.map((s) => {
      const url = webUrl(s.target_url);
      return {
        name: s.context,
        state: classifyStatus(s.state),
        ...(url ? { url } : {}),
      };
    }),
  ];
  return checks.sort(
    (a, b) => RANK[a.state] - RANK[b.state] || a.name.localeCompare(b.name),
  );
}

export type PrState = "open" | "closed" | "merged";

const stateOf = (pull: RawPull): PrState =>
  pull.merged_at ? "merged" : pull.state === "closed" ? "closed" : "open";

/**
 * Shape a pull request, its files and its checks into the detail the page renders.
 *
 * @remarks Files stop at 50 and each patch at 6000 characters, each cut flagged, so one huge PR
 * cannot blow up the response. A merged PR reads as merged even though GitHub reports it closed.
 */
export function mapPrDetail(
  pull: RawPull,
  files: readonly RawFile[],
  checks: PrCheck[],
  checksTruncated = false,
  repoInfo?: RawRepo,
): PrDetail {
  const state = stateOf(pull);
  const perms = repoInfo?.permissions;
  const mapped: PrFile[] = files.slice(0, FILES_MAX).map((f) => {
    const patch = f.patch;
    return {
      filename: f.filename,
      status: f.status ?? "modified",
      additions: f.additions ?? 0,
      deletions: f.deletions ?? 0,
      ...(patch !== undefined ? { patch: patch.slice(0, PATCH_MAX) } : {}),
      patchTruncated: patch !== undefined && patch.length > PATCH_MAX,
    };
  });
  return {
    title: pull.title,
    url: pull.html_url,
    author: pull.user?.login ?? "",
    state,
    draft: pull.draft === true,
    body: pull.body ?? "",
    base: pull.base.ref,
    head: pull.head.ref,
    headSha: pull.head.sha,
    additions: pull.additions ?? 0,
    deletions: pull.deletions ?? 0,
    changedFiles: pull.changed_files ?? files.length,
    files: mapped,
    filesTruncated:
      files.length > FILES_MAX || (pull.changed_files ?? 0) > FILES_MAX,
    checks,
    checksTruncated,
    reviewCommentCount: pull.review_comments ?? 0,
    ...(repoInfo && state === "open"
      ? {
          merge: {
            mergeableState: pull.mergeable_state ?? null,
            canMerge:
              perms?.push === true ||
              perms?.maintain === true ||
              perms?.admin === true,
            squashAllowed: repoInfo.allow_squash_merge !== false,
          },
        }
      : {}),
  };
}

const CHECKS_MAX = 100;

const repoPath = (owner: string, repo: string) =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;

/** Read a pull request with its first 50 files, every check on its head commit and the merge info. */
export async function fetchPrDetail(
  token: string,
  owner: string,
  repo: string,
  number: number,
): Promise<PrDetail> {
  const base = repoPath(owner, repo);
  const pull = (await (
    await githubRequest(token, `${base}/pulls/${number}`)
  ).json()) as RawPull;
  const files = (await (
    await githubRequest(
      token,
      `${base}/pulls/${number}/files?per_page=${FILES_MAX}`,
    )
  ).json()) as RawFile[];
  const sha = encodeURIComponent(pull.head.sha);
  const runs = (await (
    await githubRequest(
      token,
      `${base}/commits/${sha}/check-runs?per_page=${CHECKS_MAX}`,
    )
  ).json()) as { total_count?: number; check_runs?: RawCheckRun[] };
  const status = (await (
    await githubRequest(
      token,
      `${base}/commits/${sha}/status?per_page=${CHECKS_MAX}`,
    )
  ).json()) as { total_count?: number; statuses?: RawStatus[] };
  const repoInfo = (await (await githubRequest(token, base)).json()) as RawRepo;
  const runList = runs.check_runs ?? [];
  const statusList = status.statuses ?? [];
  return mapPrDetail(
    pull,
    files,
    mergeChecks(runList, statusList),
    (runs.total_count ?? 0) > runList.length ||
      (status.total_count ?? 0) > statusList.length,
    repoInfo,
  );
}

/** Read whether a pull request is open, closed or merged, with its head commit and author. */
export async function fetchPrState(
  token: string,
  owner: string,
  repo: string,
  number: number,
): Promise<{
  state: PrState;
  headSha: string;
  author: string;
  mergeableState: string | null;
  base: string;
}> {
  const pull = (await (
    await githubRequest(token, `${repoPath(owner, repo)}/pulls/${number}`)
  ).json()) as RawPull;
  return {
    state: stateOf(pull),
    headSha: pull.head.sha,
    author: pull.user?.login ?? "",
    mergeableState: pull.mergeable_state ?? null,
    base: pull.base.ref,
  };
}

const PAGE = 100;

const PAGES_MAX = 30;

/**
 * Read every page of a GitHub list endpoint.
 *
 * @remarks Stops at 30 pages, the 3000 file limit GitHub itself puts on a pull request's files.
 */
async function readPages<T>(token: string, path: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= PAGES_MAX; page += 1) {
    const items = (await (
      await githubRequest(token, `${path}?per_page=${PAGE}&page=${page}`)
    ).json()) as T[];
    all.push(...items);
    if (items.length < PAGE) break;
  }
  return all;
}

/** Read every file of a pull request with its patch; a binary or very large file has none. */
export function fetchPrFiles(
  token: string,
  owner: string,
  repo: string,
  number: number,
): Promise<RawFile[]> {
  return readPages<RawFile>(
    token,
    `${repoPath(owner, repo)}/pulls/${number}/files`,
  );
}

export interface ExistingReviewComment {
  author: string;
  body: string;
  path?: string;
  line?: number;
  state?: string;
}

const COMMENT_MAX = 2000;

/** Read the inline review comments and the non-empty review bodies already on a pull request. */
export async function fetchReviewComments(
  token: string,
  owner: string,
  repo: string,
  number: number,
): Promise<ExistingReviewComment[]> {
  const base = `${repoPath(owner, repo)}/pulls/${number}`;
  const inline = await readPages<{
    user?: { login?: string } | null;
    body?: string;
    path?: string;
    line?: number | null;
  }>(token, `${base}/comments`);
  const reviews = await readPages<{
    user?: { login?: string } | null;
    body?: string | null;
    state?: string;
  }>(token, `${base}/reviews`);
  return [
    ...reviews
      .filter((r) => (r.body ?? "").trim() !== "")
      .map((r) => ({
        author: r.user?.login ?? "",
        body: (r.body ?? "").slice(0, COMMENT_MAX),
        ...(r.state ? { state: r.state } : {}),
      })),
    ...inline.map((c) => ({
      author: c.user?.login ?? "",
      body: (c.body ?? "").slice(0, COMMENT_MAX),
      ...(c.path ? { path: c.path } : {}),
      ...(c.line ? { line: c.line } : {}),
    })),
  ];
}

export interface RawThreadComment {
  id: number;
  reviewId: number | null;
  originalCommit: string;
  author: string;
  isBot: boolean;
  body: string;
  createdAt: string;
  inReplyTo: number | null;
}

export interface RawReviewThread {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  originalLine: number | null;
  comments: RawThreadComment[];
}

const THREAD_PAGES_MAX = PAGES_MAX;

const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line originalLine
          comments(first: 20) { nodes { fullDatabaseId } }
        }
      }
    }
  }
}`;

interface ThreadNode {
  id: string;
  isResolved: boolean;
  isOutdated: boolean;
  path: string;
  line: number | null;
  originalLine: number | null;
  comments?: { nodes?: { fullDatabaseId: string }[] };
}

interface ThreadsAnswer {
  errors?: { message?: string }[];
  data?: {
    repository?: {
      pullRequest?: {
        reviewThreads?: {
          pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
          nodes?: ThreadNode[];
        };
      } | null;
    } | null;
  };
}

interface RawRestComment {
  id: number;
  pull_request_review_id?: number | null;
  original_commit_id?: string;
  in_reply_to_id?: number;
  user?: { login?: string; type?: string } | null;
  body?: string;
  created_at?: string;
}

/**
 * Read the review threads of a pull request, each with its comments in thread order.
 *
 * @remarks GraphQL gives the thread state but not the review id of a comment on github.com, so the
 * comment fields come from REST and join on the comment id. GraphQL lists 20 comments of a thread,
 * so each later REST reply to the top comment is added by `created_at`. Paging stops at the REST page
 * limit, so the newest-first cut of the caller sees every thread that REST can join.
 * @throws GitHubRequestError with status 502 when GraphQL answers an `errors` array, or when the
 * top comment of a thread is not in REST, so no thread loses its first comment or goes missing.
 */
export async function fetchReviewThreads(
  token: string,
  owner: string,
  repo: string,
  number: number,
): Promise<{ threads: RawReviewThread[]; truncated: boolean }> {
  const nodes: ThreadNode[] = [];
  let after: string | null = null;
  let truncated = false;
  for (let page = 1; page <= THREAD_PAGES_MAX; page += 1) {
    const res = await githubRequest(token, "/graphql", {
      method: "POST",
      body: {
        query: THREADS_QUERY,
        variables: { owner, name: repo, number, after },
      },
    });
    const answer = (await res.json()) as ThreadsAnswer;
    if (answer.errors?.length) {
      throw new GitHubRequestError(
        502,
        answer.errors[0]?.message ?? "GitHub GraphQL answered an error",
      );
    }
    const found = answer.data?.repository?.pullRequest?.reviewThreads;
    nodes.push(...(found?.nodes ?? []));
    const cursor = found?.pageInfo?.hasNextPage
      ? found.pageInfo.endCursor
      : null;
    if (!cursor) break;
    if (page === THREAD_PAGES_MAX) truncated = true;
    after = cursor;
  }
  const rest = await readPages<RawRestComment>(
    token,
    `${repoPath(owner, repo)}/pulls/${number}/comments`,
  );
  const byId = new Map(rest.map((c) => [c.id, c]));
  const byAge = [...rest].sort(
    (a, b) =>
      (a.created_at ?? "").localeCompare(b.created_at ?? "") || a.id - b.id,
  );
  const threads = nodes.map((t) => {
    const ids = (t.comments?.nodes ?? []).map((n) => Number(n.fullDatabaseId));
    const [first] = ids;
    const top = first === undefined ? undefined : byId.get(first);
    if (first !== undefined && !top) {
      throw new GitHubRequestError(
        502,
        "GitHub returned an incomplete comment list. Try the re-review again.",
      );
    }
    const joined = ids.flatMap((id) => byId.get(id) ?? []);
    const seen = new Set(ids);
    const late = top
      ? byAge.filter((c) => c.in_reply_to_id === top.id && !seen.has(c.id))
      : [];
    return {
      id: t.id,
      isResolved: t.isResolved,
      isOutdated: t.isOutdated,
      path: t.path,
      line: t.line,
      originalLine: t.originalLine,
      comments: [...joined, ...late].map(toThreadComment),
    };
  });
  return { threads, truncated };
}

function toThreadComment(c: RawRestComment): RawThreadComment {
  return {
    id: c.id,
    reviewId: c.pull_request_review_id ?? null,
    originalCommit: c.original_commit_id ?? "",
    author: c.user?.login ?? "",
    isBot: c.user?.type === "Bot",
    body: (c.body ?? "").slice(0, COMMENT_MAX),
    createdAt: c.created_at ?? "",
    inReplyTo: c.in_reply_to_id ?? null,
  };
}

/**
 * Post one reply in a review thread.
 *
 * @remarks GitHub accepts only the id of the top-level comment of the thread, not of a reply.
 */
export async function postThreadReply(
  token: string,
  owner: string,
  repo: string,
  number: number,
  commentId: number,
  body: string,
): Promise<{ id: number; url: string }> {
  const res = await githubRequest(
    token,
    `${repoPath(owner, repo)}/pulls/${number}/comments/${commentId}/replies`,
    { method: "POST", body: { body } },
  );
  const answer = (await res.json()) as { id?: number; html_url?: string };
  return { id: answer.id ?? 0, url: answer.html_url ?? "" };
}

/** Post one review, COMMENT or APPROVE as the payload says, and answer its web URL and numeric id. */
export async function postReview(
  token: string,
  owner: string,
  repo: string,
  number: number,
  payload: ReviewPayload,
): Promise<{ url: string; id: number }> {
  const res = await githubRequest(
    token,
    `${repoPath(owner, repo)}/pulls/${number}/reviews`,
    { method: "POST", body: payload },
  );
  const body = (await res.json()) as { html_url?: string; id?: number };
  return { url: body.html_url ?? "", id: body.id ?? 0 };
}

/**
 * Squash merge a pull request at the head the user confirmed.
 *
 * @remarks GitHub refuses with 409 when the head is no longer `sha`, so a push after the confirm
 * never merges unseen commits.
 */
export async function mergePr(
  token: string,
  owner: string,
  repo: string,
  number: number,
  sha: string,
): Promise<void> {
  await githubRequest(token, `${repoPath(owner, repo)}/pulls/${number}/merge`, {
    method: "PUT",
    body: { merge_method: "squash", sha },
  });
}
