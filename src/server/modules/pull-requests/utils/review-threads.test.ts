import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewPost, ReviewRun } from "../../../../shared/pr-review.js";
import {
  COMMENTS_MAX,
  FIRST_COMMENT_MAX,
  THREADS_MAX,
  bodyItems,
  dispatchReviewIds,
  isDue,
  lastChecks,
  threadOrigin,
  toReReviewThreads,
  trimComments,
  type ThreadComment,
  type ThreadInput,
} from "./review-threads.js";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

function comment(over: Partial<ThreadComment> = {}): ThreadComment {
  return {
    id: 1,
    reviewId: null,
    originalCommit: SHA_A,
    author: "carol",
    isBot: false,
    body: "Please fix this.",
    createdAt: "2026-12-01T10:00:00Z",
    ...over,
  };
}

function thread(over: Partial<ThreadInput> = {}): ThreadInput {
  return {
    id: "PRRT_1",
    isResolved: false,
    isOutdated: false,
    path: "src/a.ts",
    line: 10,
    originalLine: 8,
    comments: [comment()],
    ...over,
  };
}

function post(over: Partial<ReviewPost> = {}): ReviewPost {
  return {
    id: "p1",
    runId: "r1",
    headSha: SHA_A,
    postedAt: "2026-12-01T09:00:00.000Z",
    reviewUrl: "https://github.com/o/r/pull/1#pullrequestreview-555",
    inlineFindingIds: [],
    bodyFindingIds: [],
    body: "",
    ...over,
  };
}

function run(over: Partial<ReviewRun> = {}): ReviewRun {
  return {
    id: "r1",
    headSha: SHA_A,
    playbook: "review",
    model: "m",
    effort: "high",
    capUsd: 5,
    status: "done",
    startedAt: "2026-12-01T08:00:00.000Z",
    costAtStartUsd: 0,
    costUsd: 0,
    findingsPath: "/tmp/findings.json",
    findings: [],
    dismissed: [],
    edits: {},
    ...over,
  };
}

const OPTS = { login: "Yash", dispatchIds: new Set([555]) };

test("dispatchReviewIds takes the stored review id first", () => {
  const ids = dispatchReviewIds([post({ reviewId: 777 })]);
  assert.deepEqual([...ids], [777]);
});

test("dispatchReviewIds parses the id from the review URL of an old post", () => {
  const ids = dispatchReviewIds([
    post(),
    post({ reviewUrl: "https://github.com/o/r/pull/1" }),
  ]);
  assert.deepEqual([...ids], [555]);
});

test("threadOrigin is dispatch when the review id is a Dispatch review", () => {
  assert.equal(
    threadOrigin(comment({ reviewId: 555, author: "yash" }), OPTS),
    "dispatch",
  );
});

test("threadOrigin is bot for a bot author", () => {
  assert.equal(
    threadOrigin(comment({ isBot: true, author: "coderabbitai[bot]" }), OPTS),
    "bot",
  );
});

test("threadOrigin is user for the token login in any case", () => {
  assert.equal(threadOrigin(comment({ author: "yASH" }), OPTS), "user");
});

test("threadOrigin is user when the review id join fails for a post of the user", () => {
  assert.equal(
    threadOrigin(comment({ reviewId: 999, author: "yash" }), OPTS),
    "user",
  );
});

test("threadOrigin is other for another person", () => {
  assert.equal(threadOrigin(comment({ author: "carol" }), OPTS), "other");
});

test("toReReviewThreads skips and counts resolved threads", () => {
  const out = toReReviewThreads(
    [thread({ id: "PRRT_1", isResolved: true }), thread({ id: "PRRT_2" })],
    { login: "yash", posts: [] },
  );
  assert.equal(out.skippedResolved, 1);
  assert.deepEqual(
    out.threads.map((t) => t.id),
    ["PRRT_2"],
  );
});

test("toReReviewThreads drops a thread with no comment", () => {
  const out = toReReviewThreads([thread({ comments: [] })], {
    login: "yash",
    posts: [],
  });
  assert.deepEqual(out.threads, []);
});

