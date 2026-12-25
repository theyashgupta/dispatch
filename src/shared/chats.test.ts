import assert from "node:assert/strict";
import { test } from "node:test";
import { CHAT_PERMISSION_MODES, chatCapRefusal } from "./chats.js";

test("chatCapRefusal names the configured cap", () => {
  assert.equal(
    chatCapRefusal(2),
    "2 chats are working. Wait for one to finish, or stop one.",
  );
  assert.equal(
    chatCapRefusal(6),
    "6 chats are working. Wait for one to finish, or stop one.",
  );
});

test("chatCapRefusal uses the singular form for a cap of 1", () => {
  assert.equal(
    chatCapRefusal(1),
    "1 chat is working. Wait for it to finish, or stop it.",
  );
});

test("the chat permission menu starts supervised", () => {
  assert.deepEqual(CHAT_PERMISSION_MODES, [
    "ask",
    "acceptEdits",
    "auto",
    "skip",
  ]);
});
