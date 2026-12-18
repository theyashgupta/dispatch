import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STATUS_VALUES,
  DEFAULT_STATUS_SELECTION,
  parseStatusSelection,
  moveStatusValue,
  toggleStatusValue,
  statusItemId,
  filterStatusItems,
} from "./status-values.js";

test("ids are unique and missing or invalid preferences reset to defaults", () => {
  const ids = STATUS_VALUES.map((value) => value.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(DEFAULT_STATUS_SELECTION, [
    "context",
    "model",
    "effort",
    "window-week",
    "cost",
  ]);
  for (const raw of [undefined, null, "cost", {}])
    assert.deepEqual(parseStatusSelection(raw), DEFAULT_STATUS_SELECTION);
  assert.deepEqual(parseStatusSelection(["cost", "bad", 1, "cost", "model"]), [
    "cost",
    "model",
  ]);
  assert.deepEqual(parseStatusSelection([]), []);
});

test("clearing hides a value and selecting it again appends it", () => {
  const hidden = toggleStatusValue(DEFAULT_STATUS_SELECTION, "model");
  assert.deepEqual(hidden, ["context", "effort", "window-week", "cost"]);
  assert.deepEqual(toggleStatusValue(hidden, "model"), [...hidden, "model"]);
});

test("moves swap neighbors and stop at either end", () => {
  const ids = parseStatusSelection(["model", "cost"]);
  const moved = moveStatusValue(ids, "cost", -1);
  assert.deepEqual(moved, ["cost", "model"]);
  assert.deepEqual(moveStatusValue(moved, "cost", 1), ids);
  assert.deepEqual(moveStatusValue(ids, "model", -1), ids);
  assert.deepEqual(moveStatusValue(ids, "cost", 1), ids);
  assert.deepEqual(moveStatusValue(ids, "branch", -1), ids);
});

test("each item maps to its value and only supported windows have ids", () => {
  for (const { id } of STATUS_VALUES) {
    const item =
      id === "window-5h" || id === "window-week"
        ? {
            kind: "window" as const,
            windowLabel: id === "window-5h" ? "5h" : "Week",
            text: "",
          }
        : { kind: id, text: "" };
    assert.equal(statusItemId(item), id);
  }
  assert.equal(
    statusItemId({ kind: "window", windowLabel: "Team", text: "" }),
    null,
  );
});

test("filter uses saved order and drops hidden and unknown values", () => {
  const items = [
    { kind: "model", text: "x" },
    { kind: "window", windowLabel: "Team", text: "" },
    { kind: "branch", text: "main" },
    { kind: "window", windowLabel: "Week", text: "" },
  ] as const;
  assert.deepEqual(filterStatusItems(items, ["window-week", "model", "cost"]), [
    items[3],
    items[0],
  ]);
});