test("toReReviewThreads maps the first comment and the newest time", () => {
  const out = toReReviewThreads(
    [
      thread({
        comments: [
          comment({ id: 11, reviewId: 555, originalCommit: SHA_B }),
          comment({ id: 12, createdAt: "2026-12-03T10:00:00Z" }),
          comment({ id: 13, createdAt: "2026-12-02T10:00:00Z" }),
        ],
      }),
    ],
    { login: "yash", posts: [post()] },
  );
  assert.deepEqual(out.threads[0], {
    id: "PRRT_1",
    origin: "dispatch",
    author: "carol",
    path: "src/a.ts",
    line: 10,
    outdated: false,
    firstComment: "Please fix this.",
    firstCommentId: 11,
    diffBase: SHA_B,
    lastCommentAt: "2026-12-03T10:00:00Z",
  });
});

test("toReReviewThreads cuts the first comment to the limit", () => {
  const out = toReReviewThreads(
    [
      thread({
        comments: [comment({ body: "x".repeat(FIRST_COMMENT_MAX + 50) })],
      }),
    ],
    { login: "yash", posts: [] },
  );
  assert.equal(out.threads[0].firstComment.length, FIRST_COMMENT_MAX);
});

test("toReReviewThreads uses the original line and marks outdated when the line is gone", () => {
  const out = toReReviewThreads([thread({ line: null })], {
    login: "yash",
    posts: [],
  });
  assert.equal(out.threads[0].line, 8);
  assert.equal(out.threads[0].outdated, true);
});

test("toReReviewThreads keeps the outdated flag of GitHub", () => {
  const out = toReReviewThreads([thread({ isOutdated: true })], {
    login: "yash",
    posts: [],
  });
  assert.equal(out.threads[0].outdated, true);
});

test("toReReviewThreads keeps the newest threads over the limit, in GitHub order", () => {
  const input = Array.from({ length: THREADS_MAX + 2 }, (_, i) =>
    thread({
      id: `PRRT_${i}`,
      comments: [
        comment({
          createdAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
        }),
      ],
    }),
  );
  const out = toReReviewThreads(input, { login: "yash", posts: [] });
  assert.equal(out.truncated, true);
  assert.equal(out.threads.length, THREADS_MAX);
  assert.equal(out.threads[0].id, "PRRT_2");
  assert.equal(out.threads.at(-1)?.id, `PRRT_${THREADS_MAX + 1}`);
});

test("toReReviewThreads is not truncated at the limit", () => {
  const input = Array.from({ length: THREADS_MAX }, (_, i) =>
    thread({ id: `PRRT_${i}` }),
  );
  const out = toReReviewThreads(input, { login: "yash", posts: [] });
  assert.equal(out.truncated, false);
  assert.equal(out.threads.length, THREADS_MAX);
});

test("bodyItems makes one dispatch item for each body finding", () => {
  const items = bodyItems(
    [post({ bodyFindingIds: ["f1", "gone"] })],
    [
      run({
        findings: [
          {
            id: "f1",
            file: "src/b.ts",
            line: 4,
            severity: "nit",
            comment: "Rename this.",
            reason: "r",
          },
        ],
      }),
    ],
  );
  assert.deepEqual(items, [
    {
      id: "body:f1",
      origin: "dispatch",
      author: "Dispatch",
      path: "src/b.ts",
      line: 4,
      outdated: false,
      firstComment: "Rename this.",
      firstCommentId: null,
      diffBase: SHA_A,
      lastCommentAt: "2026-12-01T09:00:00.000Z",
    },
  ]);
});

test("bodyItems uses the edited comment that was posted", () => {
  const items = bodyItems(
    [post({ bodyFindingIds: ["f1"] })],
    [
      run({
        edits: { f1: "Edited text." },
        findings: [
          {
            id: "f1",
            file: "src/b.ts",
            line: 4,
            severity: "nit",
            comment: "Rename this.",
            reason: "r",
          },
        ],
      }),
    ],
  );
  assert.equal(items[0].firstComment, "Edited text.");
});

test("bodyItems skips a post whose run is gone", () => {
  assert.deepEqual(
    bodyItems([post({ runId: "gone", bodyFindingIds: ["f1"] })], [run()]),
    [],
  );
});

