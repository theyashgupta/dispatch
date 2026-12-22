import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "./transcript-events.js";
import {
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
