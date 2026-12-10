import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import {
  connectReviewClone,
  getReviewClones,
  getGithubRepos,
  getPrReview,
  getPullRequest,
  getReviewPlaybooks,
  listPrReviews,
  mergePullRequest,
  sendPrReview,
} from "./pull-requests-api.js";
import {
  connectCloneMutationOptions,
  reviewClonesQueryOptions,
  githubReposQueryOptions,
  prReviewActions,
  prReviewKeys,
  prReviewCodesQueryOptions,
  prReviewQueryOptions,
  prReviewSessionMutationOptions,
  prReviewsQueryOptions,
  pullRequestQueryOptions,
  pullRequestsKeys,
  reviewPlaybooksQueryOptions,
  syncGithub,
} from "./pull-requests-queries.js";

const realFetch = globalThis.fetch;
const calls: { url: string; init?: RequestInit }[] = [];

function reply(status: number, body: unknown, statusText = ""): void {
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url:
        typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
      init,
    });
    const text = typeof body === "string" ? body : JSON.stringify(body);
    return Promise.resolve(
      new Response(status === 204 ? null : text, { status, statusText }),
    );
  };
}

function reject(): void {
  globalThis.fetch = () => Promise.reject(new TypeError("network down"));
}

function newClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

function sessionWith(status: ReviewRun["status"] | null): PrReviewSession {
  return {
    runs: status === null ? [] : [{ status } as ReviewRun],
  } as unknown as PrReviewSession;
}

type Interval = (query: { state: { data: unknown } }) => number | false;

function intervalOf(options: { refetchInterval?: unknown }): Interval {
  return options.refetchInterval as Interval;
}

test("pullRequestQueryOptions rereads on mount once the data is 2 s old", () => {
  assert.equal(pullRequestQueryOptions("o", "r", 7).staleTime, 2_000);
});

test("pullRequestsKeys has the documented shape", () => {
  assert.deepEqual(pullRequestsKeys.all, ["pull-requests"]);
  assert.deepEqual(pullRequestsKeys.detail("o", "r", 7), [
    "pull-requests",
    "o",
    "r",
    7,
  ]);
});

test("pullRequestQueryOptions reads again every 5 s while GitHub checks the merge, for 12 reads at most", () => {
  const interval = pullRequestQueryOptions("o", "r", 7).refetchInterval as (
    query: unknown,
  ) => number | false;
  const read = (mergeableState: string | null, dataUpdateCount: number) =>
    interval({
      state: {
        dataUpdateCount,
        data: {
          ok: true,
          detail: {
            merge: { mergeableState, canMerge: true, squashAllowed: true },
          },
        },
      },
    });
  assert.equal(read(null, 1), 5_000);
  assert.equal(read("unknown", 11), 5_000);
  assert.equal(read("unknown", 12), false);
  assert.equal(read("clean", 1), false);
});

test("pullRequestQueryOptions keys on the pull request and requests its detail", async () => {
  const options = pullRequestQueryOptions("o w", "r", 7);
  assert.deepEqual(options.queryKey, ["pull-requests", "o w", "r", 7]);
  reply(200, { title: "T" });
  assert.deepEqual(await newClient().fetchQuery(options), {
    ok: true,
    detail: { title: "T" },
  });
  assert.equal(calls[0]?.url, "/api/github/pr/o%20w/r/7");
});

test("mergePullRequest posts the head the user confirmed and carries GitHub's refusal", async () => {
  reply(200, {});
  assert.deepEqual(await mergePullRequest("o", "r", 7, "a".repeat(40)), {
    ok: true,
  });
  assert.equal(calls[0]?.url, "/api/github/pr/o/r/7/merge");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.deepEqual(JSON.parse(calls[0]?.init?.body as string), {
    sha: "a".repeat(40),
  });
  reply(409, { error: "merge-refused", message: "Head branch was modified." });
  assert.deepEqual(await mergePullRequest("o", "r", 7, "a".repeat(40)), {
    ok: false,
    error: "merge-refused",
    message: "Head branch was modified.",
  });
});

