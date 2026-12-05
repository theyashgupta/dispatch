import assert from "node:assert/strict";
import { test } from "node:test";
import type { PrRow } from "../../../../shared/pr-rows.js";
import { groupPrRows, initialsOf } from "./pr-list-rows.js";

function row(number: number, author: string): PrRow {
  return { key: `k${number}`, number, author } as PrRow;
}

test("rows split into From colleagues and Yours by the connected login, order kept", () => {
  const groups = groupPrRows(
    [row(1, "ana"), row(2, "Octo"), row(3, "filipe"), row(4, "octo")],
    "octo",
  );
  assert.deepEqual(
    groups.map((g) => [g.label, g.rows.map((r) => r.number)]),
    [
      ["From colleagues", [1, 3]],
      ["Yours", [2, 4]],
    ],
  );
});

test("an unknown login puts every row under From colleagues", () => {
  const groups = groupPrRows([row(1, "ana"), row(2, "")], null);
  assert.deepEqual(
    groups.map((g) => g.key),
    ["colleagues"],
  );
});

test("an empty author is never yours", () => {
  assert.deepEqual(
    groupPrRows([row(1, "")], "").map((g) => g.key),
    ["colleagues"],
  );
});

test("no rows give no group", () => {
  assert.deepEqual(groupPrRows([], "octo"), []);
});

test("initials are the first two characters uppercased, or a question mark", () => {
  assert.equal(initialsOf("mchen"), "MC");
  assert.equal(initialsOf("a"), "A");
  assert.equal(initialsOf(""), "?");
});
