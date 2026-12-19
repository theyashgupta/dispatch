import assert from "node:assert/strict";
import { test } from "node:test";
import {
  followBehavior,
  followState,
  requestPanel,
  rowMotion,
  answerAllowed,
} from "./chat-motion.js";

const rows = (...ids: string[]) => ids.map((id) => ({ id }));
function enteringRows(
  previous: ReturnType<typeof rows> | null,
  next: ReturnType<typeof rows>,
  history = false,
) {
  const before = previous && rowMotion(null, previous, true, false);
  return rowMotion(before, next, history, false).active;
}

test("initial history, a prepend, a refetch and a replay stay still", () => {
  const old = rows("a", "b");
  assert.deepEqual(enteringRows(null, old), []);
  assert.deepEqual(enteringRows(old, rows("z", "a", "b")), []);
  assert.deepEqual(enteringRows(old, rows("a", "x", "b")), []);
  assert.deepEqual(enteringRows(old, rows("a", "b", "c"), true), []);
  assert.deepEqual(enteringRows(old, rows("x", "y")), []);
});
test("a send, reply and tool can enter together, but a token cannot", () => {
  const next = rows("a", "mine", "reply", "tool");
  assert.deepEqual(enteringRows(rows("a"), next), ["mine", "reply", "tool"]);
  assert.deepEqual(
    enteringRows(
      next,
      next.map((row) => ({ ...row, text: "more" })),
    ),
    [],
  );
  assert.deepEqual(enteringRows(rows("a", "pending-send"), next), [
    "reply",
    "tool",
  ]);
  assert.deepEqual(enteringRows([], rows("mine")), ["mine"]);
});
test("a large batch stays still", () => {
  for (const count of [4, 200])
    assert.deepEqual(
      enteringRows(
        rows("a"),
        rows("a", ...Array.from({ length: count }, (_, i) => String(i))),
      ),
      [],
    );
});
test("only an arrival at the bottom scrolls smoothly", () => {
  assert.equal(followBehavior(true, true, false), "smooth");
  assert.equal(followBehavior(true, false, false), "instant");
  assert.equal(followBehavior(true, true, true), "instant");
  assert.equal(followBehavior(false, true, false), null);
});
test("a follow hides the jump control until the reader interrupts it", () => {
  assert.equal(followState(false, true, false), true);
  assert.equal(followState(false, true, true), false);
  assert.equal(followState(false, false, false), false);
  assert.equal(followState(true, false, false), true);
});
test("the answer removes the active request immediately and only an inert copy can remain", () => {
  assert.deepEqual(requestPanel("a", null, false), { panel: "a", inert: true });
  assert.deepEqual(requestPanel("a", "b", false), { panel: "b", inert: false });
  assert.deepEqual(requestPanel("a", null, true), {
    panel: null,
    inert: false,
  });
  assert.deepEqual(requestPanel(null, null, false), {
    panel: null,
    inert: false,
  });
});

test("a fast token keeps the first animation but follows immediately", () => {
  const first = rowMotion(null, rows("old"), false, false);
  const append = rowMotion(first, rows("old", "reply"), false, false);
  assert.equal(append.arrival, true);
  const stream = rowMotion(append, rows("old", "reply"), false, false);
  assert.deepEqual(stream.active, ["reply"]);
  assert.equal(
    followBehavior(followState(false, true, false), stream.arrival, false),
    "instant",
  );
  assert.deepEqual(
    rowMotion(first, rows("old", "reply"), false, true).active,
    [],
  );
});

test("only the first click can send an answer unless the answer fails", () => {
  assert.equal(answerAllowed("q", null, null, undefined), true);
  assert.equal(answerAllowed("q", "q", null, undefined), false);
  assert.equal(answerAllowed("q", null, "q", undefined), false);
  assert.equal(answerAllowed("q", null, "q", "q"), true);
  assert.equal(answerAllowed("next", null, "q", undefined), true);
});
