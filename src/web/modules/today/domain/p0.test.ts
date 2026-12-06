import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card, Column } from "../../../../shared/types.js";
import { P0_COUNTS, clampCount, rankToday, topPicks } from "./p0.js";

const NOW = new Date(2026, 8, 25, 10, 0, 0).getTime();
const TODAY = new Date(2026, 8, 25, 9, 0, 0).toISOString();
const THREE_DAYS_AGO = new Date(2026, 8, 22, 10, 0, 0).toISOString();
const TEN_DAYS_AGO = new Date(2026, 8, 15, 10, 0, 0).toISOString();

function card(
  id: string,
  column: Column,
  priority: number,
  updatedAt: string,
): Card {
  return {
    id,
    boardKey: DEFAULT_BOARD_KEY,
    issueId: id,
    identifier: id,
    title: `Card ${id}`,
    description: null,
    priority,
    column,
    updatedAt,
  };
}

const keys = (entries: { key: string }[]) => entries.map((e) => e.key);

test("a dismissed Inbox card is not a pick even when urgent", () => {
  const dismissed = {
    ...card("DIS", "inbox", 1, TODAY),
    inboxDismissedAt: TODAY,
  };
  assert.deepEqual(keys(rankToday([dismissed], "today", NOW)), []);
  assert.deepEqual(
    keys(
      rankToday([{ ...dismissed, inboxDismissedAt: undefined }], "today", NOW),
    ),
    ["DIS"],
  );
});

test("a needs_input card from 3 days ago ranks before an urgent card updated today (U3-05)", () => {
  const cards = [
    card("URG", "todo", 1, TODAY),
    card("NI", "needs_input", 3, THREE_DAYS_AGO),
  ];
  assert.deepEqual(keys(topPicks(rankToday(cards, "today", NOW), 3)), [
    "NI",
    "URG",
  ]);
});

test("an urgent card from 3 days ago is outside today and inside this week (U3-05)", () => {
  const cards = [card("OLD", "todo", 1, THREE_DAYS_AGO)];
  assert.deepEqual(keys(rankToday(cards, "today", NOW)), []);
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), ["OLD"]);
});

test("the week window drops entries older than 7 days", () => {
  const cards = [card("ANCIENT", "todo", 1, TEN_DAYS_AGO)];
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), []);
});

test("counts 3, 5, 9 and 1 give 3, 5, 5 and 3 picks from 7 entries (U3-05)", () => {
  const cards = Array.from({ length: 7 }, (_, i) =>
    card(`NI-${i}`, "needs_input", 3, TODAY),
  );
  assert.equal(topPicks(rankToday(cards, "today", NOW), 3).length, 3);
  assert.equal(topPicks(rankToday(cards, "today", NOW), 5).length, 5);
  assert.equal(topPicks(rankToday(cards, "today", NOW), 9).length, 5);
  assert.equal(topPicks(rankToday(cards, "today", NOW), 1).length, 3);
  assert.equal(clampCount(Number.NaN), 3);
});

test("tiers order needs input, urgent, then finished agent results", () => {
  const cards = [
    card("DONE-AGENT", "agent_done", 4, TODAY),
    card("URG", "in_progress", 1, TODAY),
    card("NI", "needs_input", 4, TODAY),
  ];
  const pool = rankToday(cards, "today", NOW);
  assert.deepEqual(keys(pool), ["NI", "URG", "DONE-AGENT"]);
  assert.deepEqual(
    pool.map((e) => e.tier),
    [1, 2, 5],
  );
});

test("within a tier: priority, then newest time, then key", () => {
  const cards = [
    card("b", "needs_input", 3, TODAY),
    card("a", "needs_input", 3, TODAY),
    card("older", "needs_input", 3, THREE_DAYS_AGO),
    card("high", "needs_input", 2, THREE_DAYS_AGO),
  ];
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), [
    "high",
    "a",
    "b",
    "older",
  ]);
});

test("an agent_done card ranks at least 75 on the priority scale", () => {
  const pool = rankToday([card("AD", "agent_done", 4, TODAY)], "today", NOW);
  assert.deepEqual(keys(pool), ["AD"]);
  assert.equal(pool[0].priority, 75);
});

test("non-urgent inbox, to do and in progress cards stay out; urgent done and parked cards too", () => {
  const cards = [
    card("INBOX", "inbox", 2, TODAY),
    card("TODO", "todo", 3, TODAY),
    card("WIP", "in_progress", 0, TODAY),
    card("REVIEW", "in_review", 2, TODAY),
    card("DONE", "done", 1, TODAY),
    card("PARKED", "parked", 1, TODAY),
  ];
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), []);
});

