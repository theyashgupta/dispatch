import assert from "node:assert/strict";
import { test } from "node:test";
import {
  revealLength,
  interruptsFollow,
  wheelPixels,
  followBehavior,
  followState,
  requestPanel,
  shouldFocusRequest,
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
    "mine",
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
  assert.equal(followState(false, true, false).pinned, true);
  assert.equal(followState(false, true, true).pinned, false);
  assert.equal(followState(false, false, false).pinned, false);
  assert.equal(followState(true, false, false).pinned, true);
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
    followBehavior(
      followState(false, true, false).pinned,
      stream.arrival,
      false,
    ),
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

test("a wheel at the bottom ends the follow without showing the jump control", () => {
  assert.deepEqual(followState(true, true, true), {
    pinned: true,
    following: false,
  });
  assert.deepEqual(followState(true, true, false), {
    pinned: true,
    following: false,
  });
  assert.equal(followState(false, false, false).pinned, false);
});

test("a delta before the echo enters once while the pending send stays still", () => {
  const previous = rows("a", "pending-send");
  const next = rows("a", "tool", "pending-send");
  assert.deepEqual(enteringRows(previous, next), ["tool"]);
  assert.deepEqual(enteringRows(previous, next, true), []);
  assert.deepEqual(
    enteringRows(previous, rows("a", "x", "y", "z", "pending-send")),
    ["x", "y", "z"],
  );
  assert.deepEqual(
    enteringRows(previous, rows("a", "x", "y", "z", "w", "pending-send")),
    [],
  );
});

test("a pending send cannot turn a history refresh into a live append", () => {
  const previous = rows("a", "pending-send");
  const next = rows("a", "answer", "pending-send");
  assert.deepEqual(enteringRows(previous, next, true), []);
  assert.deepEqual(enteringRows(previous, rows("a", "mine", "answer")), [
    "mine",
    "answer",
  ]);
});

test("a failed answer restores panel focus even if the input has text", () => {
  assert.equal(shouldFocusRequest(false, false, false), true);
  assert.equal(shouldFocusRequest(false, false, true), false);
  assert.equal(shouldFocusRequest(true, false, false), false);
  assert.equal(shouldFocusRequest(false, true, true), true);
});

test("wheel and touch stop an active follow only", () => {
  for (const type of ["wheel", "touchstart"] as const) {
    assert.equal(interruptsFollow(true, { type }), true);
    assert.equal(interruptsFollow(false, { type }), false);
  }
});

test("only scroll keys interrupt a follow", () => {
  for (const key of [
    "ArrowUp",
    "ArrowDown",
    "PageUp",
    "PageDown",
    "Home",
    "End",
    " ",
  ])
    assert.equal(interruptsFollow(true, { type: "keydown", key }), true);
  for (const key of ["Enter", "Escape", "a", "Tab"])
    assert.equal(interruptsFollow(true, { type: "keydown", key }), false);
});

test("a pointer stops a follow only in the scrollbar gutter", () => {
  const type = "pointerdown";
  assert.equal(interruptsFollow(true, { type, x: 480, width: 480 }), true);
  assert.equal(interruptsFollow(true, { type, x: -1, width: 480 }), true);
  assert.equal(interruptsFollow(true, { type, x: 479, width: 480 }), false);
  assert.equal(interruptsFollow(true, { type, x: 0, width: 480 }), false);
});

test("the first wheel moves by the signed pixel, line or page distance", () => {
  assert.equal(wheelPixels(-300, 0, 600), -300);
  assert.equal(wheelPixels(-2.5, 1, 600), -40);
  assert.equal(wheelPixels(1, 2, 600), 600);
  assert.equal(wheelPixels(0.5, 0, 600), 0.5);
});

test("the first wheel leaves the reader above the bottom or pinned at the lower limit", () => {
  for (const delta of [-300, 300]) {
    const top = Math.min(1000, 1000 + wheelPixels(delta, 0, 500));
    const state = followState(top === 1000, false, true);
    assert.equal(state.pinned, delta > 0);
    assert.equal(state.following, false);
    assert.equal(
      followBehavior(state.pinned, false, false),
      delta > 0 ? "instant" : null,
    );
  }
});

test("reveal catches up within 300 ms even during a burst", () => {
  assert.equal(revealLength(0, 1000, 0), 952);
  assert.equal(revealLength(952, 1000, 100), 968);
  assert.equal(revealLength(968, 1000, 200), 1000);
  assert.equal(revealLength(3, 4, 50), 4);
});

test("the transcript replacement never starts a second rise", () => {
  const before = rowMotion(null, rows("user", "partial"), false, false);
  const after = rowMotion(before, rows("user", "saved"), false, false);
  assert.deepEqual(after.active, []);
  assert.equal(after.arrival, false);
});

test("reveal skips intermediate frames and finishes a burst in six ticks", () => {
  assert.equal(revealLength(0, 40, 49), 0);
  let shown = revealLength(0, 200, 0);
  for (let i = 0; i < 6; i++) shown = revealLength(shown, 200, 50);
  assert.equal(shown, 200);
});

test("a live batch can introduce an answer without animating every row", () => {
  const before = rowMotion(null, rows("old"), false, false);
  const after = rows("old", "user", "read", "edit", "answer");
  const live = rowMotion(before, after, false, false);
  assert.equal(live.arrival, false);
  assert.ok(live.appended.includes("answer"));
  assert.deepEqual(rowMotion(live, after, false, false).appended, []);
  assert.deepEqual(rowMotion(before, after, true, false).appended, []);
  assert.deepEqual(rowMotion(before, after, false, true).appended, []);
});
