import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PrReviewSession,
  ReviewFinding,
  ReviewPost,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import {
  REVIEW_MODELS,
  REVIEW_EFFORTS,
  reviewContextLine,
  restartExtras,
  anyRunActive,
  approveBlock,
  CAP_RANGE_TEXT,
  capRefusal,
  commentProblem,
  runApproved,
  doneCostLine,
  formatElapsed,
  isMine,
  overCapNotice,
  parseCapUsd,
  postedReviewUrl,
  prReviewStatus,
  reviewScreen,
  reviewStage,
  reviewStatusChip,
  runningCostLine,
  runningTitle,
  sessionStatusText,
  sessionStatusTone,
  sortBySeverity,
  showReReviewStart,
  startHelperText,
  startRefusal,
  reviewChatCard,
  reviewDefaults,
  reviewRefusalTarget,
  reviewLookupReady,
  showsReviewAccount,
  showsChatCapNote,
  reviewStartAccount,
  reviewPicksChanged,
  playbookRefusal,
} from "./pr-review.js";
import {
  hasLiveSession,
  isStreamCard,
} from "../../../../shared/stream-session.js";
import { composerState } from "../../../../shared/composer-state.js";
import { chatStatus } from "../../../../shared/chat-view.js";

test("a capped review needs a refused send or a held or failed message to show Raise cap", () => {
  const restarted = { state: "held", reason: "restart" } as const;
  const failed = { state: "failed", reason: "cap-reached" } as const;
  for (const [status, cost, refusedAt, rows, expected] of [
    ["capped", 2, null, [], false],
    ["done", 3, null, [], false],
    ["capped", 2, null, [{ state: "waiting" }, { state: "sending" }], false],
    ["capped", 2, 3, [], true],
    ["done", 3, 3, [], true],
    ["done", 4, 2, [], false],
    ["capped", 2, null, [restarted], true],
    ["done", 3, null, [restarted], true],
    ["done", 4, null, [{ state: "waiting" }, failed], true],
    ["running", 2, 3, [], false],
    ["done", 2, null, [restarted], false],
    ["done", 2, null, [failed], false],
  ] as const) {
    assert.equal(
      showsChatCapNote(run({ status, capUsd: 3 }), cost, refusedAt, rows),
      expected,
      JSON.stringify({ status, cost, refusedAt, rows }),
    );
  }
});

test("reviews offer only Opus 5.5, Sonnet 5.5 and Fable 5.2", () => {
  assert.deepEqual(
    REVIEW_MODELS.map((m) => m.id),
    ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-2"],
  );
});

test("the effort picker includes all levels that a review can store", () => {
  for (const effort of ["low", "medium", "high", "xhigh", "max"])
    assert.ok(REVIEW_EFFORTS.some((e) => e.id === effort));
});

function finding(
  id: string,
  severity: ReviewFinding["severity"],
  over: Partial<ReviewFinding> = {},
): ReviewFinding {
  return {
    id,
    file: "a.ts",
    line: 1,
    severity,
    comment: "c",
    reason: "r",
    ...over,
  };
}

function run(over: Partial<ReviewRun> = {}): ReviewRun {
  return {
    id: "r1",
    headSha: "a1b2c3d4",
    playbook: "Review a pull request",
    model: "claude-opus-5-5",
    effort: "high",
    capUsd: 3,
    status: "done",
    startedAt: "2026-12-05T10:00:00.000Z",
    finishedAt: "2026-12-05T10:03:12.000Z",
    costAtStartUsd: 0,
    costUsd: 0.84,
    findingsPath: "/f.json",
    findings: [],
    dismissed: [],
    edits: {},
    ...over,
  };
}

function session(
  runs: ReviewRun[],
  over: Partial<PrReviewSession> = {},
): PrReviewSession {
  return {
    id: "acme__api__412",
    owner: "acme",
    repo: "api",
    number: 412,
    author: "ana",
    isMine: false,
    repoPath: "/r",
    worktreePath: "/w",
    tmuxSession: "dsp-pr-api-412",
    state: "live",
    latestHeadSha: "a1b2c3d4",
    runs,
    posts: [],
    ...over,
  };
}

function post(runId: string, inline: string[], body: string[]): ReviewPost {
  return {
    id: "p1",
    runId,
    headSha: "a1b2c3d4",
    postedAt: "2026-12-05T11:00:00.000Z",
    reviewUrl: "https://github.com/acme/api/pull/412#r",
    inlineFindingIds: inline,
    bodyFindingIds: body,
    body: "",
  };
}