test("getPullRequest carries the error, message and sso url of a failure body", async () => {
  reply(403, { error: "sso-required", message: "m", ssoUrl: "https://sso" });
  assert.deepEqual(await getPullRequest("o", "r", 7), {
    ok: false,
    error: "sso-required",
    message: "m",
    ssoUrl: "https://sso",
  });
});

test("getPullRequest returns the unreachable failure shape when the network fails", async () => {
  reject();
  assert.deepEqual(await getPullRequest("o", "r", 7), {
    ok: false,
    error: "unreachable",
  });
});

test("getGithubRepos reads the repository list", async () => {
  reply(200, { repos: ["acme/api", "acme/web"] });
  assert.deepEqual(await getGithubRepos(), {
    ok: true,
    repos: ["acme/api", "acme/web"],
  });
  assert.equal(calls[0]?.url, "/api/github/repos");
});

test("githubReposQueryOptions keys the repository list under the module", () => {
  assert.deepEqual(githubReposQueryOptions().queryKey, [
    "pull-requests",
    "repos",
  ]);
});

test("listPrReviews reads GET /api/pr-reviews and throws on a failure", async () => {
  reply(200, [{ id: "a" }]);
  assert.deepEqual(await listPrReviews(), [{ id: "a" }]);
  assert.equal(calls[0]?.url, "/api/pr-reviews");
  reply(500, {});
  await assert.rejects(listPrReviews());
});

test("getPrReview reads one session, a 404 is no session, another failure throws", async () => {
  reply(200, { id: "o__r__7" });
  assert.deepEqual(await getPrReview("o__r__7"), { id: "o__r__7" });
  assert.equal(calls[0]?.url, "/api/pr-reviews/o__r__7");
  reply(404, { error: "not-found" });
  assert.equal(await getPrReview("o__r__7"), null);
  reply(500, {});
  await assert.rejects(getPrReview("o__r__7"));
});

test("the codes query reads one run's codes under its own key and throws on a failure", async () => {
  const options = prReviewCodesQueryOptions("o__r__7", "run 1", ["f1"], "h1");
  assert.deepEqual(options.queryKey, [
    "pr-review-codes",
    "o__r__7",
    "run 1",
    "f1",
    "h1",
  ]);
  assert.deepEqual(
    options.queryKey.slice(0, 3),
    prReviewKeys.codes("o__r__7", "run 1"),
  );
  reply(200, { headSha: "a", headMatches: true, codes: {} });
  assert.deepEqual(await newClient().fetchQuery(options), {
    headSha: "a",
    headMatches: true,
    codes: {},
  });
  assert.equal(calls[0]?.url, "/api/pr-reviews/o__r__7/runs/run%201/codes");
  reply(500, {});
  await assert.rejects(
    newClient().fetchQuery(
      prReviewCodesQueryOptions("o__r__7", "r2", ["f1"], "h1"),
    ),
  );
});

test("a finding that arrives during the run, or a new head, reads the codes again", async () => {
  const client = newClient();
  reply(200, { headSha: "a", headMatches: true, codes: {} });
  await client.fetchQuery(
    prReviewCodesQueryOptions("o__r__7", "r1", ["f1"], "h1"),
  );
  await client.fetchQuery(
    prReviewCodesQueryOptions("o__r__7", "r1", ["f1"], "h1"),
  );
  assert.equal(calls.length, 1);
  await client.fetchQuery(
    prReviewCodesQueryOptions("o__r__7", "r1", ["f1", "f2"], "h1"),
  );
  assert.equal(calls.length, 2);
  await client.fetchQuery(
    prReviewCodesQueryOptions("o__r__7", "r1", ["f1", "f2"], "h2"),
  );
  assert.equal(calls.length, 3);
});

test("getReviewPlaybooks asks the picker for one review case", async () => {
  reply(200, { valid: [], invalid: [], lastUsed: null });
  await getReviewPlaybooks("own");
  assert.equal(calls[0]?.url, "/api/playbooks/picker?review=own");
  assert.deepEqual(reviewPlaybooksQueryOptions("colleague").queryKey, [
    "pr-review-playbooks",
    "colleague",
  ]);
});

test("sendPrReview sends a JSON body and resolves the answer", async () => {
  reply(201, { id: "s" });
  assert.deepEqual(await sendPrReview("", "POST", { a: 1 }), {
    ok: true,
    data: { id: "s" },
  });
  assert.equal(calls[0]?.url, "/api/pr-reviews");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ a: 1 }));
});

