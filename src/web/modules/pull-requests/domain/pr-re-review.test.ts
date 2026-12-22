import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ReReviewThread,
  ThreadVerdict,
} from "../../../../shared/pr-re-review.js";
import {
  draftForVerdict,
  replyDraftError,
  replyFailureText,
  threadGroups,
  replyDraft,
  postRequest,
  summaryText,
  summaryLine,
  verdictMenuLabel,
  verdictChange,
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
        replyDraft({ ...thread, origin }, { ...verdict, verdict: kind }, kind)
          .selected,
        ["dispatch", "user"].includes(origin) &&
          ["partly", "not-handled"].includes(kind),
      );
    }
  }
  assert.equal(replyDraft(thread, verdict, verdict.verdict).text, "missing");
  assert.equal(
    replyDraft(thread, { ...verdict, reply: "y".repeat(2000) }, verdict.verdict)
      .text.length,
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
  assert.equal(summaryText({ ...run, threads: [] }), "");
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
      { runId: "r", replyThreadIds: ["t"], reviewUrl: "", partial: true },
      { runId: "r", replyThreadIds: ["a"], reviewUrl: "", partial: true },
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
    [{ runId: "r", replyThreadIds: ["t"], reviewUrl: "", partial: true }],
    {},
    null,
    [],
    null,
  );
  assert.equal(plan.progress, "1 of 2 replies posted.");
  assert.deepEqual(plan.request.replies, [{ threadId: "a", body: "missing" }]);
  assert.equal(plan.request.summary, undefined);
});

test("a completed replies-only post never offers a retry", () => {
  const run = { id: "r", threads: [thread], verdicts: [verdict], findings: [] };
  for (const partial of [false, undefined]) {
    const plan = replyPlan(
      run,
      [{ runId: "r", replyThreadIds: ["a"], reviewUrl: "", partial }],
      {},
      null,
      [],
      null,
    );
    assert.equal(plan.progress, null);
  }
});
test("a verdict override does not select a reply or reuse contradictory text", () => {
  for (const verdicts of [
    [],
    [
      {
        ...verdict,
        verdict: "handled" as const,
        reason: "already fixed",
        reply: "thanks",
      },
    ],
  ]) {
    const run = {
      id: "r",
      threads: [thread],
      verdicts,
      verdictEdits: { t: "not-handled" as const },
      findings: [],
    };
    const row = threadGroups(run)[0].rows[0];
    assert.equal(row.draft.selected, false);
    assert.equal(row.draft.text, "");
    assert.doesNotMatch(summaryText(run), /already fixed/);
    assert.deepEqual(
      replyPlan(run, [], {}, null, [], null).request.replies,
      [],
    );
  }
  for (const [model, override] of [
    ["not-handled", "handled"],
    ["not-handled", "not-correct"],
    ["partly", "not-handled"],
    ["partly", "partly"],
  ] as const) {
    const run = {
      threads: [thread],
      verdicts: [{ ...verdict, verdict: model }],
      verdictEdits: { t: override },
      findings: [],
    };
    const changed = threadGroups(run).flatMap((group) => group.rows)[0];
    assert.deepEqual(changed.draft, { selected: false, text: "" });
    assert.deepEqual(
      replyPlan({ ...run, id: "r" }, [], {}, null, [], null).request.replies,
      [],
    );
  }
});
test("summary fits whole lines and counts kept and undecided problems", () => {
  const findings = ["a", "b", "c"].map((id) => ({
    id,
    file: "a",
    line: 1,
    severity: "nit" as const,
    reason: "",
    comment: "",
  }));
  const threads = Array.from({ length: 80 }, (_, i) => ({
    ...thread,
    id: String(i),
  }));
  const text = summaryText({
    threads,
    verdicts: threads.map((t) => ({
      ...verdict,
      threadId: t.id,
      reason: "x".repeat(500),
    })),
    findings,
    kept: ["a", "b"],
    dismissed: ["b"],
  });
  assert.match(text, /2 new problems\./);
  assert.ok(text.length <= 4000);
  const lines = text.split("\n");
  assert.equal(
    lines.at(-1),
    "and " + String(80 - (lines.length - 2)) + " more",
  );
});
test("reply validation checks invisible text and both size limits", () => {
  const request = {
    runId: "r",
    findingIds: [],
    replies: [{ threadId: "t", body: "a".repeat(2000) }],
    summary: "b".repeat(4000),
  };
  assert.equal(replyDraftError(request), null);
  for (const body of [" ", "\u200b", "x".repeat(2001)])
    assert.ok(
      replyDraftError({ ...request, replies: [{ threadId: "t", body }] }),
    );
  for (const summary of ["", " ".repeat(3), "x".repeat(4001)])
    assert.ok(replyDraftError({ ...request, summary }));
});
test("reply failures preserve GitHub text and map only the two refusal codes", () => {
  assert.equal(
    replyFailureText("refused", true),
    "A reply could not be posted. GitHub said: refused",
  );
  assert.equal(
    replyFailureText("timeout", false),
    "The review could not be posted. GitHub said: timeout",
  );
  assert.match(replyFailureText("head-moved", false), /new commits/);
  assert.match(replyFailureText("pr-not-open", false), /no longer open/);
});
test("comment and approval actions reflect what will be posted", () => {
  assert.equal(reReviewLabel(0, false, false), "Approve");
  assert.equal(reReviewLabel(1, false, false), "Post 1");
  assert.equal(reReviewCopy("o/r", 2, false, 0).title, "Post 2 to o/r?");
  assert.equal(reReviewCopy("o/r", 0, true, 0).confirm, "Approve");
});

