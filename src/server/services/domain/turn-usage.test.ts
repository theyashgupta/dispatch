import assert from "node:assert/strict";
import { test } from "node:test";
import {
  parseStreamLine,
  type StreamFrame,
} from "../../modules/providers/index.js";
import { addTurnUsage, newTurnUsage, turnUsageCost } from "./turn-usage.js";

/** The usage frame of one CLI line, or a failed assertion. */
function usageOf(line: object): Extract<StreamFrame, { kind: "usage" }> {
  const frame = parseStreamLine(JSON.stringify(line));
  if (frame?.kind !== "usage") assert.fail("not a usage frame");
  return frame;
}

const start = (id: string, model: string, usage: object) =>
  usageOf({
    type: "stream_event",
    event: { type: "message_start", message: { id, model, usage } },
  });
const delta = (usage: object) =>
  usageOf({ type: "stream_event", event: { type: "message_delta", usage } });
const assistant = (id: string, model: string, usage: object) =>
  usageOf({ type: "assistant", message: { id, model, usage } });

void test("a message is priced from its start usage and its end delta, once", () => {
  const turn = newTurnUsage();
  addTurnUsage(
    turn,
    start("m1", "claude-sonnet-5-5", { input_tokens: 1000, output_tokens: 1 }),
  );
  addTurnUsage(
    turn,
    assistant("m1", "claude-sonnet-5-5", {
      input_tokens: 1000,
      output_tokens: 1,
    }),
  );
  addTurnUsage(turn, delta({ output_tokens: 2000 }));
  assert.ok(Math.abs(turnUsageCost(turn) - (0.002 + 0.02)) < 1e-12);
});

void test("an assistant message seen after the delta does not lower the count", () => {
  const turn = newTurnUsage();
  addTurnUsage(turn, start("m1", "claude-sonnet-5-5", { input_tokens: 1000 }));
  addTurnUsage(turn, delta({ output_tokens: 2000 }));
  addTurnUsage(
    turn,
    assistant("m1", "claude-sonnet-5-5", {
      input_tokens: 1000,
      output_tokens: 1,
    }),
  );
  assert.ok(Math.abs(turnUsageCost(turn) - 0.022) < 1e-12);
});

void test("messages of a turn add up, and a subagent message counts by its own id", () => {
  const turn = newTurnUsage();
  addTurnUsage(turn, start("m1", "claude-opus-5-5", { input_tokens: 1000 }));
  addTurnUsage(turn, delta({ output_tokens: 1000 }));
  addTurnUsage(
    turn,
    assistant("sub1", "claude-haiku-5-5", { output_tokens: 1000 }),
  );
  addTurnUsage(turn, start("m2", "claude-opus-5-5", { input_tokens: 1000 }));
  addTurnUsage(turn, delta({ output_tokens: 1000 }));
  const opus = 0.005 + 0.025;
  assert.ok(Math.abs(turnUsageCost(turn) - (2 * opus + 0.0025)) < 1e-12);
});

void test("a message with no model is priced at the dearest rate", () => {
  const turn = newTurnUsage();
  addTurnUsage(turn, delta({ output_tokens: 1000 }));
  assert.ok(Math.abs(turnUsageCost(turn) - 0.05) < 1e-12);
});
