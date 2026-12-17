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

test("finds pendingWork on the active session of the card", () => {
  assert.equal(
    pendingWorkLine(
      {
        ...card("in_progress", [
          { id: "a" },
          { id: "b", pendingWork: pending },
        ]),
        activeSessionId: "b",
      },
      NOW,
    ),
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

const sessionWith = (since: string, description = "x") =>
  card("in_progress", [
    { pendingWork: { description, since, wakes: 0, agents: 0 } },
  ]);

test("K1: an empty description gives no trailing colon", () => {
  const line = pendingWorkLine(
    sessionWith(new Date(NOW).toISOString(), ""),
    NOW,
  );
  assert.ok(line === null || !/: $/.test(line), String(line));
});

test("K2: the age edges read as 59s, 1m and 0s", () => {
  const at = (offset: number) =>
    pendingWorkLine(sessionWith(new Date(NOW + offset).toISOString()), NOW);
  assert.equal(at(-59_999), "Background, listed 59s ago: x");
  assert.equal(at(-60_000), "Background, listed 1m ago: x");
  assert.equal(at(5_000), "Background, listed 0s ago: x");
});

test("K2: an unparseable or missing time never reads as an empty age", () => {
  for (const since of ["not a date", undefined as unknown as string]) {
    const line = pendingWorkLine(sessionWith(since), NOW);
    assert.ok(line === null || !line.includes("listed :"), String(line));
  }
});

test("K2: a newline in the description does not reach the line", () => {
  const line = pendingWorkLine(
    sessionWith(new Date(NOW).toISOString(), "first\nsecond"),
    NOW,
  );
  assert.ok(line === null || !line.includes("\n"), String(line));
});

test("K3: only an In Progress card gives a line, and none without sessions", () => {
  for (const column of [
    "parked",
    "needs_input",
    "agent_done",
    "in_review",
    "done",
    "todo",
  ] as const)
    assert.equal(
      pendingWorkLine(card(column, [{ pendingWork: pending }]), NOW),
      null,
      column,
    );
  assert.equal(
    pendingWorkLine({ column: "in_progress", sessions: undefined }, NOW),
    null,
  );
  assert.equal(pendingWorkLine(card("in_progress", []), NOW), null);
});

test("K3: work of a sibling session is not the work of the active session", () => {
  const withActive = {
    column: "in_progress" as const,
    activeSessionId: "active",
    sessions: [
      { id: "active" },
      { id: "sibling", pendingWork: pending },
    ] as Session[],
  };
  assert.equal(pendingWorkLine(withActive, NOW), null);
});
