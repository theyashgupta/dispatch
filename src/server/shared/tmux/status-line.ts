import { isSessionEffort } from "../../../shared/session-model.js";
import type { SessionMeters } from "../../../shared/types.js";

const ROW_ONE =
  /^\s*([^│·\s](?:[^│·]*[^│·\s])?)(?:\s+·([^│]*)|\s*)│\s+[█░]{10}\s+(?:(\d{1,3})%\s+[^\s/]+\/\S+|warming up)(?:\s+.*)?$/;

function segmentNumber(segments: string[], pattern: RegExp): number | null {
  for (const segment of segments) {
    const match = pattern.exec(segment);
    if (match) {
      const value = Number(match[1]);
      return Number.isFinite(value) ? value : null;
    }
  }
  return null;
}

function statusRow(pane: string) {
  const lines = pane.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = ROW_ONE.exec(lines[i]);
    if (match) return { match, next: lines[i + 1] ?? "" };
  }
  return null;
}

/** Keep the effort separate from display labels and optional speed indicators. */
export function statusModel(pane: string) {
  const row = statusRow(pane);
  if (!row) return null;
  const effort = row.match[2]?.split("·")[0].trim();
  return {
    model: row.match[1].trim(),
    effort: effort && isSessionEffort(effort) ? effort : undefined,
  };
}

/**
 * Parse the two-row Claude status line from a captured pane into session meters.
 *
 * @remarks Scans from the bottom so a status-like row quoted in the transcript above the live
 * footer never wins. Row 1 can carry a Claude Code banner after the token count, such as the weekly
 * limit or update notice. Returns null when no row 1 matches the full shape.
 */
export function parseStatusLine(pane: string): SessionMeters | null {
  const row = statusRow(pane);
  if (!row) return null;
  const { match, next } = row;
  const segments = next.split("│").map((s) => s.trim());
  return {
    contextPercent:
      match[3] === undefined ? null : Math.min(100, Number(match[3])),
    model: match[1].trim(),
    cost: segmentNumber(segments, /^\$(\d{1,9}(?:\.\d{1,6})?)$/),
    usage: {
      fiveHourPercent: segmentNumber(segments, /^5h (\d{1,3})%$/),
      sevenDayPercent: segmentNumber(segments, /^7d (\d{1,3})%$/),
    },
  };
}
