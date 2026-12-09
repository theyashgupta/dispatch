import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReviewFinding } from "../../../../shared/pr-review.js";
import {
  COLLAPSE_ABOVE_COUNT,
  LONG_COMMENT_CHARS,
  groupBySeverity,
  bulkSkipIds,
  findingKeyAction,
  groupSelection,
  nextFindingId,
  startsCollapsed,
} from "./pr-review-findings.js";

function finding(
  id: string,
  severity: ReviewFinding["severity"],
  comment = "c",
): ReviewFinding {
  return { id, file: "a.ts", line: 1, severity, comment, reason: "r" };
}

const SEVERITIES = ["blocker", "should-fix", "nit"] as const;

const forty = Array.from({ length: 40 }, (_, i) =>
  finding(`f${i}`, SEVERITIES[i % 3] ?? "nit"),
);

test("groups follow blocker, should fix, nit and keep order inside", () => {
  const groups = groupBySeverity([
    finding("n", "nit"),
    finding("s1", "should-fix"),
    finding("b", "blocker"),
    finding("s2", "should-fix"),
  ]);
  assert.deepEqual(
    groups.map((g) => [g.severity, g.findings.map((f) => f.id)]),
    [
      ["blocker", ["b"]],
      ["should-fix", ["s1", "s2"]],
      ["nit", ["n"]],
    ],
  );
});

test("empty groups are left out", () => {
  assert.deepEqual(groupBySeverity([]), []);
  assert.deepEqual(
    groupBySeverity([finding("n", "nit")]).map((g) => g.severity),
    ["nit"],
  );
});

test("40 findings split into three groups that hold every finding", () => {
  const groups = groupBySeverity(forty);
  assert.deepEqual(
    groups.map((g) => g.findings.length),
    [14, 13, 13],
  );
});

test("a group reads all, some or none over the findings that are not dismissed", () => {
  const ids = ["a", "b", "c"];
  const none = new Set<string>();
  assert.equal(groupSelection(ids, none, none).state, "none");
  assert.equal(groupSelection(ids, new Set(["a"]), none).state, "some");
  assert.equal(groupSelection(ids, new Set(ids), none).state, "all");
  assert.equal(
    groupSelection(ids, new Set(["a", "b"]), new Set(["c"])).state,
    "all",
  );
  assert.equal(groupSelection(["a"], none, new Set(["a"])).state, "none");
});

test("bulk select skips dismissed findings", () => {
  assert.deepEqual(
    groupSelection(["a", "b", "c"], new Set(), new Set(["b"])).eligible,
    ["a", "c"],
  );
});

test("bulk select skips posted and fixed findings", () => {
  const findings = [
    finding("a", "nit"),
    finding("b", "nit"),
    { ...finding("c", "nit"), state: "fixed" as const },
    finding("d", "nit"),
  ];
  const skipped = bulkSkipIds(findings, new Set(["a"]), new Set(["b"]));
  assert.deepEqual([...skipped].sort(), ["a", "b", "c"]);
  assert.deepEqual(
    groupSelection(
      findings.map((f) => f.id),
      new Set(),
      skipped,
    ).eligible,
    ["d"],
  );
});

test("a long list starts collapsed", () => {
  assert.equal(
    startsCollapsed(finding("a", "nit"), COLLAPSE_ABOVE_COUNT),
    false,
  );
  assert.equal(
    startsCollapsed(finding("a", "nit"), COLLAPSE_ABOVE_COUNT + 1),
    true,
  );
  assert.ok(forty.every((f) => startsCollapsed(f, forty.length)));
});

test("a long comment collapses only when other findings share the list", () => {
  const long = finding("a", "blocker", "x".repeat(LONG_COMMENT_CHARS + 1));
  const edge = finding("b", "blocker", "x".repeat(LONG_COMMENT_CHARS));
  assert.equal(startsCollapsed(long, 2), true);
  assert.equal(startsCollapsed(long, 1), false);
  assert.equal(startsCollapsed(edge, 2), false);
});

test("j and k move over the ids and stop at the ends", () => {
  const ids = ["a", "b", "c"];
  assert.equal(nextFindingId(ids, null, 1), "a");
  assert.equal(nextFindingId(ids, "a", 1), "b");
  assert.equal(nextFindingId(ids, "c", 1), "c");
  assert.equal(nextFindingId(ids, "a", -1), "a");
  assert.equal(nextFindingId(ids, "b", -1), "a");
  assert.equal(nextFindingId([], null, 1), null);
});

test("every one of 40 findings is reachable with j", () => {
  const ids = groupBySeverity(forty).flatMap((g) =>
    g.findings.map((f) => f.id),
  );
  const seen: string[] = [];
  let at: string | null = null;
  for (let i = 0; i < ids.length; i += 1) {
    at = nextFindingId(ids, at, 1);
    if (at !== null) seen.push(at);
  }
  assert.deepEqual(seen, ids);
});

test("finding keys map to their actions", () => {
  const press = (key: string, over = {}) =>
    findingKeyAction({
      key,
      modified: false,
      editable: false,
      onCard: true,
      ...over,
    });
  assert.equal(press("j"), "next");
  assert.equal(press("ArrowDown"), "next");
  assert.equal(press("k"), "previous");
  assert.equal(press("ArrowUp"), "previous");
  assert.equal(press("x"), "select");
  assert.equal(press("o"), "open");
  assert.equal(press("Enter"), "open");
  assert.equal(press("q"), null);
});

test("finding keys skip text fields, modifiers and Enter on a button", () => {
  const base = { modified: false, editable: false, onCard: true };
  assert.equal(findingKeyAction({ ...base, key: "j", editable: true }), null);
  assert.equal(findingKeyAction({ ...base, key: "x", modified: true }), null);
  assert.equal(
    findingKeyAction({ ...base, key: "Enter", onCard: false }),
    null,
  );
  assert.equal(findingKeyAction({ ...base, key: "o", onCard: false }), "open");
});
