import assert from "node:assert/strict";
import { test } from "node:test";
import { emptySessionUsage, statusBarView } from "./session-usage.js";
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
    "window-5h",
    "window-week",
    "window-other",
    "budget",
    "cost",
    "time",
    "branch",
    "folder",
    "permission",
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
  assert.deepEqual(
    hidden,
    DEFAULT_STATUS_SELECTION.filter((id) => id !== "model"),
  );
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

test("each item maps to its value and additional windows share a preference", () => {
  for (const { id } of STATUS_VALUES) {
    const item =
      id === "window-5h" || id === "window-week" || id === "window-other"
        ? {
            kind: "window" as const,
            windowLabel:
              id === "window-5h"
                ? "5h"
                : id === "window-week"
                  ? "Week"
                  : "Weekly Team",
            text: "",
          }
        : { kind: id, text: "" };
    assert.equal(statusItemId(item), id);
  }
  assert.equal(
    statusItemId({ kind: "window", windowLabel: "Team", text: "" }),
    "window-other",
  );
});

test("filter uses saved order and drops hidden and unavailable values", () => {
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

test("defaults preserve the session order with context first, including scoped windows", () => {
  for (const labels of [
    ["5h", "Week", "Weekly Team", "Weekly Pro"],
    ["Weekly Team", "Week", "Weekly Pro", "5h"],
  ]) {
    const { items } = statusBarView({
      live: true,
      now: 61000,
      budget: { spent: 2, limit: 5 },
      usage: {
        ...emptySessionUsage(),
        model: "x",
        effort: "high",
        contextUsed: 42,
        windows: labels.map((label) => ({
          label,
          percent: 15,
          resetsAt: null,
        })),
        costUsd: 1,
        startedAt: new Date(0).toISOString(),
        branch: "main",
        folder: "/work",
        permissionMode: "ask",
      },
    });
    const expected = [
      ...items.filter((item) => item.kind === "context"),
      ...items.filter((item) => item.kind !== "context"),
    ];
    assert.deepEqual(
      filterStatusItems(items, DEFAULT_STATUS_SELECTION),
      expected,
    );
    assert.deepEqual(
      filterStatusItems(items, ["window-other"]),
      items.filter((item) => item.windowLabel?.startsWith("Weekly ")),
    );
  }
});

test("unusable saved ids restore defaults but an empty selection stays empty", () => {
  for (const raw of [["old"], [1, 2]])
    assert.deepEqual(parseStatusSelection(raw), DEFAULT_STATUS_SELECTION);
  assert.deepEqual(parseStatusSelection([]), []);
});

test("context cannot move or be crossed in either direction", () => {
  const selection = ["context", "model", "effort"] as const;
  assert.deepEqual(moveStatusValue(selection, "context", 1), selection);
  assert.deepEqual(moveStatusValue(selection, "model", -1), selection);
  assert.deepEqual(moveStatusValue(["model", "context"], "model", 1), [
    "model",
    "context",
  ]);
  assert.deepEqual(moveStatusValue(selection, "effort", -1), [
    "context",
    "effort",
    "model",
  ]);
});

test("restored and reselected context stays first", () => {
  assert.deepEqual(parseStatusSelection(["cost", "context", "model"]), [
    "context",
    "cost",
    "model",
  ]);
  assert.deepEqual(toggleStatusValue(["cost"], "context"), ["context", "cost"]);
});