test("bodyItems keeps the latest post for a repeated finding id", () => {
  const finding = {
    id: "f1",
    file: "src/b.ts",
    line: 4,
    severity: "nit" as const,
    comment: "c",
    reason: "r",
  };
  const items = bodyItems(
    [
      post({
        id: "p2",
        runId: "r2",
        headSha: SHA_B,
        postedAt: "2026-12-02T09:00:00Z",
        bodyFindingIds: ["f1"],
      }),
      post({ bodyFindingIds: ["f1"] }),
    ],
    [run({ findings: [finding] }), run({ id: "r2", findings: [finding] })],
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].diffBase, SHA_B);
});

test("lastChecks reads only finished re-review runs", () => {
  const verdicts = [
    {
      threadId: "PRRT_1",
      verdict: "handled" as const,
      reason: "r",
      proven: true,
    },
  ];
  const checks = lastChecks([
    run({ id: "a", verdicts }),
    run({ id: "b", kind: "re-review", status: "running", verdicts }),
    run({ id: "c", kind: "re-review", status: "failed", verdicts }),
  ]);
  assert.equal(checks.size, 0);
});

test("lastChecks counts a capped run and the latest run wins", () => {
  const verdicts = [
    {
      threadId: "PRRT_1",
      verdict: "partly" as const,
      reason: "r",
      proven: false,
    },
  ];
  const checks = lastChecks([
    run({
      id: "b",
      kind: "re-review",
      status: "capped",
      headSha: SHA_B,
      startedAt: "2026-12-02T08:00:00.000Z",
      verdicts,
    }),
    run({ id: "a", kind: "re-review", status: "done", verdicts }),
  ]);
  assert.deepEqual(checks.get("PRRT_1"), {
    head: SHA_B,
    at: "2026-12-02T08:00:00.000Z",
  });
});

test("lastChecks has no entry for a thread with no verdict", () => {
  const checks = lastChecks([run({ kind: "re-review", verdicts: [] })]);
  assert.equal(checks.has("PRRT_1"), false);
});

test("isDue with no check is due only when the head moved past the diff base", () => {
  const t = { diffBase: SHA_A, lastCommentAt: "2026-12-01T10:00:00Z" };
  assert.equal(isDue(t, undefined, SHA_B), true);
  assert.equal(isDue(t, undefined, SHA_A), false);
});

test("isDue is due when the last check is not the head", () => {
  const t = { diffBase: SHA_A, lastCommentAt: "2026-12-01T10:00:00Z" };
  assert.equal(
    isDue(t, { head: SHA_A, at: "2026-12-02T00:00:00.000Z" }, SHA_B),
    true,
  );
});

test("isDue is due for a comment newer than the last check", () => {
  const t = { diffBase: SHA_A, lastCommentAt: "2026-12-02T10:00:01Z" };
  assert.equal(
    isDue(t, { head: SHA_B, at: "2026-12-02T10:00:00.000Z" }, SHA_B),
    true,
  );
});

test("isDue is not due with no new commit and no new comment", () => {
  const t = { diffBase: SHA_A, lastCommentAt: "2026-12-02T10:00:00Z" };
  assert.equal(
    isDue(t, { head: SHA_B, at: "2026-12-02T10:00:00.000Z" }, SHA_B),
    false,
  );
});

test("trimComments keeps a short list", () => {
  assert.deepEqual(trimComments([1, 2, 3]), [1, 2, 3]);
});

test("trimComments keeps the first and the newest over the limit", () => {
  const list = Array.from({ length: 30 }, (_, i) => i);
  const out = trimComments(list);
  assert.equal(out.length, COMMENTS_MAX);
  assert.equal(out[0], 0);
  assert.deepEqual(out.slice(1), list.slice(30 - (COMMENTS_MAX - 1)));
});

test("trimComments with a limit of one keeps the first", () => {
  assert.deepEqual(trimComments([1, 2, 3], 1), [1]);
});

test("a later reply of the user does not move lastCommentAt, a reply of the author does", () => {
  const input = [
    thread({
      comments: [
        comment({ author: "yash", createdAt: "2026-12-01T10:00:00Z" }),
        comment({ id: 2, author: "dev", createdAt: "2026-12-02T10:00:00Z" }),
        comment({ id: 3, author: "Yash", createdAt: "2026-12-03T10:00:00Z" }),
      ],
    }),
  ];
  const out = toReReviewThreads(input, { login: "yash", posts: [] });
  assert.equal(out.threads[0].lastCommentAt, "2026-12-02T10:00:00Z");
});
