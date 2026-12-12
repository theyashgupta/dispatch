import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";
import { chatTitle } from "./chat-title.js";

test("the title is the first line with text, trimmed", () => {
  assert.equal(
    chatTitle("\n  Fix the login bug  \nmore detail"),
    "Fix the login bug",
  );
});

test("a long first line is cut to the title maximum", () => {
  assert.equal(chatTitle("a".repeat(200)).length, CHAT_TITLE_MAX);
});

test("a message with no text gets the fixed title", () => {
  assert.equal(chatTitle(" \n "), "New chat");
});

test("a tab or a carriage return becomes a space, not nothing", () => {
  assert.equal(chatTitle("Tab\there"), "Tab here");
  assert.equal(chatTitle("Line one\r\nLine two"), "Line one");
});

for (const [name, char] of [
  ["NUL", "\u0000"],
  ["zero-width space", "​"],
  ["zero-width non-joiner", "‌"],
  ["zero-width joiner", "‍"],
  ["word joiner", "⁠"],
  ["byte order mark", "﻿"],
  ["escape", "\u001B"],
  ["delete", "\u007F"],
] as const) {
  test(`a ${name} is removed from the title, and a line of only it gets the fixed title`, () => {
    assert.equal(chatTitle(`Fix${char} the bug`), "Fix the bug");
    assert.equal(chatTitle(`${char}${char}`), "New chat");
    assert.equal(chatTitle(`${char} \nSecond line`), "Second line");
  });
}
