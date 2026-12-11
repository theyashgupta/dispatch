import assert from "node:assert/strict";
import { test } from "node:test";
import type { BoardKey } from "../../../../shared/types.js";
import {
  archiveAction,
  canDeleteBoard,
  deleteConfirmed,
  deletedBoardText,
  keyClash,
} from "./board-archive.js";

const local = { key: "LOCAL" as BoardKey };
const acme = { key: "ACME" as BoardKey };

test("only an archived board other than the default board can be deleted", () => {
  assert.equal(canDeleteBoard({ ...acme, archived: true }), true);
  assert.equal(canDeleteBoard({ ...acme, archived: false }), false);
  assert.equal(canDeleteBoard({ ...local, archived: true }), false);
});

test("Delete board unlocks only on the exact board name", () => {
  assert.equal(deleteConfirmed("Acme", "Acme"), true);
  assert.equal(deleteConfirmed("acme", "Acme"), false);
  assert.equal(deleteConfirmed("Acme ", "Acme"), false);
  assert.equal(deleteConfirmed("", "Acme"), false);
});

test("the delete toast counts the cards and the removed folders", () => {
  assert.equal(
    deletedBoardText("Acme", { deletedCards: 1, removedFolders: [] }),
    "Board Acme deleted with 1 card.",
  );
  assert.equal(
    deletedBoardText("Acme", { deletedCards: 3, removedFolders: ["/a"] }),
    "Board Acme deleted with 3 cards and 1 workspace folder.",
  );
  assert.equal(
    deletedBoardText("Acme", { deletedCards: 0, removedFolders: ["/a", "/b"] }),
    "Board Acme deleted with 0 cards and 2 workspace folders.",
  );
});

test("the default board has no archive item", () => {
  assert.deepEqual(archiveAction(local, 0), { kind: "none" });
  assert.deepEqual(archiveAction(local, 2), { kind: "none" });
});

test("a board with no running session can archive", () => {
  assert.deepEqual(archiveAction(acme, 0), { kind: "enabled" });
});

test("running sessions disable the archive item with the reason", () => {
  assert.deepEqual(archiveAction(acme, 2), {
    kind: "disabled",
    reason: "Stop the 2 running sessions first.",
  });
});

test("a single running session disables the archive item", () => {
  const action = archiveAction(acme, 1);
  assert.equal(action.kind, "disabled");
  assert.equal(
    action.kind === "disabled" ? action.reason : "",
    "Stop the 1 running session first.",
  );
});

test("keyClash needs a known Linear team key and a non-default board", () => {
  assert.equal(keyClash(acme, ["ACME", "ENG"]), true);
  assert.equal(keyClash(acme, ["ENG"]), false);
  assert.equal(keyClash(local, ["LOCAL"]), false);
});