test("sendPrReview without a body sends none and reads a 204", async () => {
  reply(204, null);
  assert.deepEqual(await sendPrReview("/x/ask", "POST"), {
    ok: true,
    data: null,
  });
  assert.equal(calls[0]?.init?.body, undefined);
});

test("sendPrReview carries the message of a refused post", async () => {
  reply(409, { error: "conflict", message: "The head moved to b2c3d4e." });
  assert.deepEqual(await sendPrReview("/x/post", "POST", {}), {
    ok: false,
    error: "conflict",
    message: "The head moved to b2c3d4e.",
  });
});

test("each review action names the contract path, method and body", () => {
  const ref = { id: "o__r__7", runId: "run 1", findingId: "f1" };
  const req = {
    owner: "o",
    repo: "r",
    number: 7,
    playbook: "P",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  };
  const post = { runId: "run 1", findingIds: ["f1"] };
  assert.deepEqual(
    [
      prReviewActions.start(req),
      prReviewActions.runAgain("o__r__7"),
      prReviewActions.stop("o__r__7"),
      prReviewActions.cap("o__r__7", 5),
      prReviewActions.recheck(ref),
      prReviewActions.dismiss(ref, true),
      prReviewActions.comment(ref, "text"),
      prReviewActions.decide("o__r__7", "run 1", {
        findingIds: ["f1"],
        decision: "keep",
      }),
      prReviewActions.postPreview("o__r__7", post),
      prReviewActions.post("o__r__7", post),
    ].map((a) => [a.id, a.method, a.path, a.body]),
    [
      ["o__r__7", "POST", "", req],
      ["o__r__7", "POST", "/o__r__7/run-again", undefined],
      ["o__r__7", "POST", "/o__r__7/stop", undefined],
      ["o__r__7", "POST", "/o__r__7/cap", { capUsd: 5 }],
      [
        "o__r__7",
        "POST",
        "/o__r__7/runs/run%201/findings/f1/recheck",
        undefined,
      ],
      [
        "o__r__7",
        "POST",
        "/o__r__7/runs/run%201/findings/f1/dismiss",
        { dismissed: true },
      ],
      [
        "o__r__7",
        "PUT",
        "/o__r__7/runs/run%201/findings/f1/comment",
        { comment: "text" },
      ],
      [
        "o__r__7",
        "POST",
        "/o__r__7/runs/run%201/decisions",
        { findingIds: ["f1"], decision: "keep" },
      ],
      ["o__r__7", "POST", "/o__r__7/post-preview", post],
      ["o__r__7", "POST", "/o__r__7/post", post],
    ],
  );
});

test("the session mutation sends the action to the API", async () => {
  reply(200, { id: "o__r__7" });
  assert.deepEqual(
    await prReviewSessionMutationOptions.mutationFn(
      prReviewActions.cap("o__r__7", 5),
    ),
    { ok: true, data: { id: "o__r__7" } },
  );
  assert.equal(calls[0]?.url, "/api/pr-reviews/o__r__7/cap");
});

test("the session query polls every 2 s only while its last run is starting, running or waiting", () => {
  const interval = intervalOf(prReviewQueryOptions("o__r__7"));
  assert.deepEqual(prReviewQueryOptions("o__r__7").queryKey, [
    "pr-reviews",
    "session",
    "o__r__7",
  ]);
  assert.equal(interval({ state: { data: undefined } }), false);
  assert.equal(interval({ state: { data: null } }), false);
  assert.equal(interval({ state: { data: sessionWith(null) } }), false);
  assert.equal(interval({ state: { data: sessionWith("starting") } }), 2_000);
  assert.equal(interval({ state: { data: sessionWith("running") } }), 2_000);
  assert.equal(interval({ state: { data: sessionWith("waiting") } }), 2_000);
  assert.equal(interval({ state: { data: sessionWith("capped") } }), false);
  assert.equal(interval({ state: { data: sessionWith("done") } }), false);
});