test("changing a verdict replaces generated text but keeps a typed reply and its selection", () => {
  const run = { threads: [thread], findings: [], verdicts: [verdict] };
  const original = replyDraft(thread, verdict, "not-handled");
  assert.deepEqual(draftForVerdict(run, "t", "handled", original), {
    selected: false,
    text: "",
  });
  const custom = { selected: true, text: "Please test this" };
  assert.deepEqual(draftForVerdict(run, "t", "not-correct", custom), custom);
  const typed = { selected: false, text: "My own words" };
  assert.deepEqual(draftForVerdict(run, "t", "handled", typed), typed);
  assert.deepEqual(
    draftForVerdict(run, "t", "handled", { selected: true, text: "  " }),
    { selected: false, text: "" },
  );
});

test("empty selected replies do not block posting other replies", () => {
  const request = postRequest(
    "r",
    {
      a: { selected: true, text: "\u200b" },
      b: { selected: true, text: "OK" },
    },
    [],
    { selected: false, text: "" },
    "COMMENT",
  );
  assert.deepEqual(request.replies, [{ threadId: "b", body: "OK" }]);
  assert.equal(replyDraftError(request), null);
});

test("bare verdict labels never fill an automatic reply", () => {
  for (const label of [
    "Handled",
    "Not correct",
    "Not handled",
    "Partly handled",
  ]) {
    const answer = { ...verdict, reply: label, reason: label };
    assert.deepEqual(replyDraft(thread, answer, answer.verdict), {
      selected: false,
      text: "",
    });
  }
});

test("summary omits empty counts and shares its first line with the comment", () => {
  const empty = { threads: [], findings: [], skippedResolved: 0 };
  assert.equal(summaryLine(empty), "");
  assert.equal(
    summaryLine({ ...empty, skippedResolved: 1 }),
    "1 resolved thread skipped.",
  );
  const one = {
    threads: [thread],
    verdicts: [verdict],
    findings: [],
    skippedResolved: 2,
  };
  assert.equal(
    summaryLine(one),
    "1 thread: 1 not handled. 2 resolved threads skipped.",
  );
  assert.equal(summaryText(one).split("\n")[0], summaryLine(one));
  const finding = {
    id: "n",
    file: "f",
    line: 2,
    severity: "nit" as const,
    reason: "x",
    comment: "y",
  };
  assert.equal(
    summaryLine({ ...empty, findings: [finding, { ...finding, id: "n2" }] }),
    "2 new problems.",
  );
  const threads = Array.from({ length: 80 }, (_, i) => ({
    ...thread,
    id: String(i),
  }));
  const verdicts = threads
    .filter((t) => t.id !== "68")
    .map((t): ThreadVerdict => ({
      ...verdict,
      threadId: t.id,
      verdict:
        Number(t.id) < 34
          ? "not-handled"
          : Number(t.id) < 57
            ? "partly"
            : Number(t.id) < 68
              ? "not-correct"
              : "handled",
    }));
  const many = { threads, verdicts, findings: [finding], skippedResolved: 2 };
  assert.equal(
    summaryLine(many),
    "80 threads: 34 not handled, 23 partly handled, 11 not correct, 1 no verdict, 11 handled. 1 new problem. 2 resolved threads skipped.",
  );
  assert.equal(summaryText(many).split("\n")[0], summaryLine(many));
});
test("the verdict button distinguishes a user edit from the review agent", () => {
  assert.deepEqual(verdictMenuLabel("not-handled", false, "a.ts:1"), {
    label: "Not handled",
    accessibleName: "Verdict of the review agent for a.ts:1: Not handled",
    changed: false,
  });
  assert.deepEqual(verdictMenuLabel("handled", true, "a.ts:1"), {
    label: "Handled",
    accessibleName: "Your verdict for a.ts:1: Handled",
    changed: true,
  });
  assert.equal(verdictMenuLabel("none", false, "a.ts:1").label, "No verdict");
});

test("choosing the agent verdict again leaves the automatic reply and edit untouched", () => {
  const [row] = threadGroups({
    threads: [thread],
    verdicts: [verdict],
    findings: [],
  })[0].rows;
  assert.equal(row.draft.selected, true);
  assert.equal(verdictChange("not-handled", row.kind, row.byUser), undefined);
  assert.equal(verdictChange("partly", row.kind, row.byUser), "partly");
  assert.equal(verdictChange("original", "partly", true), null);
  assert.equal(verdictChange("not-handled", "partly", true), "not-handled");
});
