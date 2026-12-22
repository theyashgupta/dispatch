import type {
  ReReviewPostRequest,
  ThreadVerdictKind,
} from "../../../../shared/pr-re-review.js";
import { useEffect } from "react";
import {
  focusManager,
  keepPreviousData,
  queryOptions,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import type { PrTarget } from "../domain/pr-query.js";
import type { ProviderResult } from "../../../../shared/types.js";
import {
  prReviewSessionId,
  type DecideFindingsRequest,
  type PostReviewRequest,
  type PrReviewSession,
  type StartReviewRequest,
} from "../../../../shared/pr-review.js";
import {
  getFindingCodes,
  getGithubRepos,
  getPrReview,
  getPullRequest,
  getReviewClones,
  getReviewPlaybooks,
  listPrReviews,
  mergePullRequest,
  moveReviewAccount,
  sendPrReview,
} from "./pull-requests-api.js";
import { PR_REVIEWS_KEY } from "@/queries/pr-review-keys";
import { pollSource } from "@/queries/source-poll-api";
import { modelKeys } from "@/queries/stream-queries";
import { chatOwnerKey } from "@/queries/transcript-queries";
import {
  anyRunActive,
  pollsRun,
  lastRun,
  restartRequest,
  reviewPicksChanged,
} from "@/modules/pull-requests/domain/pr-review";

const POLL_MS = 2_000;

const MERGE_CHECK_MS = 5_000;

const MERGE_CHECK_READS = 12;

export const pullRequestsKeys = {
  all: ["pull-requests"] as const,
  repos: ["pull-requests", "repos"] as const,
  detail: (owner: string, repo: string, number: number) =>
    ["pull-requests", owner.toLowerCase(), repo.toLowerCase(), number] as const,
};

export const prReviewKeys = {
  all: PR_REVIEWS_KEY,
  list: [...PR_REVIEWS_KEY, "list"] as const,
  session: (id: string) => [...PR_REVIEWS_KEY, "session", id] as const,
  codes: (id: string, runId: string) => ["pr-review-codes", id, runId] as const,
  runCodes: (
    id: string,
    runId: string,
    findingIds: readonly string[],
    headSha: string,
  ) =>
    [...prReviewKeys.codes(id, runId), findingIds.join(","), headSha] as const,
  playbooks: (review: "colleague" | "own") =>
    ["pr-review-playbooks", review] as const,
  allClones: ["pr-review-clones"] as const,
  clones: (owner: string, repo: string) =>
    [...prReviewKeys.allClones, owner, repo] as const,
};

/**
 * Build the query options that read one pull request detail.
 *
 * @remarks While GitHub still computes the mergeable state, the detail reads again every 5 s, for about a
 * minute at most, so a state GitHub never settles does not poll for as long as the tab is open.
 */
export function pullRequestQueryOptions(
  owner: string,
  repo: string,
  number: number,
) {
  return queryOptions({
    queryKey: pullRequestsKeys.detail(owner, repo, number),
    queryFn: () => getPullRequest(owner, repo, number),
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => {
      const data = query.state.data;
      const merge = data?.ok ? data.detail.merge : undefined;
      const state = merge?.mergeableState;
      const checking = state === null || state === "unknown";
      return merge &&
        checking &&
        query.state.dataUpdateCount < MERGE_CHECK_READS
        ? MERGE_CHECK_MS
        : false;
    },
  });
}

export function usePullRequestQuery(
  owner: string,
  repo: string,
  number: number,
) {
  return useQuery(pullRequestQueryOptions(owner, repo, number));
}

/** No observer is needed until a complete, unlisted target settles. */
export function prLookupOptions(target: PrTarget | null) {
  return target
    ? [pullRequestQueryOptions(target.owner, target.name, target.number)]
    : [];
}

/** A lookup and its detail share one cache entry, including provider failures. */
export function usePrLookup(target: PrTarget | null) {
  const [lookup] = useQueries({ queries: prLookupOptions(target) });
  return lookup?.data;
}

/** Recent can display cached titles without making requests for saved links. */
export function useRecentPrDetails(targets: readonly PrTarget[]) {
  return useQueries({
    queries: targets.map(({ owner, name, number }) => ({
      ...pullRequestQueryOptions(owner, name, number),
      enabled: false,
    })),
  });
}

export function githubReposQueryOptions() {
  return queryOptions({
    queryKey: pullRequestsKeys.repos,
    queryFn: getGithubRepos,
    staleTime: 60_000,
  });
}

export function useGithubReposQuery() {
  return useQuery(githubReposQueryOptions());
}

/** A focus reads the list again once it is 2 s old, so a change made in another tab shows. */
export function prReviewsQueryOptions() {
  return queryOptions({
    queryKey: prReviewKeys.list,
    queryFn: listPrReviews,
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      anyRunActive(query.state.data) ? POLL_MS : false,
  });
}

export function usePrReviewsQuery() {
  return useQuery(prReviewsQueryOptions());
}

const RECHECK_POLL_MS = 60_000;
const recheckSince = new Map<string, number>();

/** The session writes the rechecked finding after the call answers and its run stays finished, so `pollsRun` alone never reads the new finding state. */
export function pollAfterRecheck(id: string, now = Date.now()): void {
  recheckSince.set(id, now);
}

/**
 * Build the query options that read one review session.
 *
 * @remarks A live review with a queued account change polls too, because the change runs after the turn ended, so the read at the turn end is too early. A focus reads the session again once it is 2 s old, so a decision made in another tab shows.
 */
export function prReviewQueryOptions(id: string) {
  return queryOptions({
    queryKey: prReviewKeys.session(id),
    queryFn: () => getPrReview(id),
    staleTime: 2_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      pollsRun(lastRun(query.state.data)) ||
      (query.state.data?.state === "live" &&
        query.state.data.pendingClaudeAccountId !== undefined) ||
      Date.now() - (recheckSince.get(id) ?? -Infinity) < RECHECK_POLL_MS
        ? POLL_MS
        : false,
  });
}

export function usePrReviewQuery(id: string) {
  return useQuery(prReviewQueryOptions(id));
}

/**
 * Build the query options that read the code of each finding of one run.
 *
 * @remarks The key sits outside `pr-reviews`, so a decision does not ask GitHub for the diff again. It
 * holds the finding ids and the latest head, so a finding that arrives during the run, or a new commit,
 * reads the codes again.
 */
export function prReviewCodesQueryOptions(
  id: string,
  runId: string,
  findingIds: readonly string[],
  headSha: string,
) {
  return queryOptions({
    queryKey: prReviewKeys.runCodes(id, runId, findingIds, headSha),
    queryFn: () => getFindingCodes(id, runId),
    staleTime: 60_000,
    placeholderData: keepPreviousData,
  });
}

export function usePrReviewCodesQuery(
  id: string,
  runId: string,
  findingIds: readonly string[],
  headSha: string,
) {
  return useQuery({
    ...prReviewCodesQueryOptions(id, runId, findingIds, headSha),
    enabled: findingIds.length > 0,
  });
}

export function useRefreshPrReview() {
  const client = useQueryClient();
  return (id: string) =>
    client.invalidateQueries({ queryKey: prReviewKeys.session(id) });
}

export function reviewPlaybooksQueryOptions(review: "colleague" | "own") {
  return queryOptions({
    queryKey: prReviewKeys.playbooks(review),
    queryFn: () => getReviewPlaybooks(review),
  });
}

export function useReviewPlaybooksQuery(review: "colleague" | "own") {
  return useQuery(reviewPlaybooksQueryOptions(review));
}

export function reviewClonesQueryOptions(owner: string, repo: string) {
  return queryOptions({
    queryKey: prReviewKeys.clones(owner, repo),
    queryFn: () => getReviewClones(owner, repo),
  });
}

export function useReviewClonesQuery(
  owner: string,
  repo: string,
  enabled: boolean,
) {
  return useQuery({ ...reviewClonesQueryOptions(owner, repo), enabled });
}

export interface PrReviewAction {
  id: string;
  path: string;
  method: "POST" | "PUT";
  body?: unknown;
  freshChat?: boolean;
  pollsAfter?: boolean;
}

export interface FindingRef {
  id: string;
  runId: string;
  findingId: string;
}

const enc = encodeURIComponent;

function findingPath(ref: FindingRef, action: string): string {
  return `/${enc(ref.id)}/runs/${enc(ref.runId)}/findings/${enc(ref.findingId)}/${action}`;
}

export const prReviewActions = {
  reReview: (id: string): PrReviewAction => ({
    id,
    path: `/${enc(id)}/re-review`,
    method: "POST",
  }),
  verdict: (
    id: string,
    runId: string,
    threadId: string,
    verdict: ThreadVerdictKind | null,
  ): PrReviewAction => ({
    id,
    path: `/${enc(id)}/runs/${enc(runId)}/threads/${enc(threadId)}/verdict`,
    method: "PUT",
    body: { verdict },
  }),
  postReReview: (id: string, body: ReReviewPostRequest): PrReviewAction => ({
    id,
    path: `/${enc(id)}/re-review/post`,
    method: "POST",
    body,
  }),
  pickedStart: (
    session: PrReviewSession | null | undefined,
    req: StartReviewRequest,
  ): { stop: PrReviewAction | null; start: PrReviewAction } => {
    const live = session?.state === "live" ? session : null;
    if (live && req.mode === "re-review" && !reviewPicksChanged(live, req)) {
      return { stop: null, start: prReviewActions.reReview(live.id) };
    }
    return {
      stop:
        session && session.state !== "stopped"
          ? prReviewActions.stop(session.id)
          : null,
      start: prReviewActions.start(req),
    };
  },
  start: (req: StartReviewRequest): PrReviewAction => ({
    id: prReviewSessionId(req.owner, req.repo, req.number),
    path: "",
    method: "POST",
    body: req.mode === "re-review" ? { ...req, playbook: undefined } : req,
    freshChat: true,
  }),
  runAgain: (id: string): PrReviewAction => ({
    id,
    path: `/${enc(id)}/run-again`,
    method: "POST",
  }),
  again: (
    session: PrReviewSession,
    mode: "review" | "re-review" = "review",
  ): PrReviewAction => {
    const restart = restartRequest(session, mode);
    return restart
      ? prReviewActions.start(restart)
      : mode === "re-review"
        ? prReviewActions.reReview(session.id)
        : prReviewActions.runAgain(session.id);
  },
  stop: (id: string): PrReviewAction => ({
    id,
    path: `/${enc(id)}/stop`,
    method: "POST",
    freshChat: true,
  }),
  cap: (id: string, capUsd: number): PrReviewAction => ({
    id,
    path: `/${enc(id)}/cap`,
    method: "POST",
    body: { capUsd },
  }),
  recheck: (ref: FindingRef): PrReviewAction => ({
    id: ref.id,
    path: findingPath(ref, "recheck"),
    method: "POST",
    pollsAfter: true,
  }),
  dismiss: (ref: FindingRef, dismissed: boolean): PrReviewAction => ({
    id: ref.id,
    path: findingPath(ref, "dismiss"),
    method: "POST",
    body: { dismissed },
  }),
  comment: (ref: FindingRef, comment: string): PrReviewAction => ({
    id: ref.id,
    path: findingPath(ref, "comment"),
    method: "PUT",
    body: { comment },
  }),
  decide: (
    id: string,
    runId: string,
    req: DecideFindingsRequest,
  ): PrReviewAction => ({
    id,
    path: `/${enc(id)}/runs/${enc(runId)}/decisions`,
    method: "POST",
    body: req,
  }),
  postPreview: (id: string, req: PostReviewRequest): PrReviewAction => ({
    id,
    path: `/${enc(id)}/post-preview`,
    method: "POST",
    body: req,
  }),
  post: (id: string, req: PostReviewRequest): PrReviewAction => ({
    id,
    path: `/${enc(id)}/post`,
    method: "POST",
    body: req,
  }),
};

const SYNC_MS = 15_000;
let lastSync = Number.NEGATIVE_INFINITY;

/**
 * Ask the server to poll GitHub now, at most once in 15 s, so a merged or closed pull request leaves the list.
 *
 * @remarks Each poll is one GitHub search, so a pass of Keep presses must not push the poller into its rate
 * limit backoff. A refused poll only waits for the next scheduled one.
 */
export function syncGithub(now = Date.now()): boolean {
  if (now - lastSync < SYNC_MS) return false;
  lastSync = now;
  void pollSource("github").catch(() => {});
  return true;
}

export function useGithubSyncOnFocus(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    return focusManager.subscribe((focused) => {
      if (focused) syncGithub();
    });
  }, [enabled]);
}

