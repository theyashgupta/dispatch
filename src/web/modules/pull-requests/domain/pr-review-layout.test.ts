import assert from "node:assert/strict";
import test from "node:test";
import { reviewChatLayout } from "./pr-review-layout.js";

test("At 1024 pixels the rail leaves 360 pixels each for detail and chat", () => {
  assert.deepEqual(reviewChatLayout(1024 - 240, null), {
    layout: "rail",
    chatWidth: 360,
  });
});

test("The chat fills the page only when both columns cannot fit", () => {
  assert.deepEqual(reviewChatLayout(783, null), {
    layout: "expanded",
    chatWidth: 783,
  });
});

test("The chat uses the space left after the rail and detail", () => {
  for (const [pageWidth, chatWidth] of [
    [785, 361],
    [843, 419],
    [844, 420],
    [860, 420],
    [940, 420],
    [1040, 420],
    [1119, 420],
  ]) {
    assert.deepEqual(reviewChatLayout(pageWidth, null), {
      layout: "rail",
      chatWidth,
    });
  }
});

test("The list fits when the detail has exactly 360 pixels", () => {
  assert.deepEqual(reviewChatLayout(1120, null), {
    layout: "list",
    chatWidth: 420,
  });
});

test("The layout limits the saved width only while space is tight", () => {
  assert.deepEqual(reviewChatLayout(940, 520), {
    layout: "rail",
    chatWidth: 516,
  });
  assert.deepEqual(reviewChatLayout(944, 520), {
    layout: "rail",
    chatWidth: 520,
  });
  assert.deepEqual(reviewChatLayout(1060, 360), {
    layout: "list",
    chatWidth: 360,
  });
  assert.deepEqual(reviewChatLayout(1059, 100), {
    layout: "rail",
    chatWidth: 360,
  });
});
