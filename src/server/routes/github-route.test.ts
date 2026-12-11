import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, afterEach, beforeEach, mock, test } from "node:test";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";

const env = isolateEnv();
const ghPath = path.join(env.binDir, "gh");
const GH_TOKEN = ["g5", "fake", "gh", "token"].join("-");
const SHA = "b".repeat(40);

const express = (await import("express")).default;
const { githubRouter } = await import("./github.route.js");
const { setOrchestrationConfig } =
  await import("../services/infra/config-holder.js");
const { rebuildSources } = await import("../adapters/source-gateway.js");
const { stopPollers } = await import("../adapters/poller.js");

const app = express();
app.use("/api", express.json(), githubRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
const realFetch = globalThis.fetch;

after(() => {
  server.close();
  env.cleanup();
});

interface GithubCall {
  method: string;
  path: string;
  body: unknown;
  auth: string;
}

let calls: GithubCall[] = [];
let answer: (call: GithubCall) => Response = () => json(200, {});

function json(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

const pull = {
  title: "Fix race",
  body: "Body",
  html_url: "https://github.com/acme/api/pull/12",
  user: { login: "mchen" },
  state: "open",
  merged_at: null,
  draft: false,
  base: { ref: "main" },
  head: { ref: "fix/race", sha: SHA },
  additions: 1,
  deletions: 0,
  changed_files: 1,
  review_comments: 4,
};

function detailAnswer(call: GithubCall): Response {
  if (call.path.endsWith("/files")) return json(200, []);
  if (call.path.endsWith("/check-runs")) return json(200, { check_runs: [] });
  if (call.path.endsWith("/status")) return json(200, { statuses: [] });
  return json(200, pull);
}

async function call(
  method: string,
  route: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const res = await realFetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, text: await res.text() };
}

beforeEach(() => {
  calls = [];
  answer = detailAnswer;
  fs.writeFileSync(
    ghPath,
    `#!/bin/sh\n[ "$1 $2" = "auth token" ] && echo ${GH_TOKEN} && exit 0\nexit 1\n`,
    { mode: 0o755 },
  );
  setOrchestrationConfig({
    linearApiKey: "",
    sources: { linear: { apiKey: "" }, github: { enabled: true } },
  });
  rebuildSources({ linearApiKey: "", sources: { linear: { apiKey: "" } } });
  mock.method(
    globalThis,
    "fetch",
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      if (url.host === "api.github.com") {
        const record: GithubCall = {
          method: init?.method ?? "GET",
          path: url.pathname,
          body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
          auth: new Headers(init?.headers).get("authorization") ?? "",
        };
        calls.push(record);
        return answer(record);
      }
      return realFetch(input, init);
    },
  );
});

afterEach(() => {
  stopPollers();
  mock.restoreAll();
});

test("an invalid owner, repo or number answers 400 before any GitHub call", async () => {
  for (const route of [
    "/github/pr/acme/api/abc",
    "/github/pr/acme/api/0",
    "/github/pr/ac%20me/api/12",
    "/github/pr/acme/api%3Bx/12",
    "/github/pr/acme/api/12345678901",
  ]) {
    const res = await call("GET", route);
    assert.equal(res.status, 400, route);
  }
  assert.equal(calls.length, 0);
});

/** Send a GET with the path exactly as given, the way curl does, so dot segments stay encoded. */
function rawGet(route: string): Promise<number> {
  const { port } = server.address() as { port: number };
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: "127.0.0.1", port, path: `/api${route}` },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("error", reject);
  });
}

test("an owner or repo made only of dots answers 400 before any GitHub call", async () => {
  for (const route of [
    "/github/pr/%2E%2E/api/12",
    "/github/pr/acme/%2E%2E/12",
    "/github/pr/%2E/api/12",
  ]) {
    assert.equal(await rawGet(route), 400, route);
  }
  assert.equal(calls.length, 0);
});

test("the detail answers the mapped PR with the gh token in the header only", async () => {
  const res = await call("GET", "/github/pr/acme/api/12");
  assert.equal(res.status, 200);
  const body = JSON.parse(res.text) as {
    headSha: string;
    title: string;
    reviewCommentCount: number;
  };
  assert.equal(body.headSha, SHA);
  assert.equal(body.reviewCommentCount, 4);
  assert.equal(body.title, "Fix race");
  assert.equal(calls[0]?.auth, `Bearer ${GH_TOKEN}`);
  assert.ok(!res.text.includes(GH_TOKEN));
});