const CLONE_REFUSALS = new Set([
  "no-local-clone",
  "clone-choice-needed",
  "unknown-clone",
  "unknown-extra-repo",
]);

/**
 * Sync after a review action, and on `pr-not-open` read the session and the detail again at once.
 *
 * @remarks The server stops the session when it refuses with `pr-not-open`, and the session query polls
 * only while a run is active, so without this the screen keeps a live session. A clone refusal reads the
 * clone list again, because a folder changed since the briefing read it.
 */
async function afterReviewAction(
  client: ReturnType<typeof useQueryClient>,
  result: ProviderResult<object> | undefined,
): Promise<void> {
  syncGithub();
  if (result?.ok === false && CLONE_REFUSALS.has(result.error)) {
    await client.invalidateQueries({ queryKey: prReviewKeys.allClones });
    return;
  }
  if (result?.ok !== false || result.error !== "pr-not-open") return;
  await Promise.all([
    client.invalidateQueries({ queryKey: prReviewKeys.all }),
    client.invalidateQueries({ queryKey: pullRequestsKeys.all }),
  ]);
}

/**
 * Drop the cached chat of a review after a start or a stop.
 *
 * @remarks A new session reuses the transcript key and the transcript never goes stale, so without this the
 * chat shows the conversation of the stopped session. The stream status stays, since a stopped session no
 * longer polls it and it holds the unsent text.
 */
