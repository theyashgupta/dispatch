import assert from "node:assert/strict";
import { test } from "node:test";
import { isStoppedTurn } from "./transcript-events.js";

test("only a stop notice or a cancelled boundary marks a stopped turn", () => {
  assert.ok(isStoppedTurn({ type: "notice", text: "Stopped by you" }));
  assert.ok(isStoppedTurn({ type: "turn", stopped: true }));
  assert.equal(isStoppedTurn({ type: "turn" }), false);
  assert.equal(
    isStoppedTurn({ type: "assistant", text: "Stopped by you" }),
    false,
  );
});

test("stopped errors and ordinary errors remain distinct", () => {
  assert.ok(isStoppedTurn({ type: "error", text: "Lost", stopped: true }));
  assert.equal(isStoppedTurn({ type: "error", text: "Lost" }), false);
});