test("a detail read that finds the PR merged stops its live review with reason merged", async () => {
  const review = await import("../services/orchestration/pr-review-session.js");
  const { doneStopTools } =
    await import("../services/orchestration/done-stop.js");
  const { writeReviewSession } = await import("../store/review.store.js");
  Object.assign(doneStopTools, {
    find: () => Promise.resolve([]),
    kill: () => Promise.resolve(),
    terminate: () => Promise.resolve(),
  });
  Object.assign(review.prReviewTools, {
    resolvePrItem: () => Promise.resolve(true),
    removeWorktree: () => Promise.resolve(),
  });
  const id = "acme__api__12";
  await writeReviewSession({
    id,
    owner: "acme",
    repo: "api",
    number: 12,
    author: "mchen",
    isMine: false,
    repoPath: "/repo",
    worktreePath: path.join(env.root, "wt"),
    runtime: "stream",
    state: "live",
    latestHeadSha: SHA,
    runs: [],
    posts: [],
  });
  answer = (c) =>
    c.path.endsWith("/pulls/12")
      ? json(200, {
          ...pull,
          state: "closed",
          merged_at: "2026-12-01T00:00:00Z",
        })
      : detailAnswer(c);
  const res = await call("GET", "/github/pr/acme/api/12");
  assert.equal(res.status, 200);
  await waitFor(
    async () => (await review.getReview(id)).state === "stopped",
    3000,
    "review stopped",
  );
  assert.equal((await review.getReview(id)).stoppedReason, "merged");
});

test("GitHub failures map to error kinds without the token or the raw body", async () => {
  const cases: [Response, number, Record<string, unknown>][] = [
    [json(401, { message: GH_TOKEN }), 401, { error: "rejected" }],
    [json(404, { message: "Not Found" }), 404, { error: "not-found" }],
    [
      json(
        403,
        { message: "SAML" },
        {
          "x-github-sso": "required; url=https://github.com/orgs/acme/sso?x=1",
        },
      ),
      403,
      { error: "sso-required", ssoUrl: "https://github.com/orgs/acme/sso?x=1" },
    ],
    [
      json(403, { message: "slow" }, { "x-ratelimit-remaining": "0" }),
      429,
      { error: "rate-limited" },
    ],
    [json(500, { message: GH_TOKEN }), 502, { error: "unreachable" }],
  ];
  for (const [response, status, body] of cases) {
    answer = () => response.clone();
    const res = await call("GET", "/github/pr/acme/api/12");
    assert.equal(res.status, status);
    assert.deepEqual(JSON.parse(res.text), body);
    assert.ok(!res.text.includes(GH_TOKEN));
  }
});

test("no credential answers 401 no-credential", async () => {
  fs.writeFileSync(ghPath, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const res = await call("GET", "/github/pr/acme/api/12");
  assert.equal(res.status, 401);
  assert.deepEqual(JSON.parse(res.text), { error: "no-credential" });
  assert.equal(calls.length, 0);
});

test("a disconnected source answers 401 no-credential although gh is logged in", async () => {
  setOrchestrationConfig({
    linearApiKey: "",
    sources: { linear: { apiKey: "" }, github: { enabled: false } },
  });
  const res = await call("GET", "/github/pr/acme/api/12");
  assert.equal(res.status, 401);
  assert.deepEqual(JSON.parse(res.text), { error: "no-credential" });
  assert.equal(calls.length, 0);
});

test("a network failure answers 502 unreachable without the token", async () => {
  answer = () => {
    throw new TypeError("fetch failed");
  };
  const res = await call("GET", "/github/pr/acme/api/12");
  assert.equal(res.status, 502);
  assert.deepEqual(JSON.parse(res.text), { error: "unreachable" });
  assert.ok(!res.text.includes(GH_TOKEN));
});

test("no route writes the token to the console", async () => {
  const lines: string[] = [];
  const capture = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  mock.method(console, "log", capture);
  mock.method(console, "error", capture);
  mock.method(console, "warn", capture);
  await call("GET", "/github/pr/acme/api/12");
  answer = () => json(401, { message: "Bad credentials" });
  await call("GET", "/github/pr/acme/api/12");
  answer = () => {
    throw new TypeError("fetch failed");
  };
  await call("GET", "/github/pr/acme/api/12");
  assert.ok(lines.every((line) => !line.includes(GH_TOKEN)));
});

test("merge squashes at the sent head on a clean pull request, refuses a blocked one before GitHub and passes GitHub's refusal", async () => {
  const merge = "/github/pr/acme/api/12/merge";
  assert.equal((await call("POST", merge, { sha: "x" })).status, 400);
  assert.equal((await call("POST", merge, {})).status, 400);
  assert.equal(calls.length, 0);

  let state = "clean";
  let mergeAnswer = json(200, { merged: true });
  answer = (c) =>
    c.method === "PUT"
      ? mergeAnswer
      : json(200, { ...pull, mergeable_state: state });
  const ok = await call("POST", merge, { sha: SHA });
  assert.equal(ok.status, 200, ok.text);
  assert.deepEqual(
    calls.filter((c) => c.method === "PUT").map((c) => [c.path, c.body]),
    [["/repos/acme/api/pulls/12/merge", { merge_method: "squash", sha: SHA }]],
  );

  calls = [];
  state = "blocked";
  const blocked = await call("POST", merge, { sha: SHA });
  assert.equal(blocked.status, 409);
  assert.equal(
    (JSON.parse(blocked.text) as { error: string }).error,
    "merge-blocked",
  );
  assert.equal(calls.filter((c) => c.method === "PUT").length, 0);

  state = "clean";
  mergeAnswer = json(405, { message: "Required status check is failing." });
  const refused = await call("POST", merge, { sha: SHA });
  assert.equal(refused.status, 409);
  assert.deepEqual(JSON.parse(refused.text), {
    error: "merge-refused",
    message: "Required status check is failing.",
  });
});
