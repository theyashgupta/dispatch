import assert from "node:assert/strict";
import test from "node:test";
import { AUTO_BUSY_PANE, WARMING_ROW } from "./fake-tmux.js";

void test("the auto footer shows the control before the agent count", () => {
  assert.match(
    AUTO_BUSY_PANE,
    /auto mode on \(shift\+tab to cycle\) · esc to interrupt · ← 1 agent/,
  );
});

void test("the warming status keeps the advisor text without an interrupt control", () => {
  assert.match(
    WARMING_ROW,
    /│ {2}░{10} {2}warming up +Advisor Tool .* · \/advisor$/,
  );
  assert.doesNotMatch(WARMING_ROW, /esc to interrupt/);
});
