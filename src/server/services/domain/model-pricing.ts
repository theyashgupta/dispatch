export interface TokenUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

const MTOK = 1_000_000;

const FAMILY_PRICES: readonly [string[], { input: number; output: number }][] =
  [
    [["haiku"], { input: 0.5, output: 2.5 }],
    [["sonnet"], { input: 2, output: 10 }],
    [["opus"], { input: 5, output: 25 }],
    [["fable", "mythos"], { input: 10, output: 50 }],
  ];

const DEAREST = { input: 10, output: 50 };

/**
 * The USD per million tokens of a model, by the family its id names.
 *
 * @remarks ponytail: an upper-bound estimate table, each family at its highest known tier, an
 * unknown id at the dearest rate. Prices change, so the upgrade path is a price feed.
 */
function pricePerMTok(model: string): { input: number; output: number } {
  const id = model.toLowerCase();
  return (
    FAMILY_PRICES.find(([names]) => names.some((n) => id.includes(n)))?.[1] ??
    DEAREST
  );
}

/** The USD price of one output token of a model. */
export function outputUsdPerToken(model: string): number {
  return pricePerMTok(model).output / MTOK;
}

/** The USD cost of one model response from its usage, with cache writes at 1.25x and cache reads at 0.1x the input price. */
export function usageCostUsd(model: string, usage: TokenUsage): number {
  const price = pricePerMTok(model);
  return (
    ((usage.input_tokens ?? 0) * price.input +
      (usage.output_tokens ?? 0) * price.output +
      (usage.cache_creation_input_tokens ?? 0) * price.input * 1.25 +
      (usage.cache_read_input_tokens ?? 0) * price.input * 0.1) /
    MTOK
  );
}
