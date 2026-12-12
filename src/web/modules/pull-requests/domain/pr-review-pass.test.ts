import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ReviewFinding,
  ReviewPost,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { groupBySeverity } from "./pr-review-findings.js";
import {
  bindShortcuts,
  resolveShortcut,
} from "../../../../shared/shortcuts.js";
import {
  askDraft,
  postButtonLabel,
  postDialogCopy,
  PASS_SHORTCUTS,
  bulkDecision,
  currentFindingId,
  findingDecision,
  isWideStrip,
  toggledDecision,
  withDecision,
  nextAfterDecision,
  passState,
  passTally,
  settlePending,
  stripSegments,
  type PassState,
} from "./pr-review-pass.js";

function finding(
  id: string,
  severity: ReviewFinding["severity"],
  state?: ReviewFinding["state"],
): ReviewFinding {
  return {
    id,
    file: "a.ts",
    line: 1,
    severity,
    comment: "c",
    reason: "r",
    ...(state ? { state } : {}),
  };
}

function run(over: Partial<ReviewRun> = {}): ReviewRun {
  return {
    id: "r1",
    findings: [],
    dismissed: [],
    edits: {},
    ...over,
  } as ReviewRun;
}

function state(over: Partial<Record<keyof PassState, string[]>>): PassState {
  return {
    kept: new Set(over.kept),
    dismissed: new Set(over.dismissed),
    edited: new Set(over.edited),
    posted: new Set(over.posted),
  };
}

const post = (ids: string[]): ReviewPost =>
  ({
    runId: "r1",
    inlineFindingIds: ids,
    bodyFindingIds: [],
  }) as unknown as ReviewPost;

test("a run stored before the pass has every finding undecided except the dismissed", () => {
  const s = passState(run({ dismissed: ["b"], edits: { a: "x" } }), []);
  assert.equal(findingDecision("a", s), "none");
  assert.equal(findingDecision("b", s), "dismiss");
});

test("dismiss wins over keep, and a kept finding with own text is an edit", () => {
  const s = passState(
    run({ kept: ["a", "b", "c"], dismissed: ["c"], edits: { b: "x" } }),
    [post(["a"])],
  );
  assert.deepEqual(
    ["a", "b", "c", "d"].map((id) => findingDecision(id, s)),
    ["keep", "edit", "dismiss", "none"],
  );
  assert.deepEqual([...s.posted], ["a"]);
});

test("the strip has one segment per finding and the tally counts what the post sends", () => {
  const findings = [
    finding("a", "blocker"),
    finding("b", "should-fix"),
    finding("c", "nit"),
    finding("d", "nit"),
    finding("e", "nit", "fixed"),
    finding("p", "blocker"),
  ];
  const s = state({
    kept: ["a", "b", "p"],
    edited: ["b"],
    dismissed: ["c"],
    posted: ["p"],
  });
  assert.deepEqual(
    stripSegments(findings, s, "d").map((g) => [
      g.id,
      g.decision,
      g.posted,
      g.current,
    ]),
    [
      ["a", "keep", false, false],
      ["b", "edit", false, false],
      ["c", "dismiss", false, false],
      ["d", "none", false, true],
      ["e", "none", false, false],
      ["p", "keep", true, false],
    ],
  );
  assert.deepEqual(passTally(findings, s), {
    kept: 3,
    edited: 1,
    dismissed: 1,
    undecided: 1,
    toPost: ["a", "b"],
  });
});

test("after a decision the stage moves to the next waiting finding, then back, then to none", () => {
  const findings = ["a", "b", "c", "d"].map((id) => finding(id, "blocker"));
  assert.equal(nextAfterDecision(findings, state({ kept: ["b"] }), "b"), "c");
  assert.equal(
    nextAfterDecision(findings, state({ kept: ["c", "d"] }), "d"),
    "b",
  );
  assert.equal(
    nextAfterDecision(findings, state({ kept: ["a", "b", "c", "d"] }), "d"),
    null,
  );
});