test("re-review stays available while details load or there are comments or prior posts", () => {
  const empty = { reviewCommentCount: 0 };
  const comments = { reviewCommentCount: 2 };
  const noPosts = session([]);
  const posted = session([run()], { posts: [post("r1", [], ["f1"])] });
  assert.equal(showReReviewStart(null, undefined), true);
  assert.equal(showReReviewStart(empty, noPosts), false);
  assert.equal(showReReviewStart(empty, posted), true);
  assert.equal(showReReviewStart(comments, noPosts), true);
  assert.equal(showReReviewStart(empty, undefined), false);
  assert.equal(showReReviewStart(empty, null), false);
  assert.equal(showReReviewStart(comments, undefined), true);
});

test("the row status follows the plan rule in order", () => {
  assert.deepEqual(prReviewStatus(undefined), { kind: "not-reviewed" });
  assert.deepEqual(prReviewStatus(session([])), { kind: "not-reviewed" });
  assert.deepEqual(prReviewStatus(session([run({ status: "starting" })])), {
    kind: "running",
  });
  assert.deepEqual(prReviewStatus(session([run({ status: "running" })])), {
    kind: "running",
  });
  assert.deepEqual(prReviewStatus(session([run({ status: "failed" })])), {
    kind: "failed",
  });
  assert.deepEqual(
    prReviewStatus(session([run()], { latestHeadSha: "ffff" })),
    { kind: "new-commits" },
  );
  assert.deepEqual(
    prReviewStatus(
      session([run()], { posts: [post("r1", ["a", "b"], ["c"])] }),
    ),
    { kind: "posted", count: 3 },
  );
});

test("a post for an earlier run does not count as posted", () => {
  const runs = [run({ id: "r0" }), run({ findings: [finding("a", "nit")] })];
  assert.deepEqual(
    prReviewStatus(session(runs, { posts: [post("r0", ["x"], [])] })),
    { kind: "findings", count: 1 },
  );
});

test("the findings count leaves out dismissed and fixed findings", () => {
  const r = run({
    findings: [
      finding("a", "blocker"),
      finding("b", "nit"),
      finding("c", "nit", { state: "fixed" }),
      finding("d", "should-fix", { state: "open" }),
    ],
    dismissed: ["b"],
  });
  assert.deepEqual(prReviewStatus(session([r])), {
    kind: "findings",
    count: 2,
  });
});

test("each status has its chip label", () => {
  assert.deepEqual(
    [
      { kind: "not-reviewed" } as const,
      { kind: "running" } as const,
      { kind: "findings", count: 1 } as const,
      { kind: "findings", count: 5 } as const,
      { kind: "new-commits" } as const,
      { kind: "posted", count: 4 } as const,
      { kind: "failed" } as const,
    ].map((s) => reviewStatusChip(s).label),
    [
      "Not reviewed",
      "Running",
      "1 finding",
      "5 findings",
      "New commits",
      "Posted 4",
      "Failed",
    ],
  );
});

test("the screen is main without a run, running while active or capped, else findings", () => {
  assert.equal(reviewScreen(null), "main");
  assert.equal(reviewScreen(session([])), "main");
  assert.equal(reviewScreen(session([run({ status: "starting" })])), "running");
  assert.equal(reviewScreen(session([run({ status: "capped" })])), "running");
  assert.equal(reviewScreen(session([run({ status: "waiting" })])), "running");
  assert.equal(reviewScreen(session([run({ status: "failed" })])), "findings");
  assert.equal(reviewScreen(session([run({ status: "stopped" })])), "findings");
});

test("the list polls only while a last run is active or waiting", () => {
  assert.equal(anyRunActive(undefined), false);
  assert.equal(anyRunActive([session([run()])]), false);
  assert.equal(
    anyRunActive([
      session([run({ status: "running" }), run({ status: "done" })]),
      session([run({ status: "starting" })]),
    ]),
    true,
  );
  assert.equal(anyRunActive([session([run({ status: "waiting" })])]), true);
  assert.equal(anyRunActive([session([run({ status: "capped" })])]), false);
});

test("findings sort blocker, should fix, nit and keep order inside", () => {
  assert.deepEqual(
    sortBySeverity([
      finding("n", "nit"),
      finding("s1", "should-fix"),
      finding("b", "blocker"),
      finding("s2", "should-fix"),
    ]).map((f) => f.id),
    ["b", "s1", "s2", "n"],
  );
});

test("elapsed time reads seconds, minutes and hours", () => {
  assert.equal(formatElapsed(-5), "0s");
  assert.equal(formatElapsed(42_000), "42s");
  assert.equal(formatElapsed(102_000), "1m 42s");
  assert.equal(formatElapsed(3_720_000), "1h 2m");
});

