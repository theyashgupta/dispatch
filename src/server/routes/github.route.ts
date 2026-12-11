import { Router } from "express";
import { z } from "zod";
import {
  GitHubAuthError,
  GitHubRequestError,
  GitHubSsoError,
  SourceRateLimited,
} from "../adapters/source-gateway.js";
import { githubReposReader } from "../services/orchestration/github-repos.js";
import { squashMerge } from "../services/orchestration/pr-merge.js";
import { settleReviewOnPrState } from "../services/orchestration/pr-review-session.js";
import {
  getPullRequest,
  GithubNotConnected,
} from "../services/orchestration/github.js";
import {
  ConflictError,
  HttpError,
  NotFoundError,
  UpstreamError,
} from "../services/domain/errors.js";
import { httpErrorHandler } from "./error-handler.js";
import { targetSchema } from "./github-schemas.js";
import { parseOrThrow } from "./parse-input.js";

/**
 * Pull request detail for the Pull Requests page.
 *
 * @remarks Every path segment is validated before any GitHub call. Errors answer an error kind and,
 * only for GitHub's refusals, GitHub's own message text; never the token or a raw provider body.
 */
export const githubRouter = Router();

/** Map a GitHub failure to the typed error that carries its status and error kind. */
export function toHttpError(err: unknown): HttpError {
  if (err instanceof GithubNotConnected)
    return new HttpError(401, "no-credential");
  if (err instanceof GitHubAuthError) return new HttpError(401, "rejected");
  if (err instanceof GitHubSsoError) {
    return new HttpError(
      403,
      "sso-required",
      err.ssoUrl ? { ssoUrl: err.ssoUrl } : undefined,
    );
  }
  if (err instanceof SourceRateLimited)
    return new HttpError(429, "rate-limited");
  if (err instanceof GitHubRequestError && err.status === 404) {
    return new NotFoundError("not-found");
  }
  const message =
    err instanceof GitHubRequestError && err.providerMessage
      ? { message: err.providerMessage }
      : undefined;
  if (
    err instanceof GitHubRequestError &&
    (err.status === 405 || err.status === 409)
  ) {
    return new ConflictError("not-mergeable", message);
  }
  if (
    err instanceof GitHubRequestError &&
    (err.status === 403 || err.status === 422)
  ) {
    return new HttpError(err.status, "refused", message);
  }
  return new UpstreamError("unreachable");
}

githubRouter.get("/github/repos", async (_req, res) => {
  res.status(200).json({ repos: await githubReposReader() });
});

githubRouter.get("/github/pr/:owner/:repo/:number", async (req, res) => {
  const pr = parseOrThrow(targetSchema, req.params);
  const detail = await getPullRequest(pr.owner, pr.repo, pr.number).catch(
    (err: unknown) => {
      throw toHttpError(err);
    },
  );
  void settleReviewOnPrState(pr.owner, pr.repo, pr.number, detail.state).catch(
    (err: unknown) => {
      console.warn(
        `[pr-review] stop on read failed: ${(err as Error).message}`,
      );
    },
  );
  res.status(200).json(detail);
});

const mergeSchema = z.strictObject(
  { sha: z.string("invalid merge").regex(/^[0-9a-f]{40}$/, "invalid merge") },
  "invalid merge",
);

githubRouter.post("/github/pr/:owner/:repo/:number/merge", async (req, res) => {
  const pr = parseOrThrow(targetSchema, req.params);
  const { sha } = parseOrThrow(mergeSchema, req.body);
  try {
    await squashMerge(pr.owner, pr.repo, pr.number, sha);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err instanceof GitHubRequestError && err.providerMessage) {
      throw new ConflictError("merge-refused", {
        message: err.providerMessage,
      });
    }
    throw toHttpError(err);
  }
  res.status(200).json({ merged: true });
});

githubRouter.use(httpErrorHandler);
