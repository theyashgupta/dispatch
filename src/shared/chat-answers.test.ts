import assert from "node:assert/strict";
import { test } from "node:test";
import { finalAnswerIds } from "./chat-answers.js";
import type { ChatEvent } from "./transcript-events.js";

const events: ChatEvent[] = [
  { id: "u", seq: 1, type: "user", text: "Check" },
  { id: "a", seq: 2, type: "assistant", text: "Looking" },
  {
    id: "tool",
    seq: 3,
    type: "tool",
    name: "Read",
    summary: "Read",
    detail: { kind: "read", path: "a.ts" },
  },
  { id: "b", seq: 4, type: "assistant", text: "Done" },
  { id: "nested", seq: 5, type: "assistant", parent: "tool", text: "Step" },
  { id: "next", seq: 6, type: "user", text: "Again" },
  {
    id: "c",
    seq: 7,
    type: "assistant",
    text: "**Done**",
    partial: true,
    ended: true,
  },
];

test("only the last top-level answer in each completed turn qualifies", () => {
  assert.deepEqual([...finalAnswerIds([], false)], []);
  assert.deepEqual([...finalAnswerIds(events, true)], ["b"]);
  assert.deepEqual([...finalAnswerIds(events, false)], ["b", "c"]);
});

test("a blank or unfinished final event never promotes earlier text", () => {
  for (const last of [
    { text: "  \n" },
    { text: "still writing", partial: true },
  ]) {
    const turn: ChatEvent[] = [
      ...events.slice(1, 5),
      { type: "assistant", seq: 6, id: "last", ...last },
    ];
    assert.equal(finalAnswerIds(turn, false).size, 0);
  }
});
