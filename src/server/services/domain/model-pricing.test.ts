import assert from "node:assert/strict";
import test from "node:test";
import { outputUsdPerToken, usageCostUsd } from "./model-pricing.js";

const MTOK = 1_000_000;
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

test("the output price per token is the highest known price of the family", () => {
  near(outputUsdPerToken("claude-haiku-5-5"), 2.5 / MTOK);
  near(outputUsdPerToken("claude-sonnet-5-5[1m]"), 10 / MTOK);
  near(outputUsdPerToken("claude-opus-5-5"), 25 / MTOK);
  near(outputUsdPerToken("claude-fable-5-2"), 50 / MTOK);
  near(outputUsdPerToken("Claude-Mythos-1"), 50 / MTOK);
});

test("an unknown model is priced at the fable rate", () => {
  near(outputUsdPerToken("<synthetic>"), 50 / MTOK);
  near(
    usageCostUsd("some-new-model", { input_tokens: MTOK, output_tokens: 0 }),
    10,
  );
});

test("the usage cost adds input, output, cache write at 1.25x input and cache read at 0.1x input", () => {
  near(
    usageCostUsd("claude-sonnet-5-5", {
      input_tokens: MTOK,
      output_tokens: MTOK,
      cache_creation_input_tokens: MTOK,
      cache_read_input_tokens: MTOK,
    }),
    2 + 10 + 2.5 + 0.2,
  );
  near(
    usageCostUsd("claude-opus-5-5", {
      input_tokens: 0,
      output_tokens: 71_769,
    }),
    (71_769 * 25) / MTOK,
  );
});

test("a missing usage field counts as zero tokens", () => {
  near(usageCostUsd("claude-haiku-5-5", { output_tokens: 2 * MTOK }), 5);
  near(usageCostUsd("claude-haiku-5-5", {}), 0);
});
