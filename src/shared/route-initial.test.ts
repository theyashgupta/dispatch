import { test } from "node:test";
import assert from "node:assert/strict";
import { initialHash } from "./route.js";

test("a present hash is kept", () => {
  assert.equal(initialHash("#/inbox"), "#/inbox");
  assert.equal(initialHash("#/archive", true), "#/archive");
});

test("every empty hash opens the chat home", () => {
  assert.equal(initialHash(""), "#/chat");
  assert.equal(initialHash("#"), "#/chat");
  assert.equal(initialHash("#/"), "#/chat");
});

test("an empty hash that opens a push card goes to the board", () => {
  assert.equal(initialHash("", true), "#/board");
  assert.equal(initialHash("#", true), "#/board");
  assert.equal(initialHash("#/", true), "#/board");
});

test("an old workspace or orca hash opens the board", () => {
  assert.equal(initialHash("#/workspace"), "#/board");
  assert.equal(initialHash("#/workspace/X"), "#/board");
  assert.equal(initialHash("#/orca"), "#/board");
});

test("an unknown current hash is normalized to the board, not left as is", () => {
  assert.equal(initialHash("#/nope"), "#/board");
});

test("a current hash keeps its board query", () => {
  assert.equal(initialHash("#/board?board=ACME"), "#/board?board=ACME");
});

test("a current hash with an id keeps the id and the query", () => {
  assert.equal(initialHash("#/inbox/abc?board=ACME"), "#/inbox/abc?board=ACME");
});

test("an unknown page with a query maps to the board with the same query", () => {
  assert.equal(initialHash("#/nope?board=ACME"), "#/board?board=ACME");
});

test("a keyed board path keeps its segments on first load", () => {
  assert.equal(initialHash("#/boards/ACME/settings"), "#/boards/ACME/settings");
  assert.equal(
    initialHash("#/boards/ACME/settings?x=1"),
    "#/boards/ACME/settings?x=1",
  );
  assert.equal(
    initialHash("#/boards/ACME/inbox?x=1"),
    "#/boards/ACME/inbox?x=1",
  );
});

test("a pull request id with a slash stays one encoded id", () => {
  assert.equal(
    initialHash("#/pull-requests/org%2Frepo%2342"),
    "#/pull-requests/org%2Frepo%2342",
  );
});