export function dropReviewChat(
  client: QueryClient,
  action: PrReviewAction,
): void {
  if (action.freshChat)
    client.removeQueries({
      queryKey: [...chatOwnerKey({ reviewId: action.id }), "transcript"],
    });
}

export const prReviewSessionMutationOptions = {
  mutationFn: (action: PrReviewAction) =>
    sendPrReview<PrReviewSession>(action.path, action.method, action.body),
};

/**
 * Run a review action that answers the session, write it into the cache, then refetch the list.
 *
 * @remarks Start, run again, stop, cap, dismiss and comment answer the session, so the detail pane shows
 * the new state without waiting for the next poll.
 */
export function usePrReviewSessionMutation() {
  const client = useQueryClient();
  return useMutation({
    ...prReviewSessionMutationOptions,
    onSuccess: async (result, action) => {
      if (!result.ok) return;
      dropReviewChat(client, action);
      client.setQueryData(prReviewKeys.session(action.id), result.data);
      await client.invalidateQueries({ queryKey: prReviewKeys.list });
    },
    onSettled: (result) => afterReviewAction(client, result),
  });
}

/** Run a review action that answers no session (recheck, post preview, post), then refetch the reviews. */
export function usePrReviewCallMutation<T>() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: PrReviewAction) =>
      sendPrReview<T>(action.path, action.method, action.body),
    onSuccess: async (result, action) => {
      if (!result.ok) return;
      if (action.pollsAfter) pollAfterRecheck(action.id);
      await client.invalidateQueries({ queryKey: prReviewKeys.all });
    },
    onSettled: (result) => afterReviewAction(client, result),
  });
}

