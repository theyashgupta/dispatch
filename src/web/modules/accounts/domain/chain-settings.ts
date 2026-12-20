import { CLAUDE_ACCOUNTS_BOUNDS } from "../../../../shared/types.js";

export function parseThreshold(
  draft: string,
  hysteresis: number,
): number | null {
  if (!/^\d{1,3}$/.test(draft.trim())) return null;
  const value = Number(draft);
  const { min, max } = CLAUDE_ACCOUNTS_BOUNDS.thresholdPercent;
  return value >= min && value <= max && value > hysteresis ? value : null;
}

export function parseHysteresis(
  draft: string,
  threshold: number,
): number | null {
  if (!/^\d{1,2}$/.test(draft.trim())) return null;
  const value = Number(draft);
  const { min, max } = CLAUDE_ACCOUNTS_BOUNDS.hysteresisPercent;
  return value >= min && value <= max && value < threshold ? value : null;
}

/**
 * Read the number a draft holds, or `fallback` when the draft is not a whole number.
 *
 * @remarks Each field validates against the other field's draft, so a pair that only fits together can be saved in one go.
 */
export function draftNumber(draft: string, fallback: number): number {
  return /^\d{1,3}$/.test(draft.trim()) ? Number(draft) : fallback;
}