test("the cost lines match the mock", () => {
  const now = Date.parse("2026-12-05T10:01:42.000Z");
  assert.equal(
    runningCostLine(
      run({ status: "running", finishedAt: undefined, costUsd: 0.31 }),
      now,
    ),
    "1m 42s · $0.31 of $3.00 · Opus 5.5, high · Review a pull request",
  );
  assert.equal(
    doneCostLine(run(), now),
    "Took 3m 12s · $0.84 · Opus 5.5, high · Review a pull request",
  );
});

test("the running cost line adds the cost of the turn in progress", () => {
  const now = Date.parse("2026-12-05T10:04:10.000Z");
  const live = run({ status: "running", finishedAt: undefined, costUsd: 0.12 });
  assert.equal(
    runningCostLine(live, now, 0.04),
    "4m 10s · $0.16 of $3.00 (this turn $0.04) · Opus 5.5, high · Review a pull request",
  );
  assert.equal(
    runningCostLine(live, now, 0),
    "4m 10s · $0.12 of $3.00 · Opus 5.5, high · Review a pull request",
  );
  assert.equal(
    runningCostLine(live, now, undefined),
    "4m 10s · $0.12 of $3.00 · Opus 5.5, high · Review a pull request",
  );
});

test("a finished run above its cap says so", () => {
  assert.equal(
    overCapNotice(run({ costUsd: 3.42, capUsd: 3 })),
    "This run cost $3.42, above its cap of $3.00.",
  );
  assert.equal(
    overCapNotice(run({ status: "capped", costUsd: 3.02, capUsd: 3 })),
    "This run cost $3.02, above its cap of $3.00.",
  );
  assert.equal(
    overCapNotice(run({ status: "failed", costUsd: 3.5, capUsd: 3 })),
    "This run cost $3.50, above its cap of $3.00.",
  );
});

test("the over cap notice shows more cost decimals when two would match the cap", () => {
  assert.equal(
    overCapNotice(run({ costUsd: 0.012, capUsd: 0.01 })),
    "This run cost $0.012, above its cap of $0.01.",
  );
  assert.equal(
    overCapNotice(run({ costUsd: 3.0001, capUsd: 3 })),
    "This run cost $3.0001, above its cap of $3.00.",
  );
});

test("the over cap notice is absent at or below the cap or while the run goes on", () => {
  assert.equal(overCapNotice(run({ costUsd: 3, capUsd: 3 })), null);
  assert.equal(overCapNotice(run({ costUsd: 0.84, capUsd: 3 })), null);
  for (const status of ["starting", "running", "waiting"] as const) {
    assert.equal(
      overCapNotice(run({ status, costUsd: 3.42, capUsd: 3 })),
      null,
    );
  }
});

test("the spend cap parses dollars and refuses other text", () => {
  assert.equal(parseCapUsd("$3.00"), 3);
  assert.equal(parseCapUsd(" 4.5 "), 4.5);
  assert.equal(parseCapUsd("$ 10"), 10);
  assert.equal(parseCapUsd("0"), null);
  assert.equal(parseCapUsd(""), null);
  assert.equal(parseCapUsd("3e2"), null);
  assert.equal(parseCapUsd("-1"), null);
});

test("the session status reads stopped, starting, working, capped or idle", () => {
  assert.equal(sessionStatusText(session([], { state: "stopped" })), "Stopped");
  assert.equal(
    sessionStatusText(session([], { state: "starting" })),
    "Starting",
  );
  assert.equal(
    sessionStatusText(session([run({ status: "running" })])),
    "Working",
  );
  assert.equal(
    sessionStatusText(session([run({ status: "capped" })])),
    "Stopped at the spend cap",
  );
  assert.equal(sessionStatusText(session([run()])), "Idle, waits for you");
  assert.equal(
    sessionStatusText(session([run({ status: "failed" })])),
    "Stopped",
  );
});

test("the chat of a failed run reads as stopped until a new turn runs", () => {
  const failed = session([run({ status: "failed" })]);
  assert.equal(chatStatus(reviewChatCard(failed, undefined))?.label, "Stopped");
  assert.equal(chatStatus(reviewChatCard(failed, "idle"))?.label, "Stopped");
  assert.equal(chatStatus(reviewChatCard(failed, "running"))?.label, "Working");
  assert.equal(
    composerState(reviewChatCard(failed, "idle"), { requests: [] }).enabled,
    true,
  );
  assert.equal(
    chatStatus(reviewChatCard(session([run()]), "idle"))?.label,
    "Idle",
  );
});

