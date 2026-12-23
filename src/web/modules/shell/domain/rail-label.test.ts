import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boardsRailDot,
  boardsRailLabel,
  navRailDot,
  navRailLabel,
  railLabel,
} from "./rail-label.js";

test("railLabel joins parts and returns the bare label with none", () => {
  assert.equal(railLabel("Inbox", []), "Inbox");
  assert.equal(railLabel("Inbox", ["a", "b"]), "Inbox, a, b");
});

test("railLabel ignores empty parts", () => {
  assert.equal(railLabel("Inbox", ["", "a", ""]), "Inbox, a");
  assert.equal(railLabel("Inbox", [""]), "Inbox");
});

test("boardsRailLabel names the board key and its live cards", () => {
  assert.equal(
    boardsRailLabel({ key: "LOCAL", liveCards: 3 }),
    "Boards, LOCAL, 3 live",
  );
  assert.equal(
    boardsRailLabel({ key: "LOCAL", liveCards: 1500 }),
    "Boards, LOCAL, 1,500 live",
  );
});

test("boardsRailLabel stays plain without live cards or a selected board", () => {
  assert.equal(boardsRailLabel({ key: "LOCAL", liveCards: 0 }), "Boards");
  assert.equal(boardsRailLabel(null), "Boards");
});

test("navRailLabel adds a formatted count only when positive", () => {
  assert.equal(navRailLabel("Inbox", 4), "Inbox, 4");
  assert.equal(navRailLabel("Inbox", 0), "Inbox");
  assert.equal(navRailLabel("Inbox", 1500), "Inbox, 1,500");
});

test("boardsRailDot appears only for live cards", () => {
  assert.equal(boardsRailDot(3), "live");
  assert.equal(boardsRailDot(0), null);
});

test("navRailDot is none without a count, muted when neutral, else accent", () => {
  assert.equal(navRailDot(0, false), null);
  assert.equal(navRailDot(0, true), null);
  assert.equal(navRailDot(4, true), "muted");
  assert.equal(navRailDot(4, false), "accent");
});
