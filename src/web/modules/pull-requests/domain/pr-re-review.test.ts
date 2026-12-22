import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ReReviewThread,
  ThreadVerdict,
} from "../../../../shared/pr-re-review.js";
import {
  threadGroups,
  replyDraft,
  postRequest,
  summaryText,
  partialText,
  replyPlan,
  reReviewCopy,
  reReviewLabel,
} from "./pr-re-review.js";
const thread: ReReviewThread = {
  id: "t",
  path: "a",
  line: 1,
  origin: "dispatch",
  author: "ana",
  firstComment: "x".repeat(500),
  firstCommentId: 1,
  diffBase: "base",
  lastCommentAt: "",
  outdated: false,
};
const verdict: ThreadVerdict = {
  threadId: "t",
  verdict: "not-handled",
  reason: "missing",
  proven: false,
};
test("only open issues from Dispatch or the user start selected", () => {
  for (const origin of ["dispatch", "user", "bot", "other"] as const) {
    for (const kind of [
      "handled",
      "partly",
      "not-handled",
      "not-correct",
    ] as const) {
      assert.equal(
        replyDraft({ ...thread, origin }, verdict, kind).selected,
        ["dispatch", "user"].includes(origin) &&
          ["partly", "not-handled"].includes(kind),
      );
    }
  }
  assert.equal(replyDraft(thread, verdict, null).text, "missing");
  assert.equal(
    replyDraft(thread, { ...verdict, reply: "y".repeat(2000) }, null).text
      .length,
    2000,
  );
});
test("body items and unchecked drafts never post", () => {
  const draft = { selected: true, text: "reply" };
  assert.deepEqual(
    postRequest(
      "r",
      { "body:x": draft, t: draft, b: { ...draft, selected: false } },
      [],
      { ...draft, selected: false },
      "COMMENT",
    ),
    {
      runId: "r",
      replies: [{ threadId: "t", body: "reply" }],
      findingIds: [],
      event: "COMMENT",
    },
  );
});
test("summary and groups include missing verdicts and user changes", () => {
  const run = { threads: [thread], verdicts: [verdict], findings: [] };
  assert.match(summaryText(run), /a:1.*missing/);
  assert.deepEqual(
    threadGroups({ ...run, verdictEdits: { t: "handled" } }).map(
      (g) => g.rows.length,
    ),
    [0, 0, 0, 0, 1],
  );
  assert.match(summaryText({ ...run, threads: [] }), /0 threads/);
  const many = Array.from({ length: 80 }, (_, i) => ({
    ...thread,
    id: String(i),
  }));
  assert.match(
    summaryText({ ...run, threads: many }),
    /80 threads.*80 no verdict/,
  );
});
test("partial post and moved head have distinct actions", () => {
  assert.equal(partialText(3, 5), "3 of 5 replies posted.");
  assert.equal(reReviewLabel(2, true, true), "Re-review");
  assert.equal(reReviewLabel(2, true, false), "Post the rest");
});

test("a retry keeps the original request and counts saved replies across attempts", () => {
  const retry = postRequest(
    "r",
    {
      t: { selected: true, text: "edited" },
      a: { selected: true, text: "second" },
      b: { selected: true, text: "third" },
    },
    ["f"],
    { selected: true, text: "summary" },
    "APPROVE",
  );
  const plan = replyPlan(
    { id: "r", threads: [thread], verdicts: [verdict], findings: [] },
    [
      { runId: "r", replyThreadIds: ["t"], reviewUrl: "" },
      { runId: "r", replyThreadIds: ["a"], reviewUrl: "" },
    ],
    {},
    null,
    [],
    retry,
  );
  assert.equal(plan.request, retry);
  assert.equal(plan.progress, "2 of 3 replies posted.");
  assert.equal(plan.remaining, 3);
  assert.equal(
    reReviewCopy("org/repo", 3, true, 1).confirm,
    "Approve and post 3",
  );
});

test("reload excludes saved replies and leaves the generated summary off", () => {
  const plan = replyPlan(
    {
      id: "r",
      threads: [thread, { ...thread, id: "a" }],
      verdicts: [verdict, { ...verdict, threadId: "a" }],
      findings: [],
    },
    [{ runId: "r", replyThreadIds: ["t"], reviewUrl: "" }],
    {},
    null,
    [],
    null,
  );
  assert.equal(plan.progress, "1 of 2 replies posted.");
  assert.deepEqual(plan.request.replies, [{ threadId: "a", body: "missing" }]);
  assert.equal(plan.request.summary, undefined);
});
