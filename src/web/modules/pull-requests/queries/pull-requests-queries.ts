import {
  keepPreviousData,
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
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
  getReviewPlaybooks,
  listPrReviews,
  sendPrReview,
} from "./pull-requests-api.js";
import {
  anyRunActive,
  isRunActive,
  lastRun,
} from "@/modules/pull-requests/domain/pr-review";

const POLL_MS = 2_000;

export const pullRequestsKeys = {
  all: ["pull-requests"] as const,
  repos: ["pull-requests", "repos"] as const,
  detail: (owner: string, repo: string, number: number) =>
    ["pull-requests", owner, repo, number] as const,
};

export const prReviewKeys = {
  all: ["pr-reviews"] as const,
  list: ["pr-reviews", "list"] as const,
  session: (id: string) => ["pr-reviews", "session", id] as const,
  terminal: (id: string) => ["pr-review-terminal", id] as const,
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
};

/** Build the query options that read one pull request detail, refetched on mount once the data is 2 s old. */
export function pullRequestQueryOptions(
  owner: string,
  repo: string,
  number: number,
) {
  return queryOptions({
    queryKey: pullRequestsKeys.detail(owner, repo, number),
    queryFn: () => getPullRequest(owner, repo, number),
    staleTime: 2_000,
  });
}

/** Subscribe a container to one pull request detail. */
export function usePullRequestQuery(
  owner: string,
  repo: string,
  number: number,
) {
  return useQuery(pullRequestQueryOptions(owner, repo, number));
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

/** Build the query options that list the review sessions, polled every 2 s while a run is active. */
export function prReviewsQueryOptions() {
  return queryOptions({
    queryKey: prReviewKeys.list,
    queryFn: listPrReviews,
    refetchInterval: (query) =>
      anyRunActive(query.state.data) ? POLL_MS : false,
  });
}

/** Read the review sessions list. */
export function usePrReviewsQuery() {
  return useQuery(prReviewsQueryOptions());
}

/** Build the query options that read one review session, polled every 2 s while its last run is starting or running. */
export function prReviewQueryOptions(id: string) {
  return queryOptions({
    queryKey: prReviewKeys.session(id),
    queryFn: () => getPrReview(id),
    refetchInterval: (query) =>
      isRunActive(lastRun(query.state.data)) ? POLL_MS : false,
  });
}

/** Read one review session; null when the pull request has no review yet. */
export function usePrReviewQuery(id: string) {
  return useQuery(prReviewQueryOptions(id));
}

/**
 * Build the query options that read the code of each finding of one run.
 *
 * @remarks The key sits outside `pr-reviews`, so a decision does not ask GitHub for the diff again. It holds the finding ids and the latest head, so a finding that arrives during the run, or a new commit, reads the codes again.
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

/** Read the code of each finding of one run, once the run has findings. */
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

/**
 * Build the query options that ensure the ttyd of a review session and read its terminal path.
 *
 * @remarks Every mount asks again, because the server starts a new ttyd when the old one is gone.
 */
export function prReviewTerminalQueryOptions(id: string) {
  return queryOptions({
    queryKey: prReviewKeys.terminal(id),
    queryFn: async () => {
      const result = await sendPrReview<{ path: string }>(
        `/${encodeURIComponent(id)}/terminal`,
        "POST",
      );
      if (!result.ok) throw new Error(result.message ?? result.error);
      return result.data.path;
    },
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: false,
  });
}

/** Read the terminal path of a review session once `enabled` is true. */
export function usePrReviewTerminalQuery(id: string, enabled: boolean) {
  return useQuery({ ...prReviewTerminalQueryOptions(id), enabled });
}

/** Build the query options that read the review playbooks for a colleague's or an own pull request. */
export function reviewPlaybooksQueryOptions(review: "colleague" | "own") {
  return queryOptions({
    queryKey: prReviewKeys.playbooks(review),
    queryFn: () => getReviewPlaybooks(review),
  });
}

/** Read the review playbooks for a colleague's or an own pull request. */
export function useReviewPlaybooksQuery(review: "colleague" | "own") {
  return useQuery(reviewPlaybooksQueryOptions(review));
}

export interface PrReviewAction {
  id: string;
  path: string;
  method: "POST" | "PUT";
  body?: unknown;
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
  start: (req: StartReviewRequest): PrReviewAction => ({
    id: prReviewSessionId(req.owner, req.repo, req.number),
    path: "",
    method: "POST",
    body: req,
  }),
  runAgain: (id: string): PrReviewAction => ({
    id,
    path: `/${enc(id)}/run-again`,
    method: "POST",
  }),
  stop: (id: string): PrReviewAction => ({
    id,
    path: `/${enc(id)}/stop`,
    method: "POST",
  }),
  cap: (id: string, capUsd: number): PrReviewAction => ({
    id,
    path: `/${enc(id)}/cap`,
    method: "POST",
    body: { capUsd },
  }),
  ask: (ref: FindingRef): PrReviewAction => ({
    id: ref.id,
    path: findingPath(ref, "ask"),
    method: "POST",
  }),
  recheck: (ref: FindingRef): PrReviewAction => ({
    id: ref.id,
    path: findingPath(ref, "recheck"),
    method: "POST",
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

export const prReviewSessionMutationOptions = {
  mutationFn: (action: PrReviewAction) =>
    sendPrReview<PrReviewSession>(action.path, action.method, action.body),
};

/**
 * Run a review action that answers the session, write it into the cache, then refetch the list.
 *
 * @remarks Start, run again, stop, cap, dismiss and comment answer the session, so the detail pane
 * shows the new state without waiting for the next poll. A stopped session drops its terminal
 * path, so a restart asks the server for a new ttyd.
 */
export function usePrReviewSessionMutation() {
  const client = useQueryClient();
  return useMutation({
    ...prReviewSessionMutationOptions,
    onSuccess: async (result, action) => {
      if (!result.ok) return;
      client.setQueryData(prReviewKeys.session(action.id), result.data);
      if (result.data.state === "stopped") {
        client.removeQueries({ queryKey: prReviewKeys.terminal(action.id) });
      }
      await client.invalidateQueries({ queryKey: prReviewKeys.list });
    },
  });
}

/** Run a review action that answers no session (ask, recheck, post preview, post), then refetch the reviews. */
export function usePrReviewCallMutation<T>() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (action: PrReviewAction) =>
      sendPrReview<T>(action.path, action.method, action.body),
    onSuccess: async (result) => {
      if (result.ok)
        await client.invalidateQueries({ queryKey: prReviewKeys.all });
    },
  });
}
