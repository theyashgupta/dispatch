import assert from "node:assert/strict";
import { test } from "node:test";
import { hasSessionHistory } from "./demote-eligibility.js";
import { isGroupMember, membersOf } from "./group-members.js";
import type { Card } from "./types.js";

const c = (id: string, groupId?: string) =>
  ({ id, ...(groupId ? { groupId } : {}) }) as unknown as Card;

test("membersOf returns the cards linked to the group by groupId", () => {
  const group = c("g1");
  const all = [group, c("a", "g1"), c("b", "g2"), c("d", "g1"), c("e")];
  assert.deepEqual(
    membersOf(group, all).map((m) => m.id),
    ["a", "d"],
  );
});

test("membersOf is empty when no card links to the group", () => {
  assert.deepEqual(membersOf(c("g1"), [c("a"), c("b", "g2")]), []);
});

test("isGroupMember requires a group id", () => {
  assert.equal(isGroupMember(c("a")), false);
  assert.equal(isGroupMember(c("a", "g")), true);
});

test("session history uses stored sessions before redacted summaries", () => {
  const card = c("a");
  const session = { id: "s", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
  const summary = { ...session, ordinal: 1, active: false, lost: true };
  const wire = { ...card, sessionSummaries: [summary] };
  assert.equal(hasSessionHistory(card), false);
  assert.equal(hasSessionHistory({ ...card, branch: "work" }), true);
  assert.equal(hasSessionHistory({ ...card, sessions: [session] }), true);
  assert.equal(hasSessionHistory(wire), true);
  assert.equal(hasSessionHistory({ ...wire, sessions: [] }), false);
});
