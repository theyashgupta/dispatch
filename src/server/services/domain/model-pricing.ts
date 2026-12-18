const MTOK = 1_000_000;

const FAMILY_PRICES: readonly [string[], { input: number; output: number }][] =
  [
    [["haiku"], { input: 0.5, output: 2.5 }],
    [["sonnet"], { input: 2, output: 10 }],
    [["opus"], { input: 5, output: 25 }],
    [["fable", "mythos"], { input: 10, output: 50 }],
  ];

const DEAREST = { input: 10, output: 50 };

const USAGE_RATES = [
  ["input_tokens", "input", 1],
  ["output_tokens", "output", 1],
  ["cache_creation_input_tokens", "input", 2],
  ["cache_read_input_tokens", "input", 0.1],
] as const;

/**
 * The price of a model in USD per million tokens.
 *
 * @remarks If the model has no exact price, use the highest known price in its family.
 * If the family is unknown, use the highest price in the table.
 */
function pricePerMTok(model: string): { input: number; output: number } {
  const id = model.toLowerCase();
  if (id === "claude-fable-5-2") return { input: 8, output: 40 };
  return (
    FAMILY_PRICES.find(([names]) => names.some((n) => id.includes(n)))?.[1] ??
    DEAREST
  );
}

/** The USD price of one output token of a model. */
export function outputUsdPerToken(model: string): number {
  return pricePerMTok(model).output / MTOK;
}

/**
 * The USD cost of one model response from its usage, or null when a usage field is not a finite
 * number of at least zero or the cost overflows.
 *
 * @remarks A cache write is priced at the 1-hour rate of 2x input, so the cost stays an upper bound
 * whichever cache lifetime the CLI used. An absent field counts as zero tokens.
 */
export function usageCostUsd(
  model: string,
  usage: Readonly<Record<string, unknown>>,
): number | null {
  const price = pricePerMTok(model);
  let cost = 0;
  for (const [field, kind, rate] of USAGE_RATES) {
    const tokens = field in usage ? usage[field] : 0;
    if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 0) {
      return null;
    }
    cost += tokens * price[kind] * rate;
  }
  return Number.isFinite(cost) ? cost / MTOK : null;
}