test("the chat card carries the review's account, pending account and pin", () => {
  const card = reviewChatCard(
    session([run()], {
      claudeAccountId: "a2",
      pendingClaudeAccountId: "a3",
      accountPinned: true,
    }),
    "running",
  );
  assert.equal(card.claudeAccountId, "a2");
  assert.equal(card.pendingClaudeAccountId, "a3");
  assert.equal(card.accountPinned, true);
  const plain = reviewChatCard(session([run()]), "idle");
  for (const key of [
    "claudeAccountId",
    "pendingClaudeAccountId",
    "accountPinned",
  ]) {
    assert.equal(key in plain, false, key);
  }
});

test("the chat account control hides only on a stopped review", () => {
  assert.equal(showsReviewAccount(session([run()])), true);
  assert.equal(
    showsReviewAccount(session([run()], { state: "starting" })),
    true,
  );
  assert.equal(
    showsReviewAccount(session([run()], { state: "stopped" })),
    false,
  );
});

test("the review start preselects a queued pick, else the pinned account, else none", () => {
  assert.equal(reviewStartAccount(undefined), undefined);
  assert.equal(
    reviewStartAccount({ claudeAccountId: "a1", accountPinned: undefined }),
    undefined,
  );
  assert.equal(
    reviewStartAccount({ claudeAccountId: "a1", accountPinned: true }),
    "a1",
  );
  assert.equal(
    reviewStartAccount({
      claudeAccountId: "a1",
      pendingClaudeAccountId: "a4",
      accountPinned: true,
    }),
    "a4",
  );
});

test("the start helper names the case, file, head and what the spend cap does", () => {
  assert.equal(
    startHelperText({
      mine: false,
      playbookSlug: "review-pull-request",
      headSha: "a1b2c3d4e5",
    }),
    "For a colleague's pull request. File: ~/.dispatch/playbooks/review-pull-request.md. Start opens a Claude Code chat in its own worktree of head a1b2c3d. The review stops at the end of the model message that passes the spend cap. No card and no board.",
  );
  assert.equal(
    startHelperText({
      mine: true,
      playbookSlug: undefined,
      headSha: null,
    }),
    "For your own pull request. Start opens a Claude Code chat in its own worktree. The review stops at the end of the model message that passes the spend cap. No card and no board.",
  );
  assert.equal(
    startHelperText({
      mine: false,
      playbookSlug: "review-pull-request",
      headSha: "a1b2c3d4e5",
      closed: true,
    }),
    "The pull request is no longer open on GitHub.",
  );
});

test("a pull request is mine only for a matching non-empty login", () => {
  assert.equal(isMine("Octo", "octo"), true);
  assert.equal(isMine("ana", "octo"), false);
  assert.equal(isMine("", ""), false);
  assert.equal(isMine("octo", null), false);
});

test("a review chat reads as a stream card on the review session, finished once the review stops", () => {
  const live = reviewChatCard(
    { id: "o__r__7", state: "live", runs: [] },
    "running",
  );
  assert.deepEqual(live, {
    id: "o__r__7",
    activeSessionId: "review:o__r__7",
    sessionRuntime: "stream",
    sessionLost: false,
    state: "working",
  });
  assert.equal(isStreamCard(live), true);
  assert.equal(hasLiveSession(live), true);
  assert.deepEqual(composerState(live, { requests: [] }), { enabled: true });
  const stopped = reviewChatCard(
    { id: "o__r__7", state: "stopped", runs: [] },
    undefined,
  );
  assert.equal(stopped.state, "idle");
  assert.equal(hasLiveSession(stopped), false);
  assert.equal(composerState(stopped, { requests: [] }).enabled, false);
});

test("a capped run is capped before any other status", () => {
  assert.deepEqual(
    reviewStage(
      session([run({ status: "capped" })], { latestHeadSha: "ffff" }),
      run({ status: "capped" }),
    ),
    { kind: "capped", title: "Stopped at the $3.00 spend cap" },
  );
});

test("a run whose turn ended before the findings were done is waiting before any other status", () => {
  const waiting = run({ status: "waiting" });
  assert.deepEqual(
    reviewStage(session([waiting], { latestHeadSha: "ffff" }), waiting),
    {
      kind: "waiting",
      title: `Waiting for you at ${waiting.headSha.slice(0, 7)}`,
    },
  );
});