test("Keep all N acts on undecided findings only, and nits get Dismiss all", () => {
  const findings = [
    finding("a", "blocker"),
    finding("b", "blocker"),
    finding("c", "blocker"),
    finding("d", "blocker"),
    finding("e", "blocker", "fixed"),
    finding("n1", "nit"),
    finding("n2", "nit"),
  ];
  const s = state({ kept: ["a"], dismissed: ["b"], posted: ["c"] });
  const [blockers, nits] = groupBySeverity(findings);
  assert.ok(blockers && nits);
  assert.deepEqual(bulkDecision(blockers, s), {
    decision: "keep",
    ids: ["d"],
  });
  assert.deepEqual(bulkDecision(nits, s), {
    decision: "dismiss",
    ids: ["n1", "n2"],
  });
  assert.deepEqual(
    bulkDecision(blockers, state({ kept: ["a", "b", "c", "d"] })).ids,
    [],
  );
});

test("the stage shows the chosen finding, else the first that waits, else the first", () => {
  const fs = [
    finding("a", "blocker"),
    finding("b", "nit"),
    finding("c", "nit"),
  ];
  assert.equal(currentFindingId(fs, state({}), "c"), "c");
  assert.equal(currentFindingId(fs, state({ kept: ["a"] }), null), "b");
  assert.equal(currentFindingId(fs, state({ kept: ["a"] }), "gone"), "b");
  assert.equal(
    currentFindingId(fs, state({ kept: ["a", "b"], dismissed: ["c"] }), null),
    "a",
  );
  assert.equal(currentFindingId([], state({}), "a"), null);
});

test("a decision before the server answers replaces the other one, and none clears both", () => {
  const s = state({ kept: ["a"], dismissed: ["b"], edited: ["a"] });
  const kept = withDecision(s, ["b"], "keep");
  assert.deepEqual([...kept.kept].sort(), ["a", "b"]);
  assert.deepEqual([...kept.dismissed], []);
  const dropped = withDecision(s, ["a"], "dismiss");
  assert.deepEqual([...dropped.kept], []);
  assert.deepEqual([...dropped.dismissed].sort(), ["a", "b"]);
  const cleared = withDecision(s, ["a", "b"], "none");
  assert.equal(cleared.kept.size + cleared.dismissed.size, 0);
  assert.equal(cleared.edited, s.edited);
  assert.deepEqual([...s.kept], ["a"]);
});

test("the next finding after a decision skips the one just decided", () => {
  const fs = [
    finding("a", "blocker"),
    finding("b", "nit"),
    finding("c", "nit"),
  ];
  const s = withDecision(state({}), ["a"], "keep");
  assert.equal(nextAfterDecision(fs, s, "a"), "b");
  assert.equal(
    nextAfterDecision(fs, withDecision(s, ["b", "c"], "dismiss"), "c"),
    null,
  );
});

test("the same press again clears a decision, and Keep on an edit clears it too", () => {
  assert.equal(toggledDecision("none", "keep"), "keep");
  assert.equal(toggledDecision("keep", "keep"), "none");
  assert.equal(toggledDecision("edit", "keep"), "none");
  assert.equal(toggledDecision("keep", "dismiss"), "dismiss");
  assert.equal(toggledDecision("dismiss", "dismiss"), "none");
  assert.equal(toggledDecision("dismiss", "keep"), "keep");
});

test("the strip numbers up to 12 findings and draws thin segments above", () => {
  assert.equal(isWideStrip(1), true);
  assert.equal(isWideStrip(12), true);
  assert.equal(isWideStrip(13), false);
  assert.equal(isWideStrip(40), false);
});

