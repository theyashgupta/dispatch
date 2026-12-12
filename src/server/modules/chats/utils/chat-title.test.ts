import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_TITLE_MAX } from "../../../../shared/chats.js";
import { chatTitle, renamedTitle } from "./chat-title.js";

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

test("a rename is trimmed and cleaned like the automatic title", () => {
  assert.equal(renamedTitle("  Trip plan  "), "Trip plan");
  assert.equal(renamedTitle("Tab\there"), "Tab here");
  assert.equal(renamedTitle("Fix​ the bug"), "Fix the bug");
  assert.equal(renamedTitle("<b>bold</b> & co"), "<b>bold</b> & co");
});

test("a rename to nothing, to only spaces or invisible characters, or with a line break is refused", () => {
  for (const text of ["", "   ", "​‍", "one\ntwo", "one\rtwo"]) {
    assert.equal(renamedTitle(text), null, JSON.stringify(text));
  }
});

test("a rename of the title maximum is kept and one character more is refused", () => {
  assert.equal(
    renamedTitle("a".repeat(CHAT_TITLE_MAX)),
    "a".repeat(CHAT_TITLE_MAX),
  );
  assert.equal(renamedTitle("a".repeat(CHAT_TITLE_MAX + 1)), null);
  assert.equal(
    renamedTitle(`  ${"a".repeat(CHAT_TITLE_MAX)}  `),
    "a".repeat(CHAT_TITLE_MAX),
  );
});