test("a waiting run with an error says Claude stopped, not waiting, and is not failed", () => {
  const crashed = run({ status: "waiting", error: "Claude exited." });
  assert.deepEqual(reviewStage(session([crashed]), crashed), {
    kind: "waiting",
    title: `Claude stopped at ${crashed.headSha.slice(0, 7)}`,
  });
  assert.equal(runningTitle(crashed), "Claude stopped at a1b2c3d");
  assert.equal(sessionStatusText(session([crashed])), "Claude stopped");
  assert.equal(reviewScreen(session([crashed])), "running");
  assert.equal(prReviewStatus(session([crashed])).kind, "findings");
});

test("an active run is reviewing at its head", () => {
  const r = run({ status: "running", headSha: "0123456789" });
  assert.deepEqual(reviewStage(session([r]), r), {
    kind: "running",
    title: "Reviewing at 0123456",
  });
});

test("a failed run names its head", () => {
  const r = run({ status: "failed", headSha: "0123456789" });
  assert.deepEqual(reviewStage(session([r]), r), {
    kind: "failed",
    title: "Review failed at 0123456",
  });
});

test("a head that moved since the run names the new head", () => {
  const r = run({ findings: [finding("a", "blocker")] });
  assert.deepEqual(
    reviewStage(session([r], { latestHeadSha: "89abcdef01" }), r),
    { kind: "head-moved", title: "Head moved to 89abcde since the review" },
  );
});

test("a run without findings has nothing to post", () => {
  const r = run({ headSha: "0123456789" });
  assert.deepEqual(
    reviewStage(session([r], { latestHeadSha: "0123456789" }), r),
    { kind: "no-findings", title: "No findings at 0123456" },
  );
});

test("a run whose findings are all dismissed is still reviewed", () => {
  const r = run({ findings: [finding("a", "nit")], dismissed: ["a"] });
  assert.deepEqual(reviewStage(session([r]), r), {
    kind: "reviewed",
    title: "Reviewed at a1b2c3d",
  });
});

test("a posted run counts the posted comments", () => {
  const r = run({ findings: [finding("a", "blocker"), finding("b", "nit")] });
  assert.deepEqual(
    reviewStage(session([r], { posts: [post("r1", ["a", "b"], ["c"])] }), r),
    { kind: "posted", title: "Posted 3 comments to GitHub" },
  );
  assert.deepEqual(
    reviewStage(session([r], { posts: [post("r1", ["a"], [])] }), r).title,
    "Posted 1 comment to GitHub",
  );
});

test("a reviewed run names its head", () => {
  const r = run({ findings: [finding("a", "blocker")] });
  assert.deepEqual(reviewStage(session([r]), r), {
    kind: "reviewed",
    title: "Reviewed at a1b2c3d",
  });
});

test("the session tone follows the status line", () => {
  assert.equal(sessionStatusTone(session([], { state: "stopped" })), "neutral");
  assert.equal(sessionStatusTone(session([], { state: "starting" })), "accent");
  assert.equal(
    sessionStatusTone(session([run({ status: "running" })])),
    "accent",
  );
  assert.equal(
    sessionStatusTone(session([run({ status: "capped" })])),
    "warning",
  );
  assert.equal(sessionStatusTone(session([run()])), "warning");
  assert.equal(
    sessionStatusTone(session([run({ status: "failed" })])),
    "neutral",
  );
});

test("approve is blocked with the reason the server would give, in its order", () => {
  const ok = {
    mine: false,
    approved: false,
    finished: true,
    prOpen: true,
    headMatches: true,
  };
  assert.equal(approveBlock(ok), null);
  assert.match(approveBlock({ ...ok, mine: true, prOpen: false })!, /own/);
  assert.match(approveBlock({ ...ok, approved: true })!, /already approved/);
  assert.match(approveBlock({ ...ok, prOpen: false })!, /not open/);
  assert.match(approveBlock({ ...ok, headMatches: false })!, /head moved/);
});

test("BT-ADV-08: a merged or closed pull request never asks to run the review again", () => {
  assert.equal(
    approveBlock({
      mine: false,
      approved: false,
      finished: false,
      prOpen: false,
      headMatches: false,
    }),
    "The pull request is not open.",
  );
});

test("BT-ADV-28: the cap reason is the server's range sentence", () => {
  assert.equal(
    CAP_RANGE_TEXT,
    "The spend cap must be more than $0 and at most $1000.",
  );
});

test("BT-ADV-30: a comment edit names why it cannot be saved, in the server's order", () => {
  assert.equal(commentProblem("Fine."), null);
  assert.equal(commentProblem("   "), "The comment is empty.");
  assert.equal(commentProblem(" ​ "), "The comment is empty.");
  assert.equal(commentProblem(` ${"a".repeat(4000)} `), null);
  assert.equal(
    commentProblem("a".repeat(4001)),
    "A comment can have at most 4000 characters.",
  );
});

