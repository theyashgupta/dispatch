import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card, Session } from "../../../../shared/types.js";
import { pendingWorkLine } from "./pending-work.js";

const NOW = Date.parse("2026-10-15T12:00:00.000Z");

function card(
  column: Card["column"],
  sessions: Partial<Session>[],
): Pick<Card, "column" | "sessions"> {
  return { column, sessions: sessions as Session[] };
}

const pending = {
  description: "npm run build:watch",
  since: "2026-10-15T11:53:00.000Z",
  wakes: 1,
  agents: 0,
};

test("returns the background line with the age of the listing", () => {
  assert.equal(
    pendingWorkLine(card("in_progress", [{ pendingWork: pending }]), NOW),
    "Background, listed 7m ago: npm run build:watch",
  );
});

test("finds pendingWork on any session of the card", () => {
  assert.equal(
    pendingWorkLine(card("in_progress", [{}, { pendingWork: pending }]), NOW),
    "Background, listed 7m ago: npm run build:watch",
  );
});

test("returns null outside In Progress", () => {
  for (const column of [
    "todo",
    "needs_input",
    "agent_done",
    "in_review",
    "parked",
    "done",
  ] as const) {
    assert.equal(
      pendingWorkLine(card(column, [{ pendingWork: pending }]), NOW),
      null,
      column,
    );
  }
});

test("returns null with no pendingWork or no sessions", () => {
  assert.equal(pendingWorkLine(card("in_progress", [{}]), NOW), null);
  assert.equal(pendingWorkLine({ column: "in_progress" }, NOW), null);
});
