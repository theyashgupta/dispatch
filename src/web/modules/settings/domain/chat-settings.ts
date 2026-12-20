import { parseWholeDays } from "../../../../shared/whole-days.js";

export function parseChatSetting(
  text: string,
  range: { min: number; max: number },
): number | null {
  const value = parseWholeDays(text, range.max);
  return value !== null && value >= range.min ? value : null;
}
