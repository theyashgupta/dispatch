import assert from "node:assert/strict";
import test from "node:test";
import { claudeTurnWork } from "./claude-interrupt.js";

const user = (uuid: string, content: unknown, extra = {}): string =>
  JSON.stringify({ type: "user", uuid, message: { content }, ...extra });
const assistant = (uuid: string, content: unknown[], extra = {}): string =>
  JSON.stringify({ type: "assistant", uuid, message: { content }, ...extra });
const marker = (uuid: string, text = "[Request interrupted by user]"): string =>
  user(uuid, [{ type: "text", text }]);

test("no line after the user line is no work", () => {
  assert.deepEqual(claudeTurnWork([user("u1", "hello")]), {
    worked: false,
    userId: "u1",
    userText: "hello",
  });
});

test("a marker after the user line is no work", () => {
  assert.equal(
    claudeTurnWork([user("u1", "hello"), marker("m1")]).worked,
    false,
  );
  assert.equal(
    claudeTurnWork([
      user("u1", "hello"),
      marker("m1", "[Request interrupted by user for tool use]"),
    ]).userId,
    "u1",
  );
});

test("thinking only is no work", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "thinking", thinking: "hmm" }]),
    marker("m1"),
  ];
  assert.equal(claudeTurnWork(lines).worked, false);
});

test("assistant text is work", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "text", text: "Hi" }]),
  ];
  assert.equal(claudeTurnWork(lines).worked, true);
});

test("an empty assistant text is no work", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "text", text: "  " }]),
  ];
  assert.equal(claudeTurnWork(lines).worked, false);
});

test("a tool call is work, and its result is not a user line", () => {
  const lines = [
    user("u1", "hello"),
    assistant("a1", [{ type: "tool_use", id: "t1", name: "Bash", input: {} }]),
    user("u2", [{ type: "tool_result", tool_use_id: "t1", content: "ok" }]),
    marker("m1"),
  ];
  assert.deepEqual(claudeTurnWork(lines), {
    worked: true,
    userId: "u1",
    userText: "hello",
  });
});

test("only the work after the last user line counts", () => {
  const lines = [
    user("u1", "first"),
    assistant("a1", [{ type: "text", text: "done" }]),
    user("u2", "second"),
    marker("m1"),
  ];
  assert.deepEqual(claudeTurnWork(lines), {
    worked: false,
    userId: "u2",
    userText: "second",
  });
});

test("meta, sidechain and notification lines are not user lines and not work", () => {
  const lines = [
    user("u1", "hello"),
    user("u2", "ctx", { isMeta: true }),
    user("u3", "note", { origin: { kind: "task-notification" } }),
    assistant("a1", [{ type: "text", text: "sub" }], { isSidechain: true }),
    assistant("a2", [{ type: "text", text: "meta" }], { isMeta: true }),
  ];
  assert.deepEqual(claudeTurnWork(lines), {
    worked: false,
    userId: "u1",
    userText: "hello",
  });
});

test("an attachment message gives its text blocks only", () => {
  const lines = [
    user("u1", [
      { type: "text", text: "look" },
      { type: "image", source: { type: "base64", data: "AAAA" } },
    ]),
  ];
  assert.equal(claudeTurnWork(lines).userText, "look");
});

test("bad lines and an empty transcript give no user line", () => {
  assert.deepEqual(claudeTurnWork(["", "not json"]), {
    worked: false,
    userId: null,
    userText: "",
  });
});
