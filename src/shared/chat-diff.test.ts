import assert from "node:assert/strict";
import { test } from "node:test";
import { diffStat, splitRows, unifiedRows } from "./chat-diff.js";

const hunk = {
  oldStart: 10,
  newStart: 20,
  lines: [
    " keep",
    "-old a",
    "-old b",
    "+new a",
    " tail",
    "+only added",
    "\\ No newline at end of file",
  ],
};

test("unified rows number old and new lines and drop marker lines", () => {
  assert.deepEqual(unifiedRows(hunk), [
    { oldNo: 10, newNo: 20, text: "keep", kind: "context" },
    { oldNo: 11, newNo: null, text: "old a", kind: "removed" },
    { oldNo: 12, newNo: null, text: "old b", kind: "removed" },
    { oldNo: null, newNo: 21, text: "new a", kind: "added" },
    { oldNo: 13, newNo: 22, text: "tail", kind: "context" },
    { oldNo: null, newNo: 23, text: "only added", kind: "added" },
  ]);
});

test("split rows pair a removed run with the added run after it", () => {
  assert.deepEqual(splitRows(hunk), [
    {
      left: { no: 10, text: "keep", kind: "context" },
      right: { no: 20, text: "keep", kind: "context" },
    },
    {
      left: { no: 11, text: "old a", kind: "removed" },
      right: { no: 21, text: "new a", kind: "added" },
    },
    { left: { no: 12, text: "old b", kind: "removed" }, right: null },
    {
      left: { no: 13, text: "tail", kind: "context" },
      right: { no: 22, text: "tail", kind: "context" },
    },
    { left: null, right: { no: 23, text: "only added", kind: "added" } },
  ]);
});

test("an added run followed by a removed run starts a new pair", () => {
  const rows = splitRows({ oldStart: 1, newStart: 1, lines: ["+a", "-b"] });
  assert.deepEqual(rows, [
    { left: null, right: { no: 1, text: "a", kind: "added" } },
    { left: { no: 1, text: "b", kind: "removed" }, right: null },
  ]);
});

test("a hunk built from tool input with both starts at 0 carries no line numbers", () => {
  assert.deepEqual(
    unifiedRows({ oldStart: 0, newStart: 0, lines: ["-a", "+b", " c"] }).map(
      (row) => [row.oldNo, row.newNo],
    ),
    [
      [null, null],
      [null, null],
      [null, null],
    ],
  );
});

test("diffStat counts added and removed lines and skips markers", () => {
  assert.deepEqual(
    diffStat([
      { oldStart: 1, newStart: 1, lines: [" a", "-b", "+c", "+d"] },
      {
        oldStart: 9,
        newStart: 10,
        lines: ["-e", "\\ No newline at end of file"],
      },
    ]),
    { added: 2, removed: 2 },
  );
});
