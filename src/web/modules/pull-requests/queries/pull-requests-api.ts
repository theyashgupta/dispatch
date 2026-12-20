import type {
  PlaybookPickerResponse,
  PrDetail,
} from "../../../../shared/types.js";
import type {
  FindingCodes,
  PrReviewSession,
  ReviewClones,
} from "../../../../shared/pr-review.js";
import type { MoveSessionAccountResult } from "../../../../shared/session-account-view.js";
import { http, httpError } from "@/lib/http";
import {
  providerFailure,
  providerFetch,
  type ProviderResult,
} from "@/queries/provider-api";

const REVIEWS = "/api/pr-reviews";

const CLONES = "/api/pr-review-clones";

function prPath(owner: string, repo: string, number: number): string {
  return `/api/github/pr/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${number}`;
}

/** Read one pull request's detail: GET /api/github/pr/:owner/:repo/:number. */
export async function getPullRequest(
  owner: string,
  repo: string,
  number: number,
): Promise<ProviderResult<{ detail: PrDetail }>> {
  const result = await providerFetch<PrDetail>(prPath(owner, repo, number));
  if (!result?.ok) return providerFailure(result);
  return { ok: true, detail: result.data };
}

/** Squash merge one pull request at the confirmed head: POST /api/github/pr/:owner/:repo/:number/merge. */
export async function mergePullRequest(
  owner: string,
  repo: string,
  number: number,
  sha: string,
): Promise<ProviderResult<object>> {
  const result = await providerFetch<unknown>(
    `${prPath(owner, repo, number)}/merge`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sha }),
    },
  );
  if (!result?.ok) return providerFailure(result);
  return { ok: true };
}

export async function getGithubRepos(): Promise<
  ProviderResult<{ repos: string[] }>
> {
  const result = await providerFetch<{ repos: string[] }>("/api/github/repos");
  if (!result?.ok) return providerFailure(result);
  return { ok: true, repos: result.data.repos };
}

/** List every pull request review session: GET /api/pr-reviews. Throws on any non-2xx. */
export async function listPrReviews(): Promise<PrReviewSession[]> {
  const result = await http<PrReviewSession[]>(REVIEWS);
  if (!result.ok) throw httpError("listPrReviews", result);
  return result.data;
}

/**
 * Read one review session: GET /api/pr-reviews/:id.
 *
 * @remarks A 404 means the pull request has no review yet, so it resolves null instead of throwing.
 */
export async function getPrReview(id: string): Promise<PrReviewSession | null> {
  const result = await http<PrReviewSession>(
    `${REVIEWS}/${encodeURIComponent(id)}`,
  );
  if (result.ok) return result.data;
  if (result.status === 404) return null;
  throw httpError("getPrReview", result);
}

/** Read the code of each finding of one run: GET /api/pr-reviews/:id/runs/:runId/codes. Throws on any non-2xx. */
export async function getFindingCodes(
  id: string,
  runId: string,
): Promise<FindingCodes> {
  const result = await http<FindingCodes>(
    `${REVIEWS}/${encodeURIComponent(id)}/runs/${encodeURIComponent(runId)}/codes`,
  );
  if (!result.ok) throw httpError("getFindingCodes", result);
  return result.data;
}

/** Read the review playbooks for a colleague's or an own pull request: GET /api/playbooks/picker?review=. */
export async function getReviewPlaybooks(
  review: "colleague" | "own",
): Promise<PlaybookPickerResponse> {
  const result = await http<PlaybookPickerResponse>(
    `/api/playbooks/picker?review=${review}`,
  );
  if (!result.ok) throw httpError("getReviewPlaybooks", result);
  return result.data;
}

/**
 * Send one review action under /api/pr-reviews and return its body, or the typed failure.
 *
 * @remarks A refused post (409 head moved or PR not open) resolves a failure with the server message.
 */
export async function sendPrReview<T>(
  path: string,
  method: "POST" | "PUT",
  body?: unknown,
): Promise<ProviderResult<{ data: T }>> {
  const result = await providerFetch<T>(`${REVIEWS}${path}`, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  if (!result?.ok) return providerFailure(result);
  return { ok: true, data: result.data };
}

const MOVE_MESSAGES: Record<string, string> = {
  "not-found": "That review or account no longer exists.",
  "no-session": "This review has no session to move.",
  "review-busy":
    "The review is busy. Try again when the start, run or merge ends.",
  account: "That account can't run. Pick another account.",
  "account-unknown":
    "Dispatch no longer knows this account. Pick another account.",
  "account-folder-missing":
    "This account's folder is missing. Sign in again in Settings, Accounts, or pick another account.",
  "account-signed-out":
    "This account is signed out. Sign in again in Settings, Accounts, or pick another account.",
  unconfirmed: "Dispatch did not confirm the account change. Reload to check.",
};

const MOVE_OUTCOMES = ["moved", "same", "queued"] as const;

/**
 * Give the text of a refused account move.
 *
 * @remarks The server message comes first because it names the account; the local copy covers a refusal without one.
 */
function moveRefusal(error: string, body?: unknown): MoveSessionAccountResult {
  const message =
    typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
      ? body.message
      : null;
  return {
    ok: false,
    error,
    message: message ?? MOVE_MESSAGES[error] ?? "Couldn't move the review.",
  };
}

/**
 * Move a review's session onto an account: POST /api/pr-reviews/:id/account.
 *
 * @remarks A refusal, or a 2xx with an outcome this client does not know, resolves `{ ok: false, error, message }` and never throws, so an unknown answer never reads as a move.
 */
export async function moveReviewAccount(
  id: string,
  accountId: string,
): Promise<MoveSessionAccountResult> {
  const result = await http<{ outcome?: string } | null>(
    `${REVIEWS}/${encodeURIComponent(id)}/account`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    },
  );
  if (!result.ok) {
    if (result.status === 404) return moveRefusal("not-found");
    return moveRefusal(result.error ?? "failed", result.body);
  }
  const outcome = MOVE_OUTCOMES.find((known) => known === result.data?.outcome);
  return outcome === undefined
    ? moveRefusal("unconfirmed")
    : { ok: true, outcome };
}

/** List the local clones of a repository and the kept choice: GET /api/pr-review-clones?owner=&repo=. Throws on any non-2xx. */
export async function getReviewClones(
  owner: string,
  repo: string,
): Promise<ReviewClones> {
  const result = await http<ReviewClones>(
    `${CLONES}?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`,
  );
  if (!result.ok) throw httpError("getReviewClones", result);
  return result.data;
}
