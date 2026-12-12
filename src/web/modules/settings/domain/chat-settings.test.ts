import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHAT_IDLE_STOP_MINUTES_RANGE,
  CHAT_PROCESS_CAP_RANGE,
} from "../../../../shared/chats.js";
import { parseChatSetting } from "./chat-settings.js";

test("parseChatSetting takes a whole number at both ends of the range", () => {
  assert.equal(parseChatSetting("1", CHAT_IDLE_STOP_MINUTES_RANGE), 1);
  assert.equal(parseChatSetting(" 240 ", CHAT_IDLE_STOP_MINUTES_RANGE), 240);
  assert.equal(parseChatSetting("1", CHAT_PROCESS_CAP_RANGE), 1);
  assert.equal(parseChatSetting("6", CHAT_PROCESS_CAP_RANGE), 6);
});

test("parseChatSetting refuses empty, fractional and out of range input", () => {
  for (const text of ["", "0", "7", "2.5", "two"]) {
    assert.equal(parseChatSetting(text, CHAT_PROCESS_CAP_RANGE), null, text);
  }
  assert.equal(parseChatSetting("241", CHAT_IDLE_STOP_MINUTES_RANGE), null);
});
