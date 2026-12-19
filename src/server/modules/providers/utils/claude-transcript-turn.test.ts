import test from "node:test";
import assert from "node:assert/strict";
import {
  isInterruptMarker,
  transcriptTurnEnded,
} from "./claude-transcript-turn.js";

const line = (entry: unknown) => JSON.stringify(entry);
const user = (content: unknown, extra = {}) =>
  line({ type: "user", message: { role: "user", content }, ...extra });
const assistant = (stop: string | null, content: unknown[], extra = {}) =>
  line({
    type: "assistant",
    message: { role: "assistant", stop_reason: stop, content },
    ...extra,
  });
const text = (t: string) => ({ type: "text", text: t });
const toolUse = (id: string) => ({ type: "tool_use", id, name: "Bash" });
const toolResult = (id: string) => ({ type: "tool_result", tool_use_id: id });

void test("an end_turn assistant entry with every tool answered ends the turn", () => {
  assert.equal(
    transcriptTurnEnded([
      user("do it"),
      assistant("tool_use", [toolUse("t1")]),
      user([toolResult("t1")]),
      assistant("end_turn", [text("done")]),
      line({ type: "last-prompt" }),
      "",
    ]),
    true,
  );
});

void test("a tool_use without its result does not end the turn", () => {
  assert.equal(
    transcriptTurnEnded([
      user("do it"),
      assistant("tool_use", [toolUse("t1")]),
    ]),
    false,
  );
  assert.equal(
    transcriptTurnEnded([
      user("do it"),
      assistant("end_turn", [toolUse("t2"), text("odd")]),
    ]),
    false,
  );
});

void test("a user message or a tool result last means a turn is running", () => {
  assert.equal(
    transcriptTurnEnded([assistant("end_turn", [text("hi")]), user("next")]),
    false,
  );
  assert.equal(
    transcriptTurnEnded([
      assistant("tool_use", [toolUse("t1")]),
      user([toolResult("t1")]),
    ]),
    false,
  );
});

void test("the user interrupt marker ends the turn, as a string or a text block", () => {
  assert.equal(
    transcriptTurnEnded([
      user("go"),
      user([text("[Request interrupted by user]")]),
    ]),
    true,
  );
  assert.equal(
    transcriptTurnEnded([
      assistant("tool_use", [toolUse("t1")]),
      user([toolResult("t1")]),
      user("[Request interrupted by user for tool use]"),
    ]),
    true,
  );
});

void test("sidechain entries are skipped", () => {
  assert.equal(
    transcriptTurnEnded([
      assistant("end_turn", [text("main done")]),
      assistant("tool_use", [toolUse("s1")], { isSidechain: true }),
    ]),
    true,
  );
});

void test("an empty tail, an unparsable line or another stop reason never reads as ended", () => {
  assert.equal(transcriptTurnEnded([]), false);
  assert.equal(
    transcriptTurnEnded([assistant("end_turn", [text("x")]), '{"type":"ass']),
    false,
  );
  assert.equal(
    transcriptTurnEnded([assistant("max_tokens", [text("x")])]),
    false,
  );
});

void test("isInterruptMarker accepts the stop texts and nothing else", () => {
  assert.equal(isInterruptMarker("[Request interrupted by user]"), true);
  assert.equal(
    isInterruptMarker(" [Request interrupted by user for tool use]\n"),
    true,
  );
  assert.equal(
    isInterruptMarker("[Request interrupted by user] and more"),
    false,
  );
  assert.equal(
    isInterruptMarker("please [Request interrupted by user]"),
    false,
  );
});
