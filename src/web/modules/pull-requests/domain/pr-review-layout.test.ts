import assert from "node:assert/strict";
import test from "node:test";
import { reviewChatLayout } from "./pr-review-layout.js";

test("The chat fills the page if the rail leaves too little space", () => {
  assert.equal(reviewChatLayout(1024 - 240, null), "expanded");
  assert.equal(reviewChatLayout(843, null), "expanded");
});

test("The rail leaves at least 360 pixels for the detail", () => {
  assert.equal(reviewChatLayout(844, null), "rail");
  assert.equal(reviewChatLayout(1180 - 240, null), "rail");
  assert.equal(reviewChatLayout(1280 - 240, null), "rail");
  assert.equal(reviewChatLayout(1119, null), "rail");
});

test("The list fits when the detail has exactly 360 pixels", () => {
  assert.equal(reviewChatLayout(1120, null), "list");
});

test("The layout uses the saved chat width and the panel minimum", () => {
  assert.equal(reviewChatLayout(1120, 500), "rail");
  assert.equal(reviewChatLayout(940, 520), "expanded");
  assert.equal(reviewChatLayout(1060, 360), "list");
  assert.equal(reviewChatLayout(1059, 100), "rail");
});
