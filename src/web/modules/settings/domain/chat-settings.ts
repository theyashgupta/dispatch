import { parseWholeDays } from "../../../../shared/whole-days.js";

/** Parse a chat setting input: a whole number in the range, or null when invalid. */
export function parseChatSetting(
  text: string,
  range: { min: number; max: number },
): number | null {
  const value = parseWholeDays(text, range.max);
  return value !== null && value >= range.min ? value : null;
}
