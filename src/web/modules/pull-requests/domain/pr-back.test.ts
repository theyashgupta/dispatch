import assert from "node:assert/strict";
import { test } from "node:test";
import { stepsAfterOpen, stepsBackToList } from "./pr-back.js";

test("a detail the list opened goes back over each entry it pushed", () => {
  assert.equal(stepsBackToList(1, 1), 1);
  assert.equal(stepsBackToList(3, 5), 3);
});

test("a detail with no list behind it goes back zero steps", () => {
  assert.equal(stepsBackToList(undefined, 4), 0);
  assert.equal(stepsBackToList(0, 4), 0);
  assert.equal(stepsBackToList(-2, 4), 0);
});

test("a history value that is not a whole number goes back zero steps", () => {
  assert.equal(stepsBackToList(Number.NaN, 4), 0);
  assert.equal(stepsBackToList(1.5, 4), 0);
  assert.equal(stepsBackToList("2", 4), 0);
  assert.equal(stepsBackToList(null, 4), 0);
});

test("steps past the first entry of the app history go back zero steps", () => {
  assert.equal(stepsBackToList(1, 0), 0);
  assert.equal(stepsBackToList(3, 2), 0);
  assert.equal(stepsBackToList(2, 2), 2);
});

test("a row opened from the list is one step from it", () => {
  assert.equal(stepsAfterOpen(true, undefined, 0), 1);
  assert.equal(stepsAfterOpen(true, 4, 0), 1);
});

test("a row opened from a detail adds one step to the steps of that detail", () => {
  assert.equal(stepsAfterOpen(false, 1, 1), 2);
  assert.equal(stepsAfterOpen(false, 2, 3), 3);
});

test("a row opened from a detail with no list behind it has no list behind it", () => {
  assert.equal(stepsAfterOpen(false, undefined, 3), 0);
  assert.equal(stepsAfterOpen(false, 0, 3), 0);
  assert.equal(stepsAfterOpen(false, 2, 1), 0);
});
