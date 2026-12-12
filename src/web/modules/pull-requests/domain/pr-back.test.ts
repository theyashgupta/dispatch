import assert from "node:assert/strict";
import { test } from "node:test";
import { stepsAfterOpen, stepsBackToList } from "./pr-back.js";

test("a detail the list opened goes back over each entry it pushed", () => {
  assert.equal(stepsBackToList(1), 1);
  assert.equal(stepsBackToList(3), 3);
});

test("a detail with no list behind it goes back zero steps", () => {
  assert.equal(stepsBackToList(undefined), 0);
  assert.equal(stepsBackToList(0), 0);
  assert.equal(stepsBackToList(-2), 0);
});

test("a history value that is not a whole number goes back zero steps", () => {
  assert.equal(stepsBackToList(Number.NaN), 0);
  assert.equal(stepsBackToList(1.5), 0);
  assert.equal(stepsBackToList("2"), 0);
  assert.equal(stepsBackToList(null), 0);
});

test("a row opened from the list is one step from it", () => {
  assert.equal(stepsAfterOpen(true, undefined), 1);
  assert.equal(stepsAfterOpen(true, 4), 1);
});

test("a row opened from a detail adds one step to the steps of that detail", () => {
  assert.equal(stepsAfterOpen(false, 1), 2);
  assert.equal(stepsAfterOpen(false, 2), 3);
});

test("a row opened from a detail with no list behind it has no list behind it", () => {
  assert.equal(stepsAfterOpen(false, undefined), 0);
  assert.equal(stepsAfterOpen(false, 0), 0);
});
