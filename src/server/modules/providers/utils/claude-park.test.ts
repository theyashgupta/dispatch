import assert from "node:assert/strict";
import test from "node:test";
import { readParkActivity } from "./claude-park.js";

void test("recognize a running tool, background work and the exit menu", () => {
  assert.ok(readParkActivity("  ⎿ Running…").tool);
  assert.ok(readParkActivity("✻ Waiting for 2 background tasks").background);
  assert.ok(readParkActivity("Background work is running").exitMenu);
  assert.deepEqual(readParkActivity("? for shortcuts"), {
    tool: false,
    background: false,
    exitMenu: false,
  });
});