test("the pass keys map to their actions and stay out of text fields and modifiers", () => {
  const hit: string[] = [];
  const bindings = bindShortcuts(
    PASS_SHORTCUTS,
    Object.fromEntries(
      PASS_SHORTCUTS.map((entry) => [entry.key, () => hit.push(entry.label)]),
    ),
  );
  const press = (
    key: string,
    over: { tagName?: string; metaKey?: boolean } = {},
  ) =>
    resolveShortcut(
      {
        key,
        metaKey: over.metaKey ?? false,
        ctrlKey: false,
        altKey: false,
        target: { tagName: over.tagName ?? "DIV" },
      },
      bindings,
      { modalOpen: false, menuOpen: false, inScope: true },
    )?.label ?? null;
  assert.deepEqual(
    ["k", "e", "d", "a", "ArrowLeft", "ArrowRight", "1", "2", "p"].map((k) =>
      press(k),
    ),
    [
      "Keep",
      "Edit",
      "Dismiss",
      "Ask",
      "Previous finding",
      "Next finding",
      "One finding",
      "All findings",
      "Post",
    ],
  );
  assert.equal(press("k", { tagName: "TEXTAREA" }), null);
  assert.equal(press("k", { metaKey: true }), null);
  assert.equal(press("x"), null);
});

test("askDraft names the finding id, file and line", () => {
  assert.equal(
    askDraft({ id: "f2", file: "src/a.ts", line: 41 }),
    "About finding f2 at src/a.ts:41: ",
  );
});

test("BT-34: a kept finding the session marked fixed is not posted", () => {
  const findings = [finding("f1", "blocker", "fixed"), finding("f2", "nit")];
  const tally = passTally(findings, state({ kept: ["f1", "f2"] }));
  assert.deepEqual(tally.toPost, ["f2"]);
});

test("the post button names the comment count, or Approve when only an approval can go", () => {
  const ok = {
    toPost: 2,
    approvable: false,
    posted: false,
    editing: false,
    locked: false,
  };
  assert.equal(postButtonLabel(ok), "Post 2 comments");
  assert.equal(postButtonLabel({ ...ok, toPost: 1 }), "Post 1 comment");
  assert.equal(
    postButtonLabel({ ...ok, toPost: 0, approvable: true }),
    "Approve",
  );
  assert.equal(
    postButtonLabel({ ...ok, toPost: 1, approvable: true }),
    "Post 1 comment",
  );
});

test("the post button hides when it cannot post", () => {
  const ok = {
    toPost: 2,
    approvable: true,
    posted: false,
    editing: false,
    locked: false,
  };
  assert.equal(postButtonLabel({ ...ok, toPost: 0, approvable: false }), null);
  assert.equal(postButtonLabel({ ...ok, editing: true }), null);
  assert.equal(postButtonLabel({ ...ok, locked: true }), null);
});

test("after a post, Approve hides and a new kept finding still posts", () => {
  const posted = {
    toPost: 0,
    approvable: true,
    posted: true,
    editing: false,
    locked: false,
  };
  assert.equal(postButtonLabel(posted), null);
  assert.equal(postButtonLabel({ ...posted, toPost: 1 }), "Post 1 comment");
});

test("the post dialog names the count and the pull request", () => {
  const where = "visual/app#12";
  assert.deepEqual(
    postDialogCopy({ where, inline: 2, body: 1, approve: false }),
    {
      title: "Post 3 comments to visual/app#12?",
      confirm: "Post 3 comments",
      counts: "2 on lines, 1 in the review body",
    },
  );
  assert.deepEqual(
    postDialogCopy({ where, inline: 1, body: 0, approve: false }),
    {
      title: "Post 1 comment to visual/app#12?",
      confirm: "Post 1 comment",
      counts: "1 on a line",
    },
  );
  assert.deepEqual(
    postDialogCopy({ where, inline: 0, body: 2, approve: true }),
    {
      title: "Approve visual/app#12 and post 2 comments?",
      confirm: "Approve and post 2",
      counts: "2 in the review body",
    },
  );
  assert.deepEqual(
    postDialogCopy({ where, inline: 0, body: 0, approve: true }),
    {
      title: "Approve visual/app#12?",
      confirm: "Approve",
      counts: "",
    },
  );
});

test("a settled decide clears only the ids that no newer decide took over", () => {
  const pending = { f1: "dismiss", f2: "keep" } as const;
  const owners = { f1: 2, f2: 1 };
  assert.deepEqual(settlePending(pending, owners, 1), { f1: "dismiss" });
  assert.deepEqual(settlePending(pending, owners, 2), { f2: "keep" });
  assert.deepEqual(settlePending(pending, owners, 3), pending);
});