test("a run is approved only by an APPROVE post of that run", () => {
  const session = {
    posts: [
      { runId: "r1", event: "COMMENT" },
      { runId: "r2", event: "APPROVE" },
    ] as ReviewPost[],
  } as PrReviewSession;
  assert.equal(runApproved(session, "r1"), false);
  assert.equal(runApproved(session, "r2"), true);
});

test("BT-17: a stopped run that did not finish says so, not no findings", () => {
  const r = run({ status: "stopped", headSha: "0123456789" });
  assert.deepEqual(
    reviewStage(session([r], { latestHeadSha: "0123456789" }), r),
    { kind: "stopped", title: "Review stopped at 0123456" },
  );
});

test("BT-17: approve is off with a reason while the run did not finish", () => {
  const ok = {
    mine: false,
    approved: false,
    finished: true,
    prOpen: true,
    headMatches: true,
  };
  assert.equal(approveBlock(ok), null);
  assert.match(approveBlock({ ...ok, finished: false })!, /did not finish/);
});

test("BT-37: an approved run says it approved, with or without comments", () => {
  const r = run({ findings: [finding("a", "blocker")] });
  const approve = (inline: string[]): ReviewPost => ({
    ...post("r1", inline, []),
    event: "APPROVE",
  });
  assert.deepEqual(reviewStage(session([r], { posts: [approve([])] }), r), {
    kind: "posted",
    title: "Approved",
  });
  assert.equal(
    reviewStage(session([r], { posts: [approve(["a"])] }), r).title,
    "Approved and posted 1 comment to GitHub",
  );
});

test("BT-ADV-28: a cap over the server maximum of $1000 is refused", () => {
  assert.equal(parseCapUsd("1000"), 1000);
  assert.equal(parseCapUsd("1001"), null);
  assert.equal(parseCapUsd("$1000.01"), null);
});

test("BT-273-02: a refused cap raise names one reason", () => {
  const capped = run({ capUsd: 3, costUsd: 3.5 });
  assert.equal(capRefusal("0", capped), CAP_RANGE_TEXT);
  assert.equal(capRefusal("1001", capped), CAP_RANGE_TEXT);
  assert.equal(
    capRefusal("3.2", capped),
    "Set a cap above the run cost of $3.50.",
  );
  const spent = run({ capUsd: 3, costUsd: 1 });
  assert.equal(
    capRefusal("2", spent),
    "The new cap must be more than the current cap of $3.00.",
  );
  assert.equal(
    capRefusal("3", spent),
    "The new cap must be more than the current cap of $3.00.",
  );
  assert.equal(capRefusal("$8", capped), null);
});

test("a capped review keeps its settings and replaces an unavailable model", () => {
  const r = run({
    status: "capped",
    model: "old",
    effort: "low",
    capUsd: 8,
    playbook: "P",
  });
  assert.deepEqual(reviewDefaults(session([r])), {
    model: REVIEW_MODELS[0].id,
    effort: "low",
    capUsd: 8,
    playbook: "P",
  });
  const next = run({
    kind: "re-review",
    model: REVIEW_MODELS[1].id,
    effort: "medium",
    capUsd: 2,
    playbook: "",
  });
  assert.equal(reviewDefaults(session([r, next]), "review")?.capUsd, r.capUsd);
  assert.equal(reviewDefaults(session([r, next]))?.capUsd, next.capUsd);
  assert.deepEqual(reviewDefaults(session([r, next]), "re-review"), {
    model: next.model,
    effort: "medium",
    capUsd: 2,
    playbook: "P",
  });
});

test("reviewContextLine shows the base, the short merge base, extras and warnings", () => {
  const session = {
    repoPath: "/w/app",
    extraWorktrees: [
      {
        repoPath: "/w/api",
        worktreePath: "/r/api",
        base: "main",
        baseRef: "origin/main",
      },
      {
        repoPath: "/w/web",
        worktreePath: "/r/web",
        base: "dev",
        baseRef: null,
      },
    ],
  } as unknown as PrReviewSession;
  const run = {
    baseRef: "origin/main",
    mergeBase: "0123456789abcdef",
    warnings: ["Couldn't fetch main."],
  } as unknown as ReviewRun;
  assert.deepEqual(reviewContextLine(session, run), {
    clonePath: "/w/app",
    base: "base origin/main, merge base 0123456",
    extras: "2 more repositories: api, web",
    extraPaths: ["/w/api", "/w/web"],
    warnings: ["Couldn't fetch main."],
  });
});

