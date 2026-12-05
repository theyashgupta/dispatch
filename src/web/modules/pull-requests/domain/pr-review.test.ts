import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PrReviewSession,
  ReviewFinding,
  ReviewPost,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import {
  anyRunActive,
  defaultSelection,
  doneCostLine,
  findingsCountLabel,
  formatElapsed,
  hiddenLabel,
  isMine,
  parseCapUsd,
  prReviewStatus,
  reviewScreen,
  reviewStatusChip,
  runningCostLine,
  sessionStatusText,
  sortBySeverity,
  startHelperText,
  terminalSrc,
} from "./pr-review.js";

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
  assert.equal(reviewScreen(session([run({ status: "failed" })])), "findings");
  assert.equal(reviewScreen(session([run({ status: "stopped" })])), "findings");
});

test("the list polls only while a last run is active", () => {
  assert.equal(anyRunActive(undefined), false);
  assert.equal(anyRunActive([session([run()])]), false);
  assert.equal(
    anyRunActive([
      session([run({ status: "running" }), run({ status: "done" })]),
      session([run({ status: "starting" })]),
    ]),
    true,
  );
});

test("blockers and should fix start checked; nits, dismissed, fixed and posted do not", () => {
  const r = run({
    findings: [
      finding("b1", "blocker"),
      finding("s1", "should-fix"),
      finding("n1", "nit"),
      finding("b2", "blocker"),
      finding("s2", "should-fix", { state: "fixed" }),
      finding("b3", "blocker"),
    ],
    dismissed: ["b2"],
  });
  assert.deepEqual(defaultSelection(r, [post("r1", [], ["b3"])]), ["b1", "s1"]);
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

test("the count label matches the mock wording", () => {
  assert.equal(
    findingsCountLabel([
      finding("a", "blocker"),
      finding("b", "should-fix"),
      finding("c", "should-fix"),
      finding("d", "nit"),
      finding("e", "nit"),
    ]),
    "1 blocker, 2 should fix, 2 nits",
  );
  assert.equal(findingsCountLabel([]), "none yet");
  assert.equal(hiddenLabel([finding("d", "nit")]), "One nit is hidden");
  assert.equal(
    hiddenLabel([finding("a", "blocker"), finding("b", "blocker")]),
    "2 blockers are hidden",
  );
  assert.equal(
    hiddenLabel([finding("a", "blocker"), finding("b", "nit")]),
    "2 findings are hidden",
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
    "1m 42s · $0.31 of $3.00 · Opus 5.5, high",
  );
  assert.equal(
    doneCostLine(run(), now),
    "Took 3m 12s · $0.84 · Opus 5.5, high · Review a pull request",
  );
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
});

test("the start helper names the case, file, tmux session and head", () => {
  assert.equal(
    startHelperText({
      mine: false,
      playbookSlug: "review-pull-request",
      tmuxName: "dsp-pr-yash-dispatch-412",
      headSha: "a1b2c3d4e5",
    }),
    "For a colleague's pull request. File: ~/.dispatch/playbooks/review-pull-request.md. Start opens a tmux Claude Code session, dsp-pr-yash-dispatch-412, in its own worktree of head a1b2c3d. No card and no board.",
  );
  assert.equal(
    startHelperText({
      mine: true,
      playbookSlug: undefined,
      tmuxName: "dsp-pr-o-x-1",
      headSha: null,
    }),
    "For your own pull request. Start opens a tmux Claude Code session, dsp-pr-o-x-1, in its own worktree. No card and no board.",
  );
});

test("a pull request is mine only for a matching non-empty login", () => {
  assert.equal(isMine("Octo", "octo"), true);
  assert.equal(isMine("ana", "octo"), false);
  assert.equal(isMine("", ""), false);
  assert.equal(isMine("octo", null), false);
});

test("the terminal source ends with a slash like a card terminal", () => {
  assert.equal(
    terminalSrc("/sessions/dsp-pr-a-1/terminal"),
    "/sessions/dsp-pr-a-1/terminal/",
  );
  assert.equal(terminalSrc("/sessions/x/terminal/"), "/sessions/x/terminal/");
});