/** The review answer carries the account and the pending account, and the model state depends on the account, so both read again after the call settles, also after a refusal. */
export function moveReviewAccountMutationOptions(client: QueryClient) {
  return {
    mutationFn: (vars: { id: string; accountId: string }) =>
      moveReviewAccount(vars.id, vars.accountId),
    onSettled: (
      _result: unknown,
      _error: unknown,
      vars: { id: string; accountId: string },
    ) =>
      Promise.all([
        client.invalidateQueries({ queryKey: prReviewKeys.session(vars.id) }),
        client.invalidateQueries({
          queryKey: modelKeys.card({ reviewId: vars.id }),
        }),
      ]),
  };
}

export function useMoveReviewAccountMutation() {
  const client = useQueryClient();
  return useMutation(moveReviewAccountMutationOptions(client));
}

export interface MergeTarget {
  owner: string;
  repo: string;
  number: number;
  sha: string;
}

/** Squash merge a pull request, then read the detail and the reviews again so the merged state shows. */
export function useMergePullRequestMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (t: MergeTarget) =>
      mergePullRequest(t.owner, t.repo, t.number, t.sha),
    onSettled: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: pullRequestsKeys.all }),
        client.invalidateQueries({ queryKey: prReviewKeys.all }),
      ]);
    },
  });
}
