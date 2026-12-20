import { parseWholeDays } from "../../../../shared/whole-days.js";

export const CLEANUP_DELAY_MAX_DAYS = 90;

export function parseCleanupDelay(text: string): number | null {
  return parseWholeDays(text, CLEANUP_DELAY_MAX_DAYS);
}
