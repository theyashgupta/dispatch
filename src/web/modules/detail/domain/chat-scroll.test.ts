import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { newMessageCount, newestTopSeq } from "./chat-scroll.js";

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
