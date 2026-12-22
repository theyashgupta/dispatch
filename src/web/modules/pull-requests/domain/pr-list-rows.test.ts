import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import {
  findListedPrRow,
  groupByNextStep,
  initialsOf,
  listSessions,
  nextStepOf,
  openSeverityCounts,
  pinnedRow,
  rowStateText,
  searchPrRows,
} from "./pr-list-rows.js";

function row(number: number, author: string): PrRow {
  return { key: `k${number}`, number, author } as PrRow;
}

test("initials are the first two characters uppercased, or a question mark", () => {
  assert.equal(initialsOf("mchen"), "MC");
  assert.equal(initialsOf("a"), "A");
  assert.equal(initialsOf(""), "?");
});

function session(
  run: Partial<ReviewRun> | null,
  over: Partial<PrReviewSession> = {},
): PrReviewSession {
  return {
    latestHeadSha: "h1",
    posts: [],
    runs: run
      ? [
          {
            id: "r1",
            headSha: "h1",
            status: "done",
            findings: [],
            dismissed: [],
            edits: {},
            ...run,
          } as ReviewRun,
        ]
      : [],
    ...over,
  } as PrReviewSession;
}

test("rows group by their next step in a fixed order, each with one action", () => {
  const f = {
    id: "f1",
    file: "a",
    line: 1,
    severity: "nit",
    comment: "c",
    reason: "r",
  } as const;
  const sessions = new Map<number, PrReviewSession>([
    [2, session({ status: "running" })],
    [3, session({ status: "capped" })],
    [4, session({ status: "failed" })],
    [5, session({ status: "done", findings: [f] }, { latestHeadSha: "h2" })],
    [6, session({ status: "done", findings: [f, { ...f, id: "f2" }] })],
    [7, session({ status: "done", findings: [f], dismissed: ["f1"] })],
    [9, session({ status: "stopped" })],
    [10, session({ status: "waiting" })],
    [
      8,
      session(
        { status: "done", findings: [f] },
        {
          posts: [
            {
              runId: "r1",
              inlineFindingIds: ["f1"],
              bodyFindingIds: [],
            } as never,
          ],
        },
      ),
    ],
  ]);
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => row(n, "ana"));
  const sections = groupByNextStep(rows, (r) => sessions.get(r.number));
  assert.deepEqual(
    sections.map((s) => [
      s.label,
      s.rows.map((r) => `${r.row.number} ${r.action.label}`),
    ]),
    [
      ["Decide and post", ["6 Decide 2"]],
      ["Reviewing", ["2 Watch", "3 Raise cap", "10 Continue"]],
      ["New commits since the review", ["5 Run full review"]],
      ["Failed", ["4 Run again"]],
      ["Not reviewed", ["1 Start review", "9 Run again"]],
      ["Done", ["7 Open", "8 Open"]],
    ],
  );
});

test("thirty rows keep their order inside a section and an empty list has no section", () => {
  const rows = Array.from({ length: 30 }, (_, i) => row(i + 1, "ana"));
  const [only] = groupByNextStep(rows, () => undefined);
  assert.equal(only?.rows.length, 30);
  assert.deepEqual(
    only?.rows.map((r) => r.row.number),
    rows.map((r) => r.number),
  );
  assert.deepEqual(
    groupByNextStep([], () => undefined),
    [],
  );
});

function titled(number: number, title: string): PrRow {
  return { ...row(number, ""), title, repo: "org/app" };
}

test("search matches the title without case, or the number with or without #", () => {
  const rows = [titled(14, "Add pagination"), titled(5, "Fix dark mode 14")];
  const numbers = (q: string) => searchPrRows(rows, q).map((r) => r.number);
  assert.deepEqual(numbers("PAGINATION"), [14]);
  assert.deepEqual(numbers("#14"), [14]);
  assert.deepEqual(numbers("14"), [14, 5]);
  assert.deepEqual(numbers("#5"), [5]);
  assert.deepEqual(numbers("  "), [14, 5]);
  assert.deepEqual(numbers("nothing"), []);
});

test("severity counts leave out fixed and dismissed findings, in severity order", () => {
  const f = (id: string, severity: string, state?: string) =>
    ({ id, severity, state }) as never;
  const counts = openSeverityCounts(
    session({
      findings: [
        f("a", "nit"),
        f("b", "blocker"),
        f("c", "blocker", "fixed"),
        f("d", "should-fix"),
        f("e", "should-fix"),
      ],
      dismissed: ["d"],
    }),
  );
  assert.deepEqual(counts, [
    { severity: "blocker", count: 1 },
    { severity: "should-fix", count: 1 },
    { severity: "nit", count: 1 },
  ]);
  assert.deepEqual(openSeverityCounts(undefined), []);
});

