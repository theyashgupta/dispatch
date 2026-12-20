import { mergeBlockReason } from "../../../shared/pr-merge.js";
import { prReviewSessionId } from "../../../shared/pr-review.js";
import { prKey } from "../../../shared/pr-rows.js";
import { pollNow } from "../../adapters/poller.js";
import { fetchPrState, mergePr } from "../../adapters/source-gateway.js";
import { boardRepository } from "../../store/board-repository.js";
import { readReviewSession } from "../../store/review.store.js";
import { ConflictError } from "../../shared/errors/index.js";
import { githubToken } from "./github.js";
import { holdReviewLocks, stopReview } from "./pr-review-session.js";

export const prMergeTools = {
  prState: async (owner: string, repo: string, number: number) =>
    fetchPrState(await githubToken(), owner, repo, number),
  merge: async (owner: string, repo: string, number: number, sha: string) =>
    mergePr(await githubToken(), owner, repo, number, sha),
  session: readReviewSession,
  stopReview,
  resolveItem: (owner: string, repo: string, number: number) =>
    boardRepository.resolveItem(prKey(owner, repo, number), "merged"),
  pollNow: () => pollNow("github"),
};

/** Log a cleanup step that failed after the merge, which must not fail the merge itself. */
function warn(err: unknown): void {
  console.warn(`[pr-merge] after merge: ${(err as Error).message}`);
}

/**
 * Squash merge a pull request at the head the user confirmed, then stop its review and take its row off the list.
 *
 * @remarks The server reads the pull request again and refuses a merge GitHub reports as blocked,
 * so an admin token never merges past the branch rules. The head check runs here and again on
 * GitHub through `sha`.
 */
async function mergeHeld(
  owner: string,
  repo: string,
  number: number,
  sha: string,
): Promise<void> {
  const pr = await prMergeTools.prState(owner, repo, number);
  if (pr.state !== "open") {
    throw new ConflictError("pr-not-open", {
      message: `The pull request is ${pr.state}.`,
    });
  }
  if (pr.headSha !== sha) {
    throw new ConflictError("head-moved", {
      message:
        "The pull request has new commits since you opened the merge. Read them first.",
    });
  }
  const reason = mergeBlockReason(pr.mergeableState);
  if (reason) throw new ConflictError("merge-blocked", { message: reason });
  await prMergeTools.merge(owner, repo, number, sha);
  const session = await prMergeTools
    .session(prReviewSessionId(owner, repo, number))
    .catch((err: unknown) => {
      warn(err);
      return null;
    });
  if (session && session.state !== "stopped") {
    await prMergeTools.stopReview(session.id, "merged").catch(warn);
  }
  await prMergeTools.resolveItem(owner, repo, number).catch(warn);
  prMergeTools.pollNow();
}

const merging = new Map<string, { sha: string; promise: Promise<void> }>();

/**
 * Squash merge a pull request once, however many requests ask for it at the same time.
 *
 * @remarks A second request for the same pull request and head while a merge runs joins that merge,
 * so a double click or a second tab sends one merge to GitHub. A request for another head gets the
 * review lock refusal instead.
 */
export function squashMerge(
  owner: string,
  repo: string,
  number: number,
  sha: string,
): Promise<void> {
  const key = prKey(owner, repo, number);
  const running = merging.get(key);
  if (running?.sha === sha) return running.promise;
  const promise: Promise<void> = holdReviewLocks(
    prReviewSessionId(owner, repo, number),
    () => mergeHeld(owner, repo, number, sha),
  ).finally(() => {
    if (merging.get(key)?.promise === promise) merging.delete(key);
  });
  if (!running) merging.set(key, { sha, promise });
  return promise;
}
