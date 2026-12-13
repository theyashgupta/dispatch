import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import type { PrReviewSession, ReviewRun } from "../../shared/pr-review.js";
import { isolateEnv } from "../test-support/fixtures.js";

const env = isolateEnv();
after(() => env.cleanup());
const reviews = await import("./review.store.js");

const R1 = "mihx1a2b-0a1b2c";
const R2 = "mihx1a2c-3d4e5f";
const P1 = "mihx1a2d-6a7b8c";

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
  await reviews.createReviewRun(session.id, run(R1, "2026-12-05T01:00:00Z"));
  await reviews.createReviewRun(session.id, run(R2, "2026-12-05T02:00:00Z"));
  await assert.rejects(
    reviews.createReviewRun(session.id, run(R1, "2026-12-05T03:00:00Z")),
  );
  const dir = path.join(env.dispatchDir, "reviews", session.id, "runs");
  assert.deepEqual(fs.readdirSync(dir).sort(), [R1, R2]);
  const read = await reviews.readReviewSession(session.id);
  assert.deepEqual(
    read?.runs.map((r) => [r.id, r.startedAt]),
    [
      [R1, "2026-12-05T01:00:00Z"],
      [R2, "2026-12-05T02:00:00Z"],
    ],
  );
});

test("a run update, a post and a run file land in their own files", async () => {
  await reviews.writeReviewRun(session.id, {
    ...run(R2, "2026-12-05T02:00:00Z"),
    status: "done",
  });
  await reviews.writeReviewPost(session.id, {
    id: P1,
    runId: R2,
    headSha: "a",
    postedAt: "2026-12-05T04:00:00Z",
    reviewUrl: "https://github.com/acme/api/pull/12#pullrequestreview-1",
    inlineFindingIds: [],
    bodyFindingIds: [],
    body: "",
  });
  await reviews.writeRunFile(session.id, R2, "context.json", { n: 1 });
  const read = await reviews.readReviewSession(session.id);
  assert.equal(read?.runs[1].status, "done");
  assert.equal(read?.posts[0].id, P1);
  const all = await reviews.readReviewSessions();
  assert.deepEqual(
    all.map((s) => s.id),
    [session.id],
  );
  assert.equal(
    fs.readFileSync(
      path.join(reviews.reviewRunDir(session.id, R2), "context.json"),
      "utf8",
    ),
    '{\n  "n": 1\n}\n',
  );
  await reviews.writeRunFile(session.id, R2, "re-review.json", { n: 2 });
  assert.equal(
    reviews.reviewFile(session.id, R2, "re-review.json"),
    path.join(reviews.reviewRunDir(session.id, R2), "re-review.json"),
  );
  assert.equal(
    fs.readFileSync(
      reviews.reviewFile(session.id, R2, "re-review.json"),
      "utf8",
    ),
    '{\n  "n": 2\n}\n',
  );
});

test("an unknown session reads as null", async () => {
  assert.equal(await reviews.readReviewSession("nope"), null);
});

test("a path part with ../ or outside the id formats is refused and nothing is written outside the reviews folder", async () => {
  const root = path.join(env.dispatchDir, "reviews");
  const before = fs.readdirSync(env.root).sort();
  const bad = [
    { ...session, id: "../x__api__12", owner: "../x" },
    { ...session, id: "acme__..__12", repo: ".." },
    { ...session, id: ".." },
  ];
  for (const s of bad) {
    await assert.rejects(reviews.writeReviewSession(s), /Invalid review path/);
  }
  await assert.rejects(
    reviews.createReviewRun(session.id, run("../r", "2026-12-05T05:00:00Z")),
    /Invalid review path/,
  );
  await assert.rejects(
    reviews.writeReviewPost(session.id, {
      id: "../../p",
      runId: R1,
      headSha: "a",
      postedAt: "2026-12-05T05:00:00Z",
      reviewUrl: "",
      inlineFindingIds: [],
      bodyFindingIds: [],
      body: "",
    }),
    /Invalid review path/,
  );
  assert.throws(() => reviews.reviewRunDir(session.id, "r1"), /Invalid/);
  assert.throws(() => reviews.insideReviews(".."), /Invalid/);
  assert.equal(await reviews.readReviewSession("../x__api__12"), null);
  assert.deepEqual(fs.readdirSync(env.root).sort(), before);
  assert.deepEqual(fs.readdirSync(root), [session.id]);
  assert.equal(
    reviews.reviewFile(session.id, R1, "findings.json"),
    path.join(root, session.id, "runs", R1, "findings.json"),
  );
});

test("a folder in the reviews root whose name is not a session id is skipped", async () => {
  fs.mkdirSync(path.join(env.dispatchDir, "reviews", "not-a-session"));
  assert.deepEqual(
    (await reviews.readReviewSessions()).map((s) => s.id),
    [session.id],
  );
});
