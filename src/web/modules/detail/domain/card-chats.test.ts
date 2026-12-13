import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import { chatFromCardLocation, linkedChats } from "./card-chats.js";

const chats = [
  { id: "a", lastMessageAt: "2026-01-01T00:00:00Z", fromCardId: "c1" },
  { id: "b", lastMessageAt: "2026-01-03T00:00:00Z", ticketIds: ["c2", "c1"] },
  { id: "c", lastMessageAt: "2026-01-02T00:00:00Z", ticketIds: ["c2"] },
  { id: "d", lastMessageAt: "2026-01-04T00:00:00Z" },
];

test("a card lists the chats made from it and the chats it was made from, newest first", () => {
  assert.deepEqual(
    linkedChats(chats, "c1").map((c) => c.id),
    ["b", "a"],
  );
  assert.deepEqual(
    linkedChats(chats, "c2").map((c) => c.id),
    ["b", "c"],
  );
});

test("a card with no linked chat lists none", () => {
  assert.deepEqual(linkedChats(chats, "c9"), []);
});

test("the chat home link carries the card and the board of the card", () => {
  assert.equal(
    chatFromCardLocation("c 1", DEFAULT_BOARD_KEY),
    "/chat?from=c%201",
  );
  assert.equal(chatFromCardLocation("c1", "ORC"), "/chat?board=ORC&from=c1");
});
