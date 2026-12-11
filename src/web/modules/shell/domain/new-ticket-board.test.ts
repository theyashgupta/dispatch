import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardKey } from "../../../../shared/types.js";
import { newTicketBoard } from "./new-ticket-board.js";

const ORC = "ORC" as BoardKey;
const OPS = "OPS" as BoardKey;

test("on a board page the shortcut makes the ticket on that board", () => {
  assert.equal(newTicketBoard("board", ORC, null), ORC);
});

test("on a split board the focused pane wins", () => {
  assert.equal(newTicketBoard("board", ORC, OPS), OPS);
});

test("off a board page the shortcut asks for a board", () => {
  for (const page of ["inbox", "tickets", "today", "settings"] as const) {
    assert.equal(newTicketBoard(page, ORC, OPS), null, page);
  }
});
