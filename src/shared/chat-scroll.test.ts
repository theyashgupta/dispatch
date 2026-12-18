import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "./transcript-events.js";
import {
  newMessageCount,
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