test("the row state matches the section of the row", () => {
  const f = { id: "f1", severity: "nit" } as never;
  assert.equal(rowStateText(undefined), "Not reviewed");
  assert.equal(rowStateText(session({ status: "stopped" })), "Stopped");
  assert.equal(rowStateText(session({ status: "running" })), "Reviewing");
  assert.equal(
    rowStateText(session({ status: "capped" })),
    "Stopped at the cap",
  );
  assert.deepEqual(
    nextStepOf(session({ status: "capped" }, { state: "stopped" })),
    {
      step: "not-reviewed",
      action: { kind: "run-again", label: "Run again" },
    },
  );
  assert.equal(
    rowStateText(session({ status: "capped" }, { state: "stopped" })),
    "Stopped",
  );
  assert.equal(
    nextStepOf(
      session({ status: "capped", findings: [f] }, { state: "stopped" }),
    ).step,
    "decide",
  );
  assert.equal(rowStateText(session({ status: "waiting" })), "Waiting for you");
  assert.equal(
    rowStateText(session({ status: "waiting", error: "Claude exited." })),
    "Claude stopped",
  );
  assert.equal(
    nextStepOf(session({ status: "waiting", error: "Claude exited." })).step,
    "reviewing",
  );
  assert.equal(rowStateText(session({ status: "failed" })), "Failed");
  assert.equal(
    rowStateText(session({ findings: [f] }, { latestHeadSha: "h2" })),
    "New commits",
  );
  assert.equal(rowStateText(session({ findings: [f] })), "1 finding");
  assert.equal(rowStateText(session({ findings: [] })), "No findings");
  assert.equal(
    rowStateText(
      session(
        { findings: [f] },
        {
          posts: [
            { runId: "r1", inlineFindingIds: ["f1"], bodyFindingIds: [] },
          ] as never,
        },
      ),
    ),
    "Posted 1",
  );
});

test("the selected row stays pinned after it leaves the list, until another key is selected", () => {
  const a = row(1, "ana");
  const b = row(2, "bo");
  assert.equal(pinnedRow([a, b], "k2", null), b);
  assert.equal(pinnedRow([a], "k2", b), b, "kept after it left");
  assert.equal(pinnedRow([a], "k3", b), null);
  assert.equal(pinnedRow([a], null, b), null);
});

test("BT-52: a pull request link with no list row opens a row built from its key", () => {
  const key = "github:o/r#76";
  const built = pinnedRow([], key, null);
  assert.equal(built?.key, key);
  assert.deepEqual(
    [built?.owner, built?.name, built?.repo, built?.number],
    ["o", "r", "o/r", 76],
  );
  assert.equal(built?.url, "https://github.com/o/r/pull/76");
  assert.equal(
    pinnedRow([], key, built),
    built,
    "the same row on the next render",
  );
  assert.equal(pinnedRow([], "github:./r#1", null), null);
});

test("BT-ADV-23: initials split by code point, never a lone surrogate", () => {
  assert.equal(initialsOf("j🚀x"), "J🚀");
  assert.equal(initialsOf("🚀rocket"), "🚀R");
});

test("BT-08: the list waits for the first review read, and a failed read groups as not reviewed", () => {
  const sessions: PrReviewSession[] = [];
  assert.equal(listSessions("pending", undefined), null);
  assert.equal(listSessions("success", sessions), sessions);
  assert.deepEqual(listSessions("error", undefined), []);
  assert.equal(
    listSessions("error", undefined),
    listSessions("error", undefined),
  );
});

test("search matches repository and author substrings without case", () => {
  const match = { ...titled(1, "Fix"), repo: "Acme/Web", author: "Alice" };
  const rows = [titled(2, "Fix"), match];
  assert.deepEqual(searchPrRows(rows, " ME/we "), [match]);
  assert.deepEqual(searchPrRows(rows, "LIC"), [match]);
});

test("target lookup preserves the listed row and matches all identity fields", () => {
  const listed = { ...titled(1, "Fix"), owner: "Org", name: "App" };
  const target = { owner: "org", name: "APP", number: 1 };
  assert.equal(findListedPrRow([listed], target), listed);
  for (const change of [{ owner: "fork" }, { name: "lib" }, { number: 2 }]) {
    assert.equal(findListedPrRow([listed], { ...target, ...change }), null);
  }
});

test("new commits after a post offer a re-review", () => {
  const value = session(
    {},
    {
      latestHeadSha: "h2",
      posts: [
        {
          id: "p",
          runId: "old",
          headSha: "h1",
          postedAt: "",
          reviewUrl: "url",
          inlineFindingIds: [],
          bodyFindingIds: [],
          body: "",
        },
      ],
    },
  );
  assert.equal(nextStepOf(value).action.label, "Re-review");
  assert.equal(nextStepOf(value).action.mode, "re-review");
  assert.equal(nextStepOf({ ...value, posts: [] }).action.mode, "review");
});
