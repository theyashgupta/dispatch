import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "./board-key.js";
import { columnCount, pageCounts } from "./snapshot-counts.js";
import type { BoardSnapshot, Card } from "./types.js";

const card: Card = {
  id: "A",
  boardKey: DEFAULT_BOARD_KEY,
  issueId: "A",
  identifier: "A",
  title: "Card",
  description: null,
  priority: 0,
  column: "done",
  updatedAt: "2026-10-01T00:00:00Z",
};

const board: BoardSnapshot = {
  boardKey: DEFAULT_BOARD_KEY,
  syncedAt: null,
  cards: [card],
  cardCount: 410,
  ticketCount: 301,
  doneCounts: { total: 400, awaiting: 0, cleaned: 400 },
};

test("Board and Tickets headers and the Tickets entry use snapshot totals", () => {
  assert.deepEqual(pageCounts(board), { board: 410, tickets: 301 });
  assert.deepEqual(pageCounts({ ...board, cardCount: 0, ticketCount: 0 }), {
    board: 0,
    tickets: 0,
  });
});

test("older snapshots use loaded cards for the headers, entry and Done pill", () => {
  const old: BoardSnapshot = {
    boardKey: DEFAULT_BOARD_KEY,
    syncedAt: null,
    cards: [card, { ...card, id: "B", source: "local" }],
  };
  assert.deepEqual(pageCounts(old), { board: 2, tickets: 1 });
  assert.equal(columnCount("done", 2, old.doneCounts?.total), 2);
});

test("the mobile pill and column header use the full total only for Done", () => {
  assert.equal(columnCount("done", 50, board.doneCounts?.total), 400);
  assert.equal(columnCount("todo", 3, board.doneCounts?.total), 3);
});
