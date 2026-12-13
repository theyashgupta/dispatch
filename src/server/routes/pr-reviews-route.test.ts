import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import type { FindingCodes, PrReviewSession } from "../../shared/pr-review.js";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { prReviewsRouter } = await import("./pr-reviews.route.js");
const { prReviewTools } =
  await import("../services/orchestration/pr-review-session.js");
const { doneStopTools } =
  await import("../services/orchestration/done-stop.js");
const { GitHubAuthError, GitHubRequestError } =
  await import("../adapters/source-gateway.js");
const { assertSandboxAvailable } =
  await import("../services/orchestration/pr-review-sandbox.js");

const SHA = "a".repeat(40);
const playbooks = path.join(env.dispatchDir, "playbooks");
fs.mkdirSync(playbooks, { recursive: true });
fs.writeFileSync(
  path.join(playbooks, "colleague.md"),
  "---\nname: Colleague review\nreview: both\n---\n{extra}",
);
let headSha = SHA;
const sent: string[] = [];
let posts = 0;
Object.assign(prReviewTools, {
  prState: () =>
    Promise.resolve({ state: "open", headSha, author: "mchen", base: "main" }),
  fetchBase: () => Promise.resolve(),
  revParseVerify: () => Promise.resolve(true),
  mergeBase: () => Promise.resolve(SHA),
  prFiles: () =>
    Promise.resolve([{ filename: "a.ts", patch: "@@ -1 +1 @@\n+x" }]),
  reviewComments: () => Promise.resolve([]),
  postReview: () => {
    posts += 1;
    return Promise.resolve({ url: "https://github.com/r" });
  },
  login: () => Promise.resolve("yash"),
  findClones: () =>
    Promise.resolve([
      {
        path: "/repo",
        boardKey: DEFAULT_BOARD_KEY,
        workspaceRoot: path.join(env.root, "ws"),
      },
    ]),
  waitForMemory: () => Promise.resolve({ ok: true }),
  assertSandboxAvailable: () => {},
  prepareWorktree: () => Promise.resolve(SHA),
  launch: () => Promise.resolve({ argv: ["claude"], env: {}, cwd: "/" }),
  startStream: () => Promise.resolve(),
  sendStream: (_o: string, _k: string, text: string) => {
    sent.push(text);
    return Promise.resolve("sent");
  },
  stopStream: () => Promise.resolve(),
  streamBusy: () => false,
  streamAlive: () => true,
});
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: () => Promise.resolve(),
  terminate: () => Promise.resolve(),
});

const app = express();
app.use("/api", express.json(), prReviewsRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

async function call(method: string, route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as unknown) : null,
  };
}

const start = {
  owner: "acme",
  repo: "api",
  number: 12,
  playbook: "Colleague review",
  model: "claude-opus-5-5",
  effort: "high",
  capUsd: 3,
};
const ID = "acme__api__12";

