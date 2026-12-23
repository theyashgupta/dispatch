import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "./transcript-events.js";
import {
  groupScrollPinned,
  newMessageCount,
  runningRowOffset,
  newestTopSeq,
  scrollTopAfterResize,
} from "./chat-scroll.js";

test("a pinned list targets the bottom when the scroller shrinks", () => {
  assert.equal(scrollTopAfterResize(true, 228, 588), 588);
});

test("a reader who scrolled up keeps their position when the scroller shrinks", () => {
  assert.equal(scrollTopAfterResize(false, 120, 588), 120);
});

const msg = (
  seq: number,
  type: "user" | "assistant" | "notice",
  parent?: string,
): ChatEvent => ({
  id: `e${seq}${parent ?? ""}`,
  seq,
  type,
  text: "x",
  ...(parent ? { parent } : {}),
});

test("newMessageCount counts top level messages after the marker, not prepended or nested ones", () => {
  const events = [
    msg(1, "user"),
    msg(2, "assistant"),
    msg(3, "notice"),
    msg(4, "assistant"),
    msg(4, "assistant", "k"),
    msg(5, "user"),
  ];
  assert.equal(newMessageCount(events, 2), 2);
  assert.equal(newMessageCount([msg(0, "user"), ...events], 5), 0);
  assert.equal(newMessageCount(events, -1), 4);
});

test("newestTopSeq skips subagent steps", () => {
  assert.equal(newestTopSeq([msg(1, "user"), msg(2, "assistant", "k")]), 1);
  assert.equal(newestTopSeq([]), null);
});

test("only the group scrolls to reveal the running row above or below its viewport", () => {
  assert.equal(runningRowOffset(384, 400, 424), 40);
  assert.equal(runningRowOffset(384, -90, -66), -90);
  assert.equal(runningRowOffset(384, 30, 54), 0);
  assert.equal(runningRowOffset(384, 80, 580), 80);
  for (const bottom of [400, 900]) {
    assert.equal(scrollTopAfterResize(false, 120, bottom), 120);
    assert.equal(scrollTopAfterResize(true, 120, bottom), bottom);
  }
});

test("a reader above the group bottom keeps their place as running rows change or resize", () => {
  assert.equal(runningRowOffset(384, 400, 424, false), 0);
  assert.equal(runningRowOffset(384, -90, -66, false), 0);
  assert.equal(runningRowOffset(384, 400, 424, true), 40);
});

for (const [label, top, bottom] of [
  ["a row before the last row", 400, 424],
  ["a tall row", 80, 580],
] as const) {
  test(`revealing ${label} keeps the next running row in view until the user scrolls up`, () => {
    const body = {
      clientHeight: 384,
      scrollHeight: 1100,
      scrollTop: runningRowOffset(384, top, bottom),
    };
    const target = body.scrollTop;
    const pinned = groupScrollPinned(body, target);
    assert.equal(runningRowOffset(384, 480, 504, pinned), 120);
    body.scrollTop -= 10;
    assert.equal(groupScrollPinned(body, target), false);
    assert.equal(groupScrollPinned(body, null), false);
    body.scrollTop = body.scrollHeight - body.clientHeight;
    assert.equal(groupScrollPinned(body, null), true);
  });
}

test("a partial answer does not advance the read marker or the new count", () => {
  const events: ChatEvent[] = [
    msg(1, "user"),
    { type: "assistant", text: "hello", id: "live", seq: 2, partial: true },
  ];
  assert.equal(newMessageCount(events, 1), 0);
  assert.equal(newestTopSeq(events), 1);
});
