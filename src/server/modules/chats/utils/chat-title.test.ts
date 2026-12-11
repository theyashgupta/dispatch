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
