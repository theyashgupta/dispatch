import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import type { PrReviewSession, ReviewRun } from "../../shared/pr-review.js";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
after(() => env.cleanup());
const reviews = await import("./review.store.js");

const session: PrReviewSession = {
  id: "acme__api__12",
  owner: "acme",
  repo: "api",
  number: 12,
  author: "mchen",
  isMine: false,
  repoPath: "/repo",
  worktreePath: "/ws/pr-acme-api-12",
  tmuxSession: "dsp-pr-acme-api-12",
  state: "live",
  latestHeadSha: "a",
  runs: [],
  posts: [],
};

const run = (id: string, startedAt: string): ReviewRun => ({
  id,
  headSha: "a",
  playbook: "P",
  model: "opus",
  effort: "high",
  capUsd: 3,
  status: "running",
  startedAt,
  costAtStartUsd: 0,
  costUsd: 0,
  findingsPath: "/x/findings.json",
  findings: [],
  dismissed: [],
  edits: {},
});

test("two runs on the same head are two files, and a run id is never reused", async () => {
  await reviews.writeReviewSession(session);
  await reviews.createReviewRun(session.id, run("r1", "2026-12-05T01:00:00Z"));
  await reviews.createReviewRun(session.id, run("r2", "2026-12-05T02:00:00Z"));
  await assert.rejects(
    reviews.createReviewRun(session.id, run("r1", "2026-12-05T03:00:00Z")),
  );
  const dir = path.join(env.dispatchDir, "reviews", session.id, "runs");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["r1", "r2"]);
  const read = await reviews.readReviewSession(session.id);
  assert.deepEqual(
    read?.runs.map((r) => [r.id, r.startedAt]),
    [
      ["r1", "2026-12-05T01:00:00Z"],
      ["r2", "2026-12-05T02:00:00Z"],
    ],
  );
});

test("a run update, a post and a run file land in their own files", async () => {
  await reviews.writeReviewRun(session.id, {
    ...run("r2", "2026-12-05T02:00:00Z"),
    status: "done",
  });
  await reviews.writeReviewPost(session.id, {
    id: "p1",
    runId: "r2",
    headSha: "a",
    postedAt: "2026-12-05T04:00:00Z",
    reviewUrl: "https://github.com/acme/api/pull/12#pullrequestreview-1",
    inlineFindingIds: [],
    bodyFindingIds: [],
    body: "",
  });
  await reviews.writeRunFile(session.id, "r2", "context.json", { n: 1 });
  const read = await reviews.readReviewSession(session.id);
  assert.equal(read?.runs[1].status, "done");
  assert.equal(read?.posts[0].id, "p1");
  const all = await reviews.readReviewSessions();
  assert.deepEqual(
    all.map((s) => s.id),
    [session.id],
  );
  assert.equal(
    fs.readFileSync(
      path.join(reviews.reviewRunDir(session.id, "r2"), "context.json"),
      "utf8",
    ),
    '{\n  "n": 1\n}\n',
  );
});

test("an unknown session reads as null", async () => {
  assert.equal(await reviews.readReviewSession("nope"), null);
});
