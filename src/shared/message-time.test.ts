import assert from "node:assert/strict";
import { test } from "node:test";
import { messageTime } from "./message-time.js";

const now = new Date(2025, 2, 6, 0, 10);
test("missing or invalid timestamps have no display", () => {
  for (const at of [undefined, "", "invalid"])
    assert.equal(messageTime(at, now), null);
});
test("relative dates use local calendar boundaries", () => {
  const today = messageTime("2025-03-06T00:05:00", now);
  assert.ok(today);
  assert.equal(today.tooltip, today.label + ", 6th March 2025");
  const yesterday = messageTime("2025-03-05T00:05:00", now);
  assert.equal(yesterday?.label, "yesterday at " + today.label);
  assert.equal(yesterday?.tooltip, today.label + ", 5th March 2025");
});
test("older dates include the year only across years and use English ordinals in the tooltip", () => {
  for (const day of [
    "1st",
    "2nd",
    "3rd",
    "11th",
    "12th",
    "13th",
    "21st",
    "22nd",
    "23rd",
    "31st",
  ]) {
    const date = new Date(2025, 0, parseInt(day, 10));
    const time = messageTime(date.toISOString(), now);
    assert.ok(time);
    assert.ok(time.tooltip.endsWith(day + " January 2025"));
    assert.doesNotMatch(time.label, /2025/);
  }
  assert.match(messageTime("2024-12-31T12:00:00", now)?.label ?? "", /2024/);
});
