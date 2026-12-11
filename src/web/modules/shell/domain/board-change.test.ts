import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY as LOCAL } from "../../../../shared/board-key.js";
import type { BoardKey } from "../../../../shared/types.js";
import { boardChangeReaction } from "./board-change.js";

const ACME = "ACME" as BoardKey;
const OPS = "OPS" as BoardKey;
const view = { board: ACME, split: OPS, selectedCardId: "c1" };

test("a deleted board shown as the primary board is left", () => {
  assert.deepEqual(
    boardChangeReaction(
      { type: "board_deleted", cardId: null, reason: "ACME" },
      view,
    ),
    { leftBoard: ACME, refetchCard: false },
  );
});

test("a deleted board shown in the split pane is left", () => {
  assert.equal(
    boardChangeReaction(
      { type: "board_deleted", cardId: null, reason: "OPS" },
      view,
    ).leftBoard,
    OPS,
  );
});

test("a deleted board this tab does not show changes nothing", () => {
  assert.deepEqual(
    boardChangeReaction(
      { type: "board_deleted", cardId: null, reason: "GONE" },
      { ...view, split: null },
    ),
    { leftBoard: null, refetchCard: false },
  );
});

test("a moved card that is open is fetched again", () => {
  assert.deepEqual(
    boardChangeReaction(
      { type: "card_board_moved", cardId: "c1", reason: "ACME-3" },
      view,
    ),
    { leftBoard: null, refetchCard: true },
  );
});

test("a moved card that is not open is not fetched", () => {
  assert.equal(
    boardChangeReaction(
      { type: "card_board_moved", cardId: "c2", reason: "ACME-3" },
      { ...view, board: LOCAL },
    ).refetchCard,
    false,
  );
});