test("reviewContextLine reads a session from before the base fetch without crashing", () => {
  const line = reviewContextLine(
    { repoPath: "/w/app" } as unknown as PrReviewSession,
    {} as unknown as ReviewRun,
  );
  assert.deepEqual(line, {
    clonePath: "/w/app",
    base: null,
    extras: null,
    extraPaths: [],
    warnings: [],
  });
  assert.equal(
    reviewContextLine(
      {
        repoPath: "/w/app",
        extraWorktrees: [
          { repoPath: "/w/api", worktreePath: "/r", baseRef: null },
        ],
      } as unknown as PrReviewSession,
      { mergeBase: "abcdef0123" } as unknown as ReviewRun,
    ).extras,
    "1 more repository: api",
  );
});

test("restartExtras asks again for the context repositories of a stopped session, and for none when it had none", () => {
  const session = {
    extraWorktrees: [
      {
        repoPath: "/w/api",
        worktreePath: "/r/api",
        base: "main",
        baseRef: "origin/main",
      },
      {
        repoPath: "/w/web",
        worktreePath: "/r/web",
        base: "dev",
        baseRef: null,
      },
    ],
  } as unknown as PrReviewSession;
  assert.deepEqual(restartExtras(session), {
    extraRepos: [
      { path: "/w/api", base: "main" },
      { path: "/w/web", base: "dev" },
    ],
  });
  assert.deepEqual(restartExtras({} as PrReviewSession), {});
});

test("BT-275-5: a start dialog refuses to replace a run that is starting or running", () => {
  assert.match(startRefusal(run({ status: "running" })) ?? "", /running/);
  assert.match(startRefusal(run({ status: "starting" })) ?? "", /running/);
  assert.equal(startRefusal(run({ status: "done" })), null);
  assert.equal(startRefusal(run({ status: "waiting" })), null);
  assert.equal(startRefusal(undefined), null);
});

test("the posted review link is the last post of the run, and only a web url", () => {
  const r = run();
  const first = post("r1", ["a"], []);
  const last = {
    ...post("r1", ["b"], []),
    id: "p2",
    reviewUrl: "https://github.com/acme/api/pull/412#p2",
  };
  const other = {
    ...post("r0", ["c"], []),
    id: "p3",
    reviewUrl: "https://github.com/acme/api/pull/412#p3",
  };
  assert.equal(
    postedReviewUrl(session([r], { posts: [first, last, other] }), "r1"),
    "https://github.com/acme/api/pull/412#p2",
  );
  assert.equal(postedReviewUrl(session([r]), "r1"), null);
  assert.equal(
    postedReviewUrl(
      session([r], { posts: [{ ...first, reviewUrl: "javascript:alert(1)" }] }),
      "r1",
    ),
    null,
  );
});

function stoppedReview(agentLabel?: string) {
  const stopped = run({ status: "waiting", error: "Exit" });
  const review = { ...session([stopped]), agentLabel };
  return [reviewStage(review, stopped).title, sessionStatusText(review)];
}
test("The review names Claude when the session stops", () => {
  assert.deepEqual(stoppedReview("Claude"), [
    "Claude stopped at a1b2c3d",
    "Claude stopped",
  ]);
});

test("The review title and status use the session label", () => {
  assert.deepEqual(stoppedReview("Helper"), [
    "Helper stopped at a1b2c3d",
    "Helper stopped",
  ]);
});

test("The review title and status use Claude for a session with no label", () => {
  assert.deepEqual(stoppedReview(), [
    "Claude stopped at a1b2c3d",
    "Claude stopped",
  ]);
});

test("a re-review checks threads and finishes without a playbook", () => {
  const r = run({ kind: "re-review", playbook: "" });
  const s = session([r], { state: "stopped" });
  assert.equal(reviewScreen(s), "re-review");
  assert.equal(reviewStage(s, r).kind, "re-review");
  assert.doesNotMatch(runningCostLine(r, 0), /·\s*$/);
  assert.doesNotMatch(doneCostLine(r, 0), /·\s*$/);
  const active = run({ ...r, status: "running" });
  assert.equal(reviewScreen(session([active])), "running");
  assert.match(runningTitle(active), /threads/);
});

