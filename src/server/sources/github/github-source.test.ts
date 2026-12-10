import assert from "node:assert/strict";
import { afterEach, mock, test } from "node:test";
import { RateLimited } from "../ticket.source.js";
import {
  fetchGithubLogin,
  GitHubAuthError,
  GitHubSource,
  GitHubSsoError,
} from "./github.source.js";

const TOKEN = "g5-fake-gh-token";

interface Seen {
  url: string;
  headers: Record<string, string>;
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function stubFetch(answer: (url: URL) => Response | Promise<Response>): Seen[] {
  const seen: Seen[] = [];
  mock.method(globalThis, "fetch", (input: string, init?: RequestInit) => {
    const url = new URL(input);
    seen.push({ url: input, headers: init?.headers as Record<string, string> });
    return Promise.resolve(answer(url));
  });
  return seen;
}

function source(token: string | null = TOKEN): GitHubSource {
  return new GitHubSource(
    () => Promise.resolve(token === null ? null : { token, via: "gh" }),
    60_000,
    () => Promise.resolve([]),
  );
}

function searchBody(numbers: number[], total = numbers.length) {
  return {
    total_count: total,
    incomplete_results: false,
    items: numbers.map((n) => ({
      number: n,
      title: `PR ${n}`,
      body: "",
      html_url: `https://github.com/acme/api/pull/${n}`,
      repository_url: "https://api.github.com/repos/acme/api",
      user: { login: "octo" },
      updated_at: "2026-09-25T09:00:00Z",
    })),
  };
}

afterEach(() => mock.restoreAll());

test("fetch runs the three is:pr queries in order with the GitHub headers", async () => {
  const seen = stubFetch((url) => {
    const q = url.searchParams.get("q") ?? "";
    if (q.includes("review-requested"))
      return jsonResponse(200, searchBody([12]));
    if (q.includes("mentions")) return jsonResponse(200, searchBody([12, 15]));
    return jsonResponse(200, searchBody([]));
  });
  const result = await source().fetch();
  assert.deepEqual(
    seen.map((s) => new URL(s.url).searchParams.get("q")),
    [
      "is:open is:pr review-requested:@me",
      "is:open is:pr mentions:@me",
      "is:open is:pr assignee:@me",
    ],
  );
  assert.ok(
    seen.every((s) => new URL(s.url).searchParams.get("per_page") === "100"),
  );
  assert.ok(
    seen.every((s) => s.url.startsWith("https://api.github.com/search/issues")),
  );
  assert.deepEqual(seen[0]?.headers, {
    Authorization: `Bearer ${TOKEN}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "dispatch",
  });
  assert.deepEqual(result.issues, []);
  assert.equal(result.truncated, false);
  assert.deepEqual(
    result.items.map((i) => [i.id, i.type]),
    [
      ["github:acme/api#12", "pr_review"],
      ["github:acme/api#15", "pr_mention"],
    ],
  );
});

test("a category that still has results after 10 pages makes the pull truncated", async () => {
  const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
  const seen = stubFetch(() => jsonResponse(200, searchBody(hundred, 1500)));
  assert.equal((await source().fetch()).truncated, true);
  assert.equal(seen.length, 30);
});

test("a page that comes back short of the total makes the pull truncated", async () => {
  stubFetch((url) =>
    jsonResponse(
      200,
      searchBody(url.searchParams.get("page") === "1" ? [1] : [], 150),
    ),
  );
  assert.equal((await source().fetch()).truncated, true);
});

test("a category over one page is read page by page into one complete pull", async () => {
  const pages: Record<string, number[]> = {
    "1": Array.from({ length: 100 }, (_, i) => i + 1),
    "2": Array.from({ length: 50 }, (_, i) => i + 101),
  };
  const seen = stubFetch((url) => {
    const q = url.searchParams.get("q") ?? "";
    if (!q.includes("review-requested")) {
      return jsonResponse(200, searchBody([]));
    }
    return jsonResponse(
      200,
      searchBody(pages[url.searchParams.get("page") ?? ""] ?? [], 150),
    );
  });
  const result = await source().fetch();
  assert.deepEqual(
    seen
      .filter((s) => s.url.includes("review-requested"))
      .map((s) => new URL(s.url).searchParams.get("page")),
    ["1", "2"],
  );
  assert.equal(result.truncated, false);
  assert.equal(result.items.length, 150);
});

test("a later page that fails keeps the pages read and makes the pull truncated", async () => {
  const first = Array.from({ length: 100 }, (_, i) => i + 1);
  stubFetch((url) => {
    const q = url.searchParams.get("q") ?? "";
    if (!q.includes("review-requested"))
      return jsonResponse(200, searchBody([]));
    return url.searchParams.get("page") === "1"
      ? jsonResponse(200, searchBody(first, 150))
      : jsonResponse(502, {});
  });
  const result = await source().fetch();
  assert.equal(result.truncated, true);
  assert.equal(result.items.length, 100);
});

test("a total that changes between pages makes the pull truncated", async () => {
  const pages: Record<string, number[]> = {
    "1": Array.from({ length: 100 }, (_, i) => i + 1),
    "2": Array.from({ length: 50 }, (_, i) => i + 101),
  };
  stubFetch((url) => {
    const q = url.searchParams.get("q") ?? "";
    if (!q.includes("review-requested"))
      return jsonResponse(200, searchBody([]));
    const page = url.searchParams.get("page") ?? "";
    return jsonResponse(
      200,
      searchBody(pages[page] ?? [], page === "1" ? 151 : 150),
    );
  });
  assert.equal((await source().fetch()).truncated, true);
});

test("an SSO partial-results header makes the pull truncated", async () => {
  stubFetch(() =>
    jsonResponse(200, searchBody([1]), {
      "x-github-sso": "partial-results; organizations=21955855",
    }),
  );
  assert.equal((await source().fetch()).truncated, true);
});

test("no credential fails the poll before any request", async () => {
  const seen = stubFetch(() => jsonResponse(200, searchBody([])));
  await assert.rejects(source(null).fetch(), /no GitHub credential/);
  assert.equal(seen.length, 0);
});

test("a 401 fails the poll with the auth error", async () => {
  stubFetch(() => jsonResponse(401, { message: "Bad credentials" }));
  await assert.rejects(source().fetch(), GitHubAuthError);
});

test("an exhausted rate limit raises the rate-limit sentinel", async () => {
  stubFetch(() =>
    jsonResponse(
      403,
      { message: "rate limit" },
      { "x-ratelimit-remaining": "0" },
    ),
  );
  await assert.rejects(source().fetch(), RateLimited);
  mock.restoreAll();
  stubFetch(() => jsonResponse(429, { message: "slow down" }));
  await assert.rejects(source().fetch(), RateLimited);
});

test("a 403 with SSO required raises the SSO error with its URL", async () => {
  stubFetch(() =>
    jsonResponse(
      403,
      { message: "SAML" },
      {
        "x-github-sso":
          "required; url=https://github.com/orgs/acme/sso?authorization_request=x",
      },
    ),
  );
  await assert.rejects(source().fetch(), (err: unknown) => {
    assert.ok(err instanceof GitHubSsoError);
    assert.equal(
      err.ssoUrl,
      "https://github.com/orgs/acme/sso?authorization_request=x",
    );
    return true;
  });
});

test("a network failure propagates as the fetch TypeError", async () => {
  mock.method(globalThis, "fetch", () =>
    Promise.reject(
      Object.assign(new TypeError("fetch failed"), {
        cause: new Error("ECONNREFUSED"),
      }),
    ),
  );
  await assert.rejects(source().fetch(), TypeError);
});

test("no error message carries the token", async () => {
  stubFetch(() => jsonResponse(500, { message: TOKEN }));
  await assert.rejects(source().fetch(), (err: unknown) => {
    assert.ok(!String((err as Error).message).includes(TOKEN));
    return true;
  });
});

test("fetchGithubLogin answers the login, null for a rejected token, and throws on an outage", async () => {
  stubFetch(() => jsonResponse(200, { login: "g5-tester" }));
  assert.deepEqual(await fetchGithubLogin(TOKEN), { account: "g5-tester" });
  mock.restoreAll();
  stubFetch(() => jsonResponse(401, {}));
  assert.equal(await fetchGithubLogin(TOKEN), null);
  mock.restoreAll();
  stubFetch(() => jsonResponse(502, {}));
  await assert.rejects(fetchGithubLogin(TOKEN));
});

function graphqlNode(number: number) {
  return {
    number,
    title: `PR ${number}`,
    body: "",
    url: `https://github.com/acme/api/pull/${number}`,
    createdAt: "2026-09-01T00:00:00Z",
    updatedAt: "2026-09-26T09:00:00Z",
    isDraft: false,
    reviewDecision: "APPROVED",
    headRefName: `feat/${number}`,
    baseRefName: "main",
    changedFiles: 4,
    author: { login: "octo" },
    repository: { nameWithOwner: "acme/api" },
    reviewRequests: { nodes: [] },
    commits: {
      nodes: [{ commit: { statusCheckRollup: { state: "FAILURE" } } }],
    },
  };
}

function sourceWithRepos(repos: string[]): GitHubSource {
  return new GitHubSource(
    () => Promise.resolve({ token: TOKEN, via: "gh" }),
    60_000,
    () => Promise.resolve(repos),
  );
}

test("a PR from the review search and the GraphQL search keeps the review type and gains the open fields", async () => {
  stubFetch((url) => {
    if (url.pathname === "/graphql") {
      return jsonResponse(200, {
        data: {
          search: {
            issueCount: 2,
            nodes: [graphqlNode(12), graphqlNode(20)],
          },
        },
      });
    }
    if (url.pathname === "/user") return jsonResponse(200, { login: "me" });
    const q = url.searchParams.get("q") ?? "";
    return jsonResponse(
      200,
      q.includes("review-requested") ? searchBody([12]) : searchBody([]),
    );
  });
  const { items, truncated } = await sourceWithRepos(["acme/api"]).fetch();
  assert.equal(truncated, false);
  const review = items.find((i) => i.id === "github:acme/api#12");
  assert.equal(review?.type, "pr_review");
  assert.equal(review?.priority, 75);
  assert.equal(review?.meta.category, "review");
  assert.equal(review?.meta.checks, "fail");
  assert.equal(review?.meta.headRef, "feat/12");
  assert.equal(review?.meta.changedFiles, "4");
  const open = items.find((i) => i.id === "github:acme/api#20");
  assert.equal(open?.type, "pr_open");
  assert.equal(open?.meta.category, "open");
  assert.equal(items.length, 2);
});

test("no repositories runs the three searches only", async () => {
  const seen = stubFetch(() => jsonResponse(200, searchBody([])));
  await sourceWithRepos([]).fetch();
  assert.equal(seen.length, 3);
  assert.ok(seen.every((s) => s.url.includes("/search/issues")));
});