test("the list query polls while any session has an active run", () => {
  const interval = intervalOf(prReviewsQueryOptions());
  assert.equal(interval({ state: { data: undefined } }), false);
  assert.equal(
    interval({
      state: { data: [sessionWith("done"), sessionWith("running")] },
    }),
    2_000,
  );
});

test("the review keys sit under one root so a refetch of all reaches list and session", () => {
  assert.deepEqual(prReviewKeys.list.slice(0, 1), prReviewKeys.all);
  assert.deepEqual(prReviewKeys.session("x").slice(0, 1), prReviewKeys.all);
});

test("syncGithub polls the GitHub source at most once in 15 s and swallows a refusal", async () => {
  reply(409, { error: "disabled" });
  const t = 1_000_000_000;
  assert.equal(syncGithub(t), true);
  assert.equal(syncGithub(t + 14_999), false);
  assert.equal(syncGithub(t + 15_000), true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    calls.map((c) => [c.url, c.init?.method]),
    [
      ["/api/sources/github/poll", "POST"],
      ["/api/sources/github/poll", "POST"],
    ],
  );
});

test("getReviewClones reads the clone list of one repository and throws on a failure", async () => {
  const body = {
    clones: [{ path: "/w/app", boardKey: "LOCAL" }],
    selected: null,
  };
  reply(200, body);
  assert.deepEqual(await getReviewClones("acme corp", "app"), body);
  assert.equal(
    calls[0]?.url,
    "/api/pr-review-clones?owner=acme%20corp&repo=app",
  );
  reply(500, {});
  await assert.rejects(getReviewClones("o", "r"));
});

test("reviewClonesQueryOptions keys the clones per repository outside the review sessions", () => {
  assert.deepEqual(reviewClonesQueryOptions("o", "r").queryKey, [
    "pr-review-clones",
    "o",
    "r",
  ]);
  assert.notEqual(
    reviewClonesQueryOptions("o", "r").queryKey[0],
    prReviewKeys.all[0],
  );
});

test("connectReviewClone puts the path and carries the refusal message", async () => {
  const body = {
    clones: [{ path: "/w/app", boardKey: "LOCAL" }],
    selected: "/w/app",
  };
  reply(200, body);
  const req = { owner: "o", repo: "r", path: "/w/app" };
  assert.deepEqual(await connectReviewClone(req), { ok: true, clones: body });
  assert.equal(calls[0]?.url, "/api/pr-review-clones");
  assert.equal(calls[0]?.init?.method, "PUT");
  assert.deepEqual(JSON.parse(calls[0]?.init?.body as string), req);
  reply(400, {
    error: "clone-not-this-repository",
    message: "/w/x has another origin.",
  });
  assert.deepEqual(await connectReviewClone(req), {
    ok: false,
    error: "clone-not-this-repository",
    message: "/w/x has another origin.",
  });
  reject();
  assert.deepEqual(await connectReviewClone(req), {
    ok: false,
    error: "unreachable",
  });
});

test("an accepted connect replaces the cached clones and reads the workspace folders again, a refusal leaves both", async () => {
  const client = newClient();
  const folders = ["workspaces", "folders", "LOCAL"];
  client.setQueryData(folders, { folders: [], lastUsed: null });
  const options = connectCloneMutationOptions(client);
  const req = { owner: "o", repo: "r", path: "/w/app" };
  await options.onSuccess({ ok: false, error: "not-a-repository" }, req);
  assert.equal(client.getQueryData(prReviewKeys.clones("o", "r")), undefined);
  assert.equal(client.getQueryState(folders)?.isInvalidated, false);
  const clones = {
    clones: [{ path: "/w/app", boardKey: "LOCAL" }],
    selected: "/w/app",
  };
  await options.onSuccess({ ok: true, clones }, req);
  assert.deepEqual(client.getQueryData(prReviewKeys.clones("o", "r")), clones);
  assert.equal(client.getQueryState(folders)?.isInvalidated, true);
});

test("the start action carries the chosen clone and the extra repositories", () => {
  const req = {
    owner: "o",
    repo: "r",
    number: 7,
    playbook: "p",
    model: "m",
    effort: "high",
    capUsd: 3,
    clonePath: "/w/app",
    extraRepos: [{ path: "/w/api", base: "main" }],
  };
  assert.deepEqual(prReviewActions.start(req).body, req);
});