test("a re-review counts only open approval threads and non-dismissed new problems until a review posts", () => {
  const base = {
    author: "me",
    path: "a",
    line: 1,
    outdated: false,
    firstComment: "",
    firstCommentId: 1,
    diffBase: "",
    lastCommentAt: "",
  };
  const r = run({
    kind: "re-review",
    threads: [
      { ...base, id: "a", origin: "dispatch" },
      { ...base, id: "b", origin: "user" },
      { ...base, id: "c", origin: "bot" },
      { ...base, id: "d", origin: "other" },
      { ...base, id: "e", origin: "dispatch" },
      { ...base, id: "f", origin: "user" },
    ],
    verdicts: [
      { threadId: "b", verdict: "handled", proven: false, reason: "no proof" },
    ],
    verdictEdits: { e: "handled", f: "not-correct" },
    findings: [
      finding("x", "nit"),
      finding("y", "blocker"),
      finding("z", "nit"),
    ],
    kept: ["x", "z"],
    dismissed: ["z"],
  });
  const replies = {
    ...post(r.id, [], []),
    reviewUrl: "",
    replyThreadIds: ["a"],
  };
  for (const p of [replies, { ...replies, partial: true }]) {
    assert.deepEqual(prReviewStatus(session([r], { posts: [p] })), {
      kind: "findings",
      count: 4,
    });
  }
  assert.deepEqual(
    prReviewStatus(session([r], { posts: [post(r.id, ["x"], []), replies] })),
    { kind: "posted", count: 1 },
  );
});

test("only clone, repository paths and bases require replacement", () => {
  const extraRepos = [
    { path: "/a", base: "main" },
    { path: "/b", base: "release" },
  ];
  const s = session([run({ kind: "re-review" })], {
    claudeAccountId: "team",
    extraWorktrees: extraRepos.map(({ path, base }) => ({
      repoPath: path,
      base,
      worktreePath: path + "-review",
      baseRef: null,
    })),
  });
  const pick = { clonePath: s.repoPath, extraRepos };
  assert.equal(reviewPicksChanged(s, pick), false);
  assert.equal(
    reviewPicksChanged(s, {
      ...pick,
      extraRepos: [...extraRepos].reverse(),
      accountId: "team",
    }),
    false,
  );
  assert.equal(reviewPicksChanged(s, { ...pick, clonePath: "/new" }), true);
  assert.equal(reviewPicksChanged(s, { ...pick, accountId: "other" }), false);
  assert.equal(reviewPicksChanged(s, { ...pick, extraRepos: [] }), true);
  assert.equal(
    reviewPicksChanged(s, {
      ...pick,
      extraRepos: [extraRepos[0], { path: "/b", base: "main" }],
    }),
    true,
  );
  assert.equal(
    reviewPicksChanged(
      { ...s, pendingClaudeAccountId: "other" },
      { ...pick, accountId: "team" },
    ),
    false,
  );
});
test("only an available playbook list can reject a full start on the client", () => {
  assert.equal(playbookRefusal("review", "P", null, false), null);
  assert.equal(playbookRefusal("review", "P", [], true), null);
  assert.equal(playbookRefusal("review", "P", [{ name: "P" }], false), null);
  assert.equal(playbookRefusal("review", "P", [], false), "playbook-needed");
  assert.equal(
    playbookRefusal("review", "", [{ name: "P" }], false),
    "playbook-needed",
  );
  assert.equal(playbookRefusal("re-review", "", [], false), null);
});

test("a refusal uses the submitting dialog's state when the response arrives", async () => {
  let open = true;
  const isOpen = () => open;
  assert.equal(reviewRefusalTarget("account-unknown", true, isOpen), "dialog");
  assert.equal(reviewRefusalTarget("playbook-needed", true, isOpen), "start");
  const responses = [
    "account-unknown",
    "playbook-needed",
    "pr-not-open",
    "nothing-to-re-review",
  ].map((error) =>
    Promise.resolve(error).then((code) =>
      reviewRefusalTarget(code, true, isOpen),
    ),
  );
  open = false;
  for (const response of responses) assert.equal(await response, "notice");
});
test("a list rerun waits while a lookup retries with no detail", () => {
  assert.equal(
    reviewLookupReady({ hasDetail: false, fetching: true, settled: true }),
    false,
  );
  assert.equal(
    reviewLookupReady({ hasDetail: true, fetching: true, settled: true }),
    true,
  );
  assert.equal(
    reviewLookupReady({ hasDetail: false, fetching: false, settled: true }),
    true,
  );
  assert.equal(
    reviewLookupReady({ hasDetail: false, fetching: false, settled: false }),
    false,
  );
});

test("a terminal review keeps its terminal runtime", () => {
  const card = reviewChatCard(session([], { runtime: "tmux" }), "idle");
  assert.equal(isStreamCard(card), false);
  assert.equal(card.tmuxSession, "dsp-pr-api-412");
});
