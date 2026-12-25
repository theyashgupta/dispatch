import assert from "node:assert/strict";
import { test } from "node:test";
import { messageTime } from "./message-time.js";

test("missing or invalid timestamps have no display", () => {
  for (const at of [undefined, "", "invalid"])
    assert.equal(messageTime(at), null);
});

test("the same local clock time has the same label across days and years", () => {
  const clock = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  const label = clock.format(new Date(2025, 2, 6, 12, 31));
  for (const [date, full] of [
    ["2025-03-06", "6th March 2025"],
    ["2025-03-05", "5th March 2025"],
    ["2024-12-31", "31st December 2024"],
  ]) {
    assert.deepEqual(messageTime(date + "T12:31:00"), {
      label,
      tooltip: label + ", " + full,
    });
  }
});

test("the full date in the tooltip uses English ordinals", () => {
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
    const time = messageTime(date.toISOString());
    assert.ok(time);
    assert.ok(time.tooltip.endsWith(day + " January 2025"));
  }
});
