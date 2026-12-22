import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  QueryClient,
  QueryObserver,
  focusManager,
} from "@tanstack/react-query";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import {
  getReviewClones,
  getGithubRepos,
  getPrReview,
  getPullRequest,
  getReviewPlaybooks,
  listPrReviews,
  mergePullRequest,
  sendPrReview,
} from "./pull-requests-api.js";
import { modelKeys } from "@/queries/stream-queries";
import { transcriptKeys } from "@/queries/transcript-queries";
import {
  dropReviewChat,
  moveReviewAccountMutationOptions,
  reviewClonesQueryOptions,
  githubReposQueryOptions,
  pollAfterRecheck,
  prReviewActions,
  prReviewKeys,
  prReviewCodesQueryOptions,
  prReviewQueryOptions,
  prReviewSessionMutationOptions,
  prReviewsQueryOptions,
  pullRequestQueryOptions,
  prLookupOptions,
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

test("a live review with a queued account change polls until the change ran", () => {
  const interval = intervalOf(prReviewQueryOptions("o__r__7"));
  const queued = { ...sessionWith("done"), pendingClaudeAccountId: "b" };
  assert.equal(
    interval({ state: { data: { ...queued, state: "live" } } }),
    2_000,
  );
  assert.equal(
    interval({ state: { data: { ...queued, state: "stopped" } } }),
    false,
  );
});

test("BT-34: a recheck keeps the finished session polled for 60 s so the fixed finding shows", () => {
  assert.equal(
    prReviewActions.recheck({ id: "o__r__9", runId: "r", findingId: "f1" })
      .pollsAfter,
    true,
  );
  assert.equal(
    prReviewActions.post("o__r__9", { runId: "r", findingIds: [] }).pollsAfter,
    undefined,
  );
  const done = { state: { data: sessionWith("done") } };
  pollAfterRecheck("o__r__9");
  assert.equal(intervalOf(prReviewQueryOptions("o__r__9"))(done), 2_000);
  assert.equal(intervalOf(prReviewQueryOptions("o__r__10"))(done), false);
  pollAfterRecheck("o__r__11", Date.now() - 61_000);
  assert.equal(intervalOf(prReviewQueryOptions("o__r__11"))(done), false);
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

test("BT-13: run again on a stopped session starts a new one with the last run's settings", () => {
  const last = {
    status: "failed",
    playbook: "P",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
  } as ReviewRun;
  const live = {
    id: "o__r__7",
    owner: "o",
    repo: "r",
    number: 7,
    state: "live",
    repoPath: "/w/r",
    extraWorktrees: [{ repoPath: "/w/lib", base: "main" }],
    runs: [last],
  } as unknown as PrReviewSession;
  assert.deepEqual(
    prReviewActions.again(live, "re-review"),
    prReviewActions.reReview(live.id),
  );
  const moved: PrReviewSession = {
    ...live,
    state: "stopped",
    latestHeadSha: "new",
    runs: [
      last,
      {
        ...last,
        kind: "re-review",
        status: "stopped",
        headSha: "old",
        playbook: "",
      },
    ],
  };
  assert.deepEqual(
    prReviewActions.again(moved, "review"),
    prReviewActions.again({ ...live, state: "stopped" }),
  );
  assert.deepEqual(prReviewActions.again(moved, "re-review").path, "");
  assert.match(
    JSON.stringify(prReviewActions.again(moved, "re-review").body),
    /"mode":"re-review"/,
  );
  assert.deepEqual(
    prReviewActions.again(live),
    prReviewActions.runAgain(live.id),
  );
  assert.deepEqual(
    prReviewActions.again({ ...live, state: "stopped" }),
    prReviewActions.start({
      owner: "o",
      repo: "r",
      number: 7,
      playbook: "P",
      model: "claude-opus-5-5",
      effort: "high",
      capUsd: 3,
      clonePath: "/w/r",
      extraRepos: [{ path: "/w/lib", base: "main" }],
    }),
  );
});

test("BT-ADV-04: the review session and list queries read again when the window gets focus", async () => {
  const client = new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 0 },
    },
  });
  client.mount();
  let reads = 0;
  const session = prReviewQueryOptions("o__r__7");
  const list = prReviewsQueryOptions();
  const observers = [
    new QueryObserver(client, {
      ...session,
      queryFn: () => Promise.resolve((reads++, null)),
    }),
    new QueryObserver(client, {
      ...list,
      queryFn: () => Promise.resolve((reads++, [])),
    }),
  ];
  const stops = observers.map((o) => o.subscribe(() => {}));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(reads, 2);
  const tenSecondsAgo = Date.now() - 10_000;
  client.setQueryData(session.queryKey, null, { updatedAt: tenSecondsAgo });
  client.setQueryData(list.queryKey, [], { updatedAt: tenSecondsAgo });
  focusManager.setFocused(false);
  focusManager.setFocused(true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  focusManager.setFocused(undefined);
  for (const stop of stops) stop();
  client.unmount();
  assert.equal(reads, 4);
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
  const action = prReviewActions.start({
    ...req,
    mode: "re-review",
    accountId: "team",
    playbook: "",
  });
  assert.deepEqual(action.body, {
    ...req,
    mode: "re-review",
    accountId: "team",
    playbook: undefined,
  });
  assert.doesNotMatch(JSON.stringify(action.body), /playbook/);
});

