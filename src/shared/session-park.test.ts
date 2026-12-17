import assert from "node:assert/strict";
import test from "node:test";
import { isParked, PARK_REFUSALS } from "./session-park.js";

void test("only released sessions are parked and refusals have text", () => {
  assert.equal(isParked({ state: "released" }), true);
  assert.equal(isParked({ state: "idle" }), false);
  assert.equal(isParked({}), false);
  for (const text of Object.values(PARK_REFUSALS)) assert.ok(text.trim());
});
