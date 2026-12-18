import assert from "node:assert/strict";
import test from "node:test";
import { outputUsdPerToken, usageCostUsd } from "./model-pricing.js";

const MTOK = 1_000_000;
const near = (actual: number | null, expected: number) =>
  assert.ok(
    actual !== null && Math.abs(actual - expected) < 1e-9,
    `${String(actual)} != ${String(expected)}`,
  );

test("the family rate applies when the model has no exact price", () => {
  near(outputUsdPerToken("claude-haiku-5-5"), 2.5 / MTOK);
  near(outputUsdPerToken("claude-sonnet-5-5[1m]"), 10 / MTOK);
  near(outputUsdPerToken("claude-opus-5-5"), 25 / MTOK);
  near(outputUsdPerToken("fable"), 50 / MTOK);
  near(outputUsdPerToken("claude-fable-5-20"), 50 / MTOK);
  near(outputUsdPerToken("Claude-Mythos-1"), 50 / MTOK);
});

test("Fable 5.2 uses its own input and output prices and Fable 5.1 keeps the family prices", () => {
  const usage = {
    input_tokens: MTOK,
    output_tokens: MTOK,
    cache_creation_input_tokens: MTOK,
    cache_read_input_tokens: MTOK,
  };
  near(usageCostUsd("claude-fable-5-2", usage), 8 + 40 + 16 + 0.8);
  near(outputUsdPerToken("claude-fable-5-2"), 40 / MTOK);
  near(usageCostUsd("claude-fable-5-1", usage), 10 + 50 + 20 + 1);
  near(outputUsdPerToken("claude-fable-5-1"), 50 / MTOK);
});

test("an unknown model is priced at the fable rate", () => {
  near(outputUsdPerToken("<synthetic>"), 50 / MTOK);
  near(
    usageCostUsd("some-new-model", { input_tokens: MTOK, output_tokens: 0 }),
    10,
  );
});

test("the usage cost adds input, output, cache write at the 1-hour 2x input and cache read at 0.1x input", () => {
  near(
    usageCostUsd("claude-sonnet-5-5", {
      input_tokens: MTOK,
      output_tokens: MTOK,
      cache_creation_input_tokens: MTOK,
      cache_read_input_tokens: MTOK,
    }),
    2 + 10 + 4 + 0.2,
  );
  near(
    usageCostUsd("claude-opus-5-5", {
      input_tokens: 0,
      output_tokens: 71_769,
    }),
    (71_769 * 25) / MTOK,
  );
});

test("a usage field that is not a finite number of at least zero makes the usage unpriced", () => {
  const huge = (
    JSON.parse('{"output_tokens":1e400}') as { output_tokens: number }
  ).output_tokens;
  for (const bad of [-1, Number.NaN, huge, 1e308, "100", null]) {
    assert.equal(
      usageCostUsd("claude-opus-5-5", { input_tokens: 1, output_tokens: bad }),
      null,
      String(bad),
    );
  }
});

test("a missing usage field counts as zero tokens", () => {
  near(usageCostUsd("claude-haiku-5-5", { output_tokens: 2 * MTOK }), 5);
  near(usageCostUsd("claude-haiku-5-5", {}), 0);
});