test("an unparsable time is outside every window, except for a needs_input card", () => {
  const cards = [
    card("NI", "needs_input", 3, "not a date"),
    card("URG", "todo", 1, "not a date"),
  ];
  assert.deepEqual(keys(rankToday(cards, "today", NOW)), ["NI"]);
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), ["NI"]);
});

test("chips and action labels follow the card column", () => {
  const cards = [
    card("NI-1", "needs_input", 3, TODAY),
    card("URG-1", "todo", 1, TODAY),
    card("URG-2", "in_review", 1, TODAY),
    card("AD-1", "agent_done", 2, TODAY),
  ];
  const byKey = new Map(rankToday(cards, "today", NOW).map((e) => [e.key, e]));
  const view = (k: string) => [byKey.get(k)?.actionLabel, byKey.get(k)?.chips];
  assert.deepEqual(view("NI-1"), ["Answer the agent", ["NI-1", "Needs Input"]]);
  assert.deepEqual(view("URG-1"), ["Start", ["URG-1", "To Do"]]);
  assert.deepEqual(view("URG-2"), ["Open", ["URG-2", "In Review"]]);
  assert.deepEqual(view("AD-1"), ["Review the result", ["AD-1", "Agent Done"]]);
  assert.equal(byKey.get("URG-1")?.source, "linear");
});

test("an agent_done card ignores the window like a needs_input card (U3-04 change)", () => {
  const cards = [
    card("AD-OLD", "agent_done", 3, TEN_DAYS_AGO),
    card("AD-BAD", "agent_done", 3, "not a date"),
    card("TODO-OLD", "todo", 1, TEN_DAYS_AGO),
  ];
  assert.deepEqual(keys(rankToday(cards, "today", NOW)), ["AD-OLD", "AD-BAD"]);
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), ["AD-OLD", "AD-BAD"]);
});

test("an urgent card in agent_done ranks as urgent but reads Review the result", () => {
  const [entry] = rankToday(
    [card("AD-URG", "agent_done", 1, TODAY)],
    "today",
    NOW,
  );
  assert.equal(entry.tier, 2);
  assert.equal(entry.actionLabel, "Review the result");
  assert.equal(entry.priority, 100);
});

test("group members never enter the pool; the group card stands for them", () => {
  const cards = [
    card("GRP", "needs_input", 3, TODAY),
    { ...card("MEM-1", "needs_input", 3, TODAY), groupId: "GRP" },
    { ...card("MEM-2", "needs_input", 3, TODAY), groupId: "GRP" },
  ];
  assert.deepEqual(keys(topPicks(rankToday(cards, "today", NOW), 3)), ["GRP"]);
});

test("the week window keeps an entry exactly 7 days old and drops one a millisecond older", () => {
  const edge = new Date(NOW - 604_800_000).toISOString();
  const older = new Date(NOW - 604_800_001).toISOString();
  const cards = [
    card("edge", "todo", 1, edge),
    card("older", "todo", 1, older),
  ];
  assert.deepEqual(keys(rankToday(cards, "week", NOW)), ["edge"]);
});

test("two entries with unparsable times in one tier order by key", () => {
  const cards = [
    card("NI-B", "needs_input", 3, "bad"),
    card("NI-A", "needs_input", 3, "also bad"),
  ];
  assert.deepEqual(keys(rankToday(cards, "today", NOW)), ["NI-A", "NI-B"]);
});

test("an urgent card in the inbox column enters as urgent with Open", () => {
  const [entry] = rankToday([card("INB", "inbox", 1, TODAY)], "today", NOW);
  assert.equal(entry.tier, 2);
  assert.equal(entry.actionLabel, "Open");
});

test("clampCount keeps 4 and lifts 0 to 3", () => {
  assert.equal(clampCount(4), 4);
  assert.equal(clampCount(0), 3);
});

test("an entry exactly at local midnight is inside today; one a millisecond earlier is not", () => {
  const midnight = new Date(2026, 8, 25, 0, 0, 0).getTime();
  const cards = [
    card("mid", "todo", 1, new Date(midnight).toISOString()),
    card("before", "todo", 1, new Date(midnight - 1).toISOString()),
  ];
  assert.deepEqual(keys(rankToday(cards, "today", NOW)), ["mid"]);
});

test("every offered P0 count survives the clamp", () => {
  for (const count of P0_COUNTS) assert.equal(clampCount(count), count);
});
