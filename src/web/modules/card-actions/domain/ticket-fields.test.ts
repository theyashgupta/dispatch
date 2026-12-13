import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { BoardKey } from "../../../../shared/types.js";
import { draftFields, ticketBoard } from "./ticket-fields.js";

const SEC = "SEC" as BoardKey;
const OLD = "OLD" as BoardKey;
const BOARDS = [
  { key: DEFAULT_BOARD_KEY, archived: false },
  { key: SEC, archived: false },
  { key: OLD, archived: true },
];

test("an open board stays the choice, and an unread board list keeps the choice", () => {
  assert.equal(ticketBoard(SEC, BOARDS), SEC);
  assert.equal(ticketBoard(OLD, undefined), OLD);
});

test("an archived or unknown board falls back to the default board", () => {
  assert.equal(ticketBoard(OLD, BOARDS), DEFAULT_BOARD_KEY);
  assert.equal(ticketBoard("GONE" as BoardKey, BOARDS), DEFAULT_BOARD_KEY);
});

const DRAFT = { title: "Chat title", description: "Draft body" };

test("an unedited dialog takes the whole draft", () => {
  assert.deepEqual(
    draftFields({ title: "Old title", description: "" }, DRAFT, false),
    DRAFT,
  );
});

test("an edited dialog keeps each typed field and fills only the blank ones", () => {
  assert.deepEqual(
    draftFields({ title: "Typed", description: " " }, DRAFT, true),
    { title: "Typed", description: "Draft body" },
  );
  assert.deepEqual(
    draftFields({ title: "", description: "Typed body" }, DRAFT, true),
    { title: "Chat title", description: "Typed body" },
  );
});