test("a start or a stop drops the cached review chat, other actions keep it", () => {
  const client = newClient();
  const key = transcriptKeys.pages({ reviewId: "o__r__7" }, "review:o__r__7");
  const other = transcriptKeys.pages({ reviewId: "o__r__8" }, "review:o__r__8");
  const seed = () => {
    client.setQueryData(key, { pages: [], pageParams: [] });
    client.setQueryData(other, { pages: [], pageParams: [] });
  };
  seed();
  dropReviewChat(client, prReviewActions.runAgain("o__r__7"));
  dropReviewChat(client, prReviewActions.cap("o__r__7", 5));
  assert.notEqual(client.getQueryData(key), undefined);
  const status = ["pr-review-chat", "o__r__7", "stream", "review:o__r__7"];
  client.setQueryData(status, { unsent: "Check the retry" });
  dropReviewChat(client, prReviewActions.stop("o__r__7"));
  assert.equal(client.getQueryData(key), undefined);
  assert.notEqual(client.getQueryData(other), undefined);
  assert.deepEqual(client.getQueryData(status), { unsent: "Check the retry" });
  seed();
  dropReviewChat(
    client,
    prReviewActions.start({
      owner: "o",
      repo: "r",
      number: 7,
      playbook: "p",
      model: "m",
      effort: "high",
      capUsd: 3,
    }),
  );
  assert.equal(client.getQueryData(key), undefined);
});

test("the account move posts the account to the review route and reads each outcome", async () => {
  const options = moveReviewAccountMutationOptions(newClient());
  for (const outcome of ["moved", "queued", "same"] as const) {
    reply(outcome === "queued" ? 202 : 200, { outcome });
    assert.deepEqual(
      await options.mutationFn({ id: "o__r__7", accountId: "a2" }),
      { ok: true, outcome },
    );
  }
  assert.equal(calls[0]?.url, "/api/pr-reviews/o__r__7/account");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ accountId: "a2" }));
});

test("a refused or unknown account move resolves a refusal with a message", async () => {
  const options = moveReviewAccountMutationOptions(newClient());
  const vars = { id: "o__r__7", accountId: "a2" };
  for (const [status, body, error] of [
    [409, { error: "review-busy" }, "review-busy"],
    [409, { error: "no-session" }, "no-session"],
    [409, { error: "account-signed-out" }, "account-signed-out"],
    [404, { error: "not-found" }, "not-found"],
    [200, { outcome: "teleported" }, "unconfirmed"],
  ] as const) {
    reply(status, body);
    const result = await options.mutationFn(vars);
    assert.equal(result.ok, false, error);
    if (result.ok) continue;
    assert.equal(result.error, error);
    assert.ok(result.message.length > 0, error);
    assert.ok(!result.message.includes("-"), error);
  }
  reply(409, {
    error: "account-signed-out",
    message: "Team is signed out. Sign in again in Settings, Accounts.",
  });
  assert.deepEqual(await options.mutationFn(vars), {
    ok: false,
    error: "account-signed-out",
    message: "Team is signed out. Sign in again in Settings, Accounts.",
  });
});

