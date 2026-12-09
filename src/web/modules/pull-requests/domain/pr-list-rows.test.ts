import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  PrReviewSession,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import { groupByNextStep, groupPrRows, initialsOf } from "./pr-list-rows.js";

function row(number: number, author: string): PrRow {
  return { key: `k${number}`, number, author } as PrRow;
}

test("rows split into From colleagues and Yours by the connected login, order kept", () => {
  const groups = groupPrRows(
    [row(1, "ana"), row(2, "Octo"), row(3, "filipe"), row(4, "octo")],
    "octo",
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.rows.map((r) => r.number)]),
    [
      ["From colleagues", [1, 3]],
      ["Yours", [2, 4]],
    ],
  );
});

test("an unknown login puts every row under From colleagues", () => {
  const groups = groupPrRows([row(1, "ana"), row(2, "")], null);
  assert.deepEqual(
    groups.map((g) => g.key),
    ["colleagues"],
  );
});

test("an empty author is never yours", () => {
  assert.deepEqual(
    groupPrRows([row(1, "")], "").map((g) => g.key),
    ["colleagues"],
  );
});

test("no rows give no group", () => {
  assert.deepEqual(groupPrRows([], "octo"), []);
});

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
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => row(n, "ana"));
  const sections = groupByNextStep(rows, (r) => sessions.get(r.number));
  assert.deepEqual(
    sections.map((s) => [
      s.label,
      s.rows.map((r) => `${r.row.number} ${r.action.label}`),
    ]),
    [
      ["Decide and post", ["6 Decide 2"]],
      ["Reviewing", ["2 Watch", "3 Raise cap"]],
      ["New commits since the review", ["5 Run again"]],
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
