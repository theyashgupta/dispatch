import assert from "node:assert/strict";
import { test } from "node:test";
import { stepsBackToList } from "./pr-back.js";

test("a detail the list opened goes back over each entry it pushed", () => {
  assert.equal(stepsBackToList(4, 5), 1);
  assert.equal(stepsBackToList(4, 7), 3);
});

test("a detail with no list behind it goes back zero steps", () => {
  assert.equal(stepsBackToList(null, 5), 0);
  assert.equal(stepsBackToList(5, 5), 0);
  assert.equal(stepsBackToList(6, 5), 0);
});

test("an index that is not a number goes back zero steps", () => {
  assert.equal(stepsBackToList(0, Number.NaN), 0);
});
