import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryRefusalCopy, startRefusalText } from "./memory-refusal.js";

test("each subject reads into the sentence with the reason", () => {
  assert.equal(
    memoryRefusalCopy("start", "swap is full"),
    "Not enough memory to start: swap is full. Try again after a loop finishes.",
  );
  assert.equal(
    memoryRefusalCopy("start the group", "swap is full"),
    "Not enough memory to start the group: swap is full. Try again after a loop finishes.",
  );
  assert.equal(
    memoryRefusalCopy("resume", "swap is full"),
    "Not enough memory to resume: swap is full. Try again after a loop finishes.",
  );
});

test("a missing or empty reason falls back to memory is low", () => {
  const expected =
    "Not enough memory to start: memory is low. Try again after a loop finishes.";
  assert.equal(memoryRefusalCopy("start", undefined), expected);
  assert.equal(memoryRefusalCopy("start", ""), expected);
});

test("a refused start reads as the memory sentence for the memory variant", () => {
  assert.equal(
    startRefusalText({ error: "swap is full", variant: "memory" }),
    "Not enough memory to start: swap is full. Try again after a loop finishes.",
  );
});

test("a paused card refusal reads as a sentence that says to resume the loop", () => {
  assert.equal(
    startRefusalText({ error: "card-paused" }),
    "Can't start: this loop is paused. Resume the loop first.",
  );
});

test("a server phrase reads as a sentence with a capital and a period", () => {
  assert.equal(
    startRefusalText({ error: "a session start is already in progress" }),
    "A session start is already in progress.",
  );
  assert.equal(
    startRefusalText({ error: "repo gone", variant: "config" }),
    "Repo gone.",
  );
});

test("a server text that is already a sentence keeps its one period", () => {
  assert.equal(
    startRefusalText({
      error: "Wait until the delete of this board is complete.",
    }),
    "Wait until the delete of this board is complete.",
  );
  assert.equal(startRefusalText({ error: "Start failed." }), "Start failed.");
});

test("an unknown kebab code never shows raw", () => {
  assert.equal(
    startRefusalText({ error: "board-busy" }),
    "Can't start this card. Try again.",
  );
  assert.equal(
    startRefusalText({ error: "account-signed-out", variant: "account" }),
    "Can't start this card. Try again.",
  );
});
