import { ARCHIVE_RETENTION_MAX_DAYS } from "./types.js";
import { parseWholeDays } from "./whole-days.js";

export function parseArchiveRetention(text: string): number | null {
  return parseWholeDays(text, ARCHIVE_RETENTION_MAX_DAYS);
}
