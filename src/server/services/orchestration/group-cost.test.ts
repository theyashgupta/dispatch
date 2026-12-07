import test from "node:test";
import assert from "node:assert/strict";
import type { Card } from "../../../shared/types.js";
import { groupCost } from "./group-cost.js";

const card = (id: string, cost?: number) =>
  ({
    id,
    sessions: cost === undefined ? [] : [{ id: `${id}-s`, cost }],
  }) as unknown as Card;

void test("groupCost adds a meter that restarted from zero to the cost before the restart", () => {
  assert.equal(groupCost(card("g1", 3)), 3);
  assert.equal(groupCost(card("g1", 0.5)), 3.5);
  assert.equal(groupCost(card("plain")), 0);
});