test("the account move reads the review and its model state again when it settles", async () => {
  const client = newClient();
  const review = prReviewKeys.session("o__r__7");
  const model = modelKeys.session(
    { reviewId: "o__r__7" },
    "review:o__r__7",
    "a1",
  );
  const other = prReviewKeys.session("o__r__8");
  for (const key of [review, model, other]) client.setQueryData(key, {});
  await moveReviewAccountMutationOptions(client).onSettled(undefined, null, {
    id: "o__r__7",
    accountId: "a2",
  });
  assert.equal(client.getQueryState(review)?.isInvalidated, true);
  assert.equal(client.getQueryState(model)?.isInvalidated, true);
  assert.equal(client.getQueryState(other)?.isInvalidated, false);
});

test("idle lookups skip requests and the detail cache ignores repository casing", async () => {
  assert.deepEqual(prLookupOptions(null), []);
  const [options] = prLookupOptions({ owner: "Org", name: "App", number: 9 });
  const client = newClient();
  reply(200, { title: "Fix tabs" });
  const result = await client.fetchQuery(options);
  assert.equal(result.ok, true);
  assert.equal(
    await client.fetchQuery(pullRequestQueryOptions("ORG", "app", 9)),
    result,
  );
  assert.deepEqual(
    calls.map((call) => call.url),
    ["/api/github/pr/Org/App/9"],
  );
});

test("re-review actions encode thread ids and keep the selected run", () => {
  assert.equal(prReviewActions.reReview("a b").path, "/a%20b/re-review");
  assert.deepEqual(prReviewActions.verdict("a", "r", "body:f/2", null), {
    id: "a",
    method: "PUT",
    path: "/a/runs/r/threads/body%3Af%2F2/verdict",
    body: { verdict: null },
  });
  const body = { runId: "r", replies: [], findingIds: [] };
  assert.deepEqual(prReviewActions.postReReview("a", body), {
    id: "a",
    path: "/a/re-review/post",
    method: "POST",
    body,
  });
});

test("a live re-review only reuses the session for unchanged picks", () => {
  const s: PrReviewSession = {
    id: "o__r__7",
    owner: "o",
    repo: "r",
    number: 7,
    author: "ana",
    isMine: false,
    repoPath: "/repo",
    worktreePath: "/work",
    state: "live",
    latestHeadSha: "h",
    runs: [
      { id: "mihx1a2b-0a1b2c", status: "done", kind: "re-review" } as ReviewRun,
    ],
    posts: [],
    claudeAccountId: "team",
  };
  const req = {
    owner: s.owner,
    repo: s.repo,
    number: s.number,
    playbook: "",
    model: "m",
    effort: "high",
    capUsd: 3,
    mode: "re-review" as const,
    clonePath: s.repoPath,
  };
  assert.deepEqual(
    prReviewActions.pickedStart(s, req),
    prReviewActions.reReview(s.id),
  );
  for (const change of [
    { clonePath: "/new" },
    { extraRepos: [{ path: "/b", base: "dev" }] },
    { accountId: "other" },
    { mode: "review" as const, playbook: "P" },
  ]) {
    const next = { ...req, ...change };
    assert.deepEqual(
      prReviewActions.pickedStart(s, next),
      prReviewActions.start({ ...next, replaceRunId: s.runs[0].id }),
    );
  }
  assert.deepEqual(
    prReviewActions.pickedStart({ ...s, state: "stopped" }, req),
    prReviewActions.start(req),
  );
  assert.deepEqual(
    prReviewActions.pickedStart(null, req),
    prReviewActions.start(req),
  );
});