test("every input is validated before the service runs", async () => {
  for (const body of [
    {},
    { ...start, number: 0 },
    { ...start, owner: ".." },
    { ...start, owner: "../x" },
    { ...start, repo: "a/b" },
    { ...start, number: 1.5 },
    { ...start, model: "gpt" },
    { ...start, effort: "huge" },
    { ...start, capUsd: -1 },
    { ...start, extra: 1 },
    { ...start, clonePath: "" },
    { ...start, clonePath: 1 },
    { ...start, extraRepos: [{ path: "/repo/web" }] },
    { ...start, extraRepos: [{ path: "/repo/web", base: "" }] },
    { ...start, extraRepos: [{ path: "", base: "main" }] },
    {
      ...start,
      extraRepos: Array.from({ length: 11 }, () => ({
        path: "/repo/web",
        base: "main",
      })),
    },
  ]) {
    const res = await call("POST", "/pr-reviews", body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  for (const base of ["-x", "a..b"]) {
    const res = await call("POST", "/pr-reviews", {
      ...start,
      extraRepos: [{ path: "/repo/web", base }],
    });
    assert.equal(res.status, 400, base);
    assert.deepEqual(res.json, {
      error: "invalid-extra-base",
      message: `The base branch ${base} of web is not a valid branch name.`,
    });
  }
  assert.deepEqual(await call("GET", "/pr-reviews/nope"), {
    status: 400,
    json: { error: "invalid review" },
  });
  assert.equal(
    (await call("POST", `/pr-reviews/${ID}/cap`, { capUsd: "x" })).status,
    400,
  );
  assert.equal(
    (
      await call("POST", `/pr-reviews/${ID}/post`, {
        runId: "r",
        findingIds: [],
      })
    ).status,
    400,
  );
  for (const route of ["post", "post-preview"]) {
    assert.deepEqual(
      await call("POST", `/pr-reviews/${ID}/${route}`, {
        runId: "r",
        findingIds: ["f1"],
        event: "REQUEST_CHANGES",
      }),
      { status: 400, json: { error: "invalid review" } },
      `${route} REQUEST_CHANGES`,
    );
    assert.deepEqual(
      await call("POST", `/pr-reviews/${ID}/${route}`, {
        runId: "r",
        findingIds: ["f1", "f1"],
      }),
      { status: 400, json: { error: "invalid review" } },
      route,
    );
  }
  for (const runId of ["../r", "r1", "ABCDEFGH-0a1b2c", "mihx1a2b-0a1b2"]) {
    assert.deepEqual(
      await call("POST", `/pr-reviews/${ID}/post`, {
        runId,
        findingIds: ["f1"],
      }),
      { status: 400, json: { error: "invalid review" } },
      runId,
    );
    assert.equal(
      (
        await call(
          "POST",
          `/pr-reviews/${ID}/runs/${encodeURIComponent(runId)}/findings/f1/recheck`,
        )
      ).status,
      400,
      runId,
    );
  }
  assert.equal(
    (await call("GET", `/pr-reviews/${encodeURIComponent("..__x__1")}`)).status,
    400,
  );
  assert.equal((await call("GET", "/pr-reviews")).json instanceof Array, true);
});

test("the clone route validates the repository and answers the list with the kept clone", async () => {
  for (const route of [
    "/pr-review-clones",
    "/pr-review-clones?owner=acme",
    "/pr-review-clones?owner=..&repo=api",
    "/pr-review-clones?owner=acme&repo=a%2Fb",
  ]) {
    assert.deepEqual(
      await call("GET", route),
      { status: 400, json: { error: "invalid review" } },
      route,
    );
  }
  assert.deepEqual(await call("GET", "/pr-review-clones?owner=acme&repo=api"), {
    status: 200,
    json: {
      clones: [{ path: "/repo", boardKey: DEFAULT_BOARD_KEY }],
      selected: "/repo",
    },
  });
});

test("an unknown session answers 404", async () => {
  assert.equal((await call("GET", `/pr-reviews/${ID}`)).status, 404);
});

test("start answers 409 review-sandbox-unavailable off macOS and stores no session", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  const stub = prReviewTools.assertSandboxAvailable;
  prReviewTools.assertSandboxAvailable = assertSandboxAvailable;
  Object.defineProperty(process, "platform", { value: "linux" });
  try {
    const res = await call("POST", "/pr-reviews", start);
    assert.equal(res.status, 409);
    assert.equal(
      (res.json as { error: string }).error,
      "review-sandbox-unavailable",
    );
  } finally {
    Object.defineProperty(process, "platform", platform);
    prReviewTools.assertSandboxAvailable = stub;
  }
  assert.equal((await call("GET", `/pr-reviews/${ID}`)).status, 404);
});

test("start answers 201, then the session answers the API contract", async () => {
  const res = await call("POST", "/pr-reviews", start);
  assert.equal(res.status, 201);
  assert.equal((res.json as PrReviewSession).id, ID);
  await waitFor(
    async () =>
      ((await call("GET", `/pr-reviews/${ID}`)).json as PrReviewSession)
        .state === "live",
    3000,
    "live",
  );
  const list = (await call("GET", "/pr-reviews")).json as PrReviewSession[];
  assert.deepEqual(
    list.map((s) => s.id),
    [ID],
  );
});

test("findings routes: recheck answers 204, dismiss and comment answer the session, post answers 409 when the head moved", async () => {
  const session = (await call("GET", `/pr-reviews/${ID}`))
    .json as PrReviewSession;
  const run = session.runs[0];
  fs.writeFileSync(
    run.findingsPath,
    JSON.stringify({
      version: 1,
      headSha: SHA,
      status: "done",
      findings: [
        {
          id: "f1",
          file: "a.ts",
          line: 1,
          severity: "nit",
          comment: "c",
          reason: "r",
        },
      ],
    }),
  );
  await waitFor(
    async () =>
      ((await call("GET", `/pr-reviews/${ID}`)).json as PrReviewSession).runs[0]
        .findings.length === 1,
    3000,
    "findings",
  );
  const finding = `/pr-reviews/${ID}/runs/${run.id}/findings/f1`;
  assert.equal((await call("POST", `${finding}/recheck`)).status, 204);
  assert.match(
    sent.at(-1) ?? "",
    /^Read the code of finding f1 at a\.ts:1 again/,
  );
  const dismissed = await call("POST", `${finding}/dismiss`, {
    dismissed: true,
  });
  assert.deepEqual((dismissed.json as PrReviewSession).runs[0].dismissed, [
    "f1",
  ]);
  await call("POST", `${finding}/dismiss`, { dismissed: false });
  const edited = await call("PUT", `${finding}/comment`, { comment: " New " });
  assert.deepEqual((edited.json as PrReviewSession).runs[0].edits, {
    f1: "New",
  });
  const preview = await call("POST", `/pr-reviews/${ID}/post-preview`, {
    runId: run.id,
    findingIds: ["f1"],
  });
  assert.equal(preview.status, 200);
  headSha = "b".repeat(40);
  const moved = await call("POST", `/pr-reviews/${ID}/post`, {
    runId: run.id,
    findingIds: ["f1"],
    confirmId: "confirm-r0",
  });
  assert.equal(moved.status, 409);
  assert.equal((moved.json as { error: string }).error, "head-moved");
  headSha = SHA;
  const body = { runId: run.id, findingIds: ["f1"], confirmId: "confirm-r1" };
  assert.deepEqual(
    await call("POST", `/pr-reviews/${ID}/post`, { ...body, confirmId: "x" }),
    { status: 400, json: { error: "invalid review" } },
  );
  const postReview = prReviewTools.postReview;
  prReviewTools.postReview = () =>
    Promise.reject(
      new GitHubRequestError(403, "Resource not accessible by integration"),
    );
  assert.deepEqual(
    await call("POST", `/pr-reviews/${ID}/post`, {
      ...body,
      confirmId: "confirm-r403",
    }),
    {
      status: 403,
      json: {
        error: "refused",
        message: "Resource not accessible by integration",
      },
    },
  );
  prReviewTools.postReview = postReview;
  const ok = await call("POST", `/pr-reviews/${ID}/post`, body);
  assert.equal(ok.status, 200);
  const again = await call("POST", `/pr-reviews/${ID}/post`, body);
  assert.equal(again.status, 200);
  assert.equal(posts, 1);

  const decisions = `/pr-reviews/${ID}/runs/${run.id}/decisions`;
  for (const bad of [
    {},
    { findingIds: [], decision: "keep" },
    { findingIds: ["f1"], decision: "approve" },
    { findingIds: ["f1"], decision: "keep", extra: 1 },
  ]) {
    assert.equal((await call("POST", decisions, bad)).status, 400);
  }
  const kept = await call("POST", decisions, {
    findingIds: ["f1"],
    decision: "keep",
  });
  assert.deepEqual((kept.json as PrReviewSession).runs[0].kept, ["f1"]);
  const codes = await call("GET", `/pr-reviews/${ID}/runs/${run.id}/codes`);
  assert.equal(codes.status, 200);
  assert.equal((codes.json as FindingCodes).headMatches, true);
});

test("a GitHub failure maps to its error kind and stop answers the stopped session", async () => {
  const prState = prReviewTools.prState;
  prReviewTools.prState = () => Promise.reject(new GitHubAuthError());
  const res = await call("POST", `/pr-reviews/${ID}/post-preview`, {
    runId: "zzzzzzzz-000000",
    findingIds: ["f1"],
  });
  assert.equal(res.status, 404);
  prReviewTools.prState = prState;
  const run = ((await call("GET", `/pr-reviews/${ID}`)).json as PrReviewSession)
    .runs[0];
  prReviewTools.prState = () => Promise.reject(new GitHubAuthError());
  const rejected = await call("POST", `/pr-reviews/${ID}/post-preview`, {
    runId: run.id,
    findingIds: ["f1"],
  });
  assert.deepEqual(rejected, { status: 401, json: { error: "rejected" } });
  prReviewTools.prState = prState;
  const stopped = await call("POST", `/pr-reviews/${ID}/stop`);
  assert.equal((stopped.json as PrReviewSession).state, "stopped");
  assert.equal((stopped.json as PrReviewSession).stoppedReason, "user");
});

test("a blank or over-long comment and a cap out of range are refused with the rule they break", async () => {
  const comment = `/pr-reviews/${ID}/runs/mihx1a2b-0a1b2c/findings/f1/comment`;
  for (const blank of ["​", " ​ ", "⁠﻿ "]) {
    assert.deepEqual(
      await call("PUT", comment, { comment: blank }),
      {
        status: 400,
        json: { error: "invalid review", message: "The comment is empty." },
      },
      JSON.stringify(blank),
    );
  }
  assert.deepEqual(await call("PUT", comment, { comment: "y".repeat(20000) }), {
    status: 400,
    json: {
      error: "invalid review",
      message: "A comment can have at most 4000 characters.",
    },
  });
  const range = {
    status: 400,
    json: {
      error: "invalid review",
      message: "The spend cap must be more than $0 and at most $1000.",
    },
  };
  for (const capUsd of [0, -1, 1001, 1e9, "abc", null]) {
    assert.deepEqual(
      await call("POST", `/pr-reviews/${ID}/cap`, { capUsd }),
      range,
      `cap ${String(capUsd)}`,
    );
    assert.deepEqual(
      await call("POST", "/pr-reviews", { ...start, number: 99, capUsd }),
      range,
      `start ${String(capUsd)}`,
    );
  }
});

test("the re-review routes validate each body, and a re-review start with no open thread answers 409 nothing-to-re-review", async () => {
  prReviewTools.reviewThreads = () =>
    Promise.resolve({ threads: [], truncated: false });
  const noPlaybook = { ...start, playbook: undefined };
  for (const body of [{ ...start, mode: "again" }, noPlaybook]) {
    assert.deepEqual(
      await call("POST", "/pr-reviews", body),
      { status: 400, json: { error: "invalid review" } },
      JSON.stringify(body),
    );
  }
  assert.deepEqual(
    await call("POST", "/pr-reviews", {
      ...noPlaybook,
      number: 77,
      mode: "re-review",
    }),
    {
      status: 409,
      json: {
        error: "nothing-to-re-review",
        message:
          "This pull request has no open review threads. Nothing to re-review.",
      },
    },
  );
  const verdict = `/pr-reviews/${ID}/runs/mihx1a2b-0a1b2c/threads/PRRT_1/verdict`;
  for (const body of [
    {},
    { verdict: "fixed" },
    { verdict: "handled", extra: 1 },
  ]) {
    assert.deepEqual(
      await call("PUT", verdict, body),
      { status: 400, json: { error: "invalid review" } },
      JSON.stringify(body),
    );
  }
  assert.equal(
    (
      await call(
        "PUT",
        `/pr-reviews/${ID}/runs/mihx1a2b-0a1b2c/threads/${"x".repeat(201)}/verdict`,
        { verdict: "handled" },
      )
    ).status,
    400,
  );
  assert.deepEqual(await call("PUT", verdict, { verdict: null }), {
    status: 404,
    json: { error: "unknown-run" },
  });
  const post = `/pr-reviews/${ID}/re-review/post`;
  const runId = "mihx1a2b-0a1b2c";
  for (const body of [
    { runId: "r", replies: [], findingIds: [] },
    { runId, findingIds: [] },
    { runId, replies: [], findingIds: [], event: "REQUEST_CHANGES" },
    {
      runId,
      replies: [
        { threadId: "PRRT_1", body: "a" },
        { threadId: "PRRT_1", body: "b" },
      ],
      findingIds: [],
    },
  ]) {
    assert.deepEqual(
      await call("POST", post, body),
      { status: 400, json: { error: "invalid review" } },
      JSON.stringify(body),
    );
  }
  for (const empty of ["  ", "​"]) {
    assert.deepEqual(
      await call("POST", post, {
        runId,
        replies: [{ threadId: "PRRT_1", body: empty }],
        findingIds: [],
      }),
      {
        status: 400,
        json: { error: "invalid review", message: "A reply is empty." },
      },
    );
  }
  assert.deepEqual(
    await call("POST", post, {
      runId,
      replies: [{ threadId: "PRRT_1", body: "y".repeat(2001) }],
      findingIds: [],
    }),
    {
      status: 400,
      json: {
        error: "invalid review",
        message: "A reply can have at most 2000 characters.",
      },
    },
  );
  assert.deepEqual(
    await call("POST", post, { runId, replies: [], findingIds: [] }),
    { status: 404, json: { error: "unknown-run" } },
  );
  assert.deepEqual(await call("POST", `/pr-reviews/${ID}/re-review`), {
    status: 409,
    json: {
      error: "session-not-live",
      message: "The review session is not running.",
    },
  });
});
