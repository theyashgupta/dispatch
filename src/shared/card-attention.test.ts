import assert from "node:assert/strict";
import { test } from "node:test";
import { errorCopy, needsAttention } from "./card-attention.js";
import { DEFAULT_BOARD_KEY } from "./board-key.js";
import type { Card } from "./types.js";

function card(extra: Partial<Card> = {}): Card {
  return {
    id: "c1",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "i1",
    identifier: "LOCAL-1",
    title: "A card",
    description: null,
    priority: 0,
    column: "in_progress",
    updatedAt: "2026-09-25T00:00:00.000Z",
    ...extra,
  };
}

test("errorCopy names the branch conflict with the identifier", () => {
  assert.deepEqual(
    errorCopy({ step: "s", stderr: "", variant: "branch-conflict" }, "LOCAL-9"),
    {
      heading: "Start failed: branch checked out elsewhere",
      detail: "Branch LOCAL-9 is attached to another worktree.",
    },
  );
});

test("errorCopy names a Claude start timeout without a detail", () => {
  assert.deepEqual(
    errorCopy({ step: "s", stderr: "", variant: "repl-timeout" }, "LOCAL-9"),
    { heading: "Start failed: Claude didn't start" },
  );
});

test("errorCopy falls back to the failed step for every other variant", () => {
  const expected = { heading: "Start failed: creating worktrees" };
  assert.deepEqual(
    errorCopy({ step: "creating worktrees", stderr: "" }, "LOCAL-9"),
    expected,
  );
  assert.deepEqual(
    errorCopy(
      { step: "creating worktrees", stderr: "", variant: "config" },
      "LOCAL-9",
    ),
    expected,
  );
});

test("a card with no attention condition needs none", () => {
  assert.equal(needsAttention(card()), false);
  assert.equal(needsAttention(card({ startError: null })), false);
  assert.equal(needsAttention(card({ cleanupBlocked: [] })), false);
});

test("a start error needs attention", () => {
  const withError = card({ startError: { step: "git", stderr: "x" } });
  assert.equal(needsAttention(withError), true);
});

test("a lost session needs attention outside In Review, Parked and Done and not inside them", () => {
  const lost = card({ sessionLost: true });
  assert.equal(needsAttention(lost), true);
  for (const column of ["in_review", "parked", "done"] as const) {
    const parked = card({ sessionLost: true, column });
    assert.equal(needsAttention(parked), false, column);
  }
});

test("blocked cleanup needs attention", () => {
  const blocked = card({ cleanupBlocked: [{ repo: "api", count: 2 }] });
  assert.equal(needsAttention(blocked), true);
});
