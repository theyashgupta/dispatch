import type { DiffHunk } from "./transcript-events.js";

export type DiffLineKind = "context" | "added" | "removed";

export interface DiffCell {
  no: number | null;
  text: string;
  kind: DiffLineKind;
}

export interface UnifiedRow {
  oldNo: number | null;
  newNo: number | null;
  text: string;
  kind: DiffLineKind;
}

export interface SplitRow {
  left: DiffCell | null;
  right: DiffCell | null;
}

/** The kind of a hunk line from its prefix, or null for a marker such as "\ No newline". */
function lineKind(line: string): DiffLineKind | null {
  switch (line.charAt(0)) {
    case "+":
      return "added";
    case "-":
      return "removed";
    case " ":
    case "":
      return "context";
    default:
      return null;
  }
}

/**
 * The rows of one hunk for the unified view, with old and new line numbers.
 *
 * @remarks
 * A hunk with both starts at 0 was built from the tool input, where the file line numbers are
 * unknown, so its rows carry no numbers.
 */
export function unifiedRows(hunk: DiffHunk): UnifiedRow[] {
  const numbered = hunk.oldStart > 0 || hunk.newStart > 0;
  let oldNo = hunk.oldStart;
  let newNo = hunk.newStart;
  const rows: UnifiedRow[] = [];
  for (const line of hunk.lines) {
    const kind = lineKind(line);
    if (kind === null) continue;
    const text = line.slice(1);
    const old = kind === "added" ? null : oldNo++;
    const next = kind === "removed" ? null : newNo++;
    rows.push({
      oldNo: numbered ? old : null,
      newNo: numbered ? next : null,
      text,
      kind,
    });
  }
  return rows;
}

/**
 * The rows of one hunk for the split view.
 *
 * @remarks
 * Context fills both sides, and each run of removed lines pairs line by line with the run of added
 * lines that follows it.
 */
export function splitRows(hunk: DiffHunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let removed: DiffCell[] = [];
  let added: DiffCell[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) {
      rows.push({ left: removed[i] ?? null, right: added[i] ?? null });
    }
    removed = [];
    added = [];
  };
  for (const row of unifiedRows(hunk)) {
    if (row.kind === "removed") {
      if (added.length > 0) flush();
      removed.push({ no: row.oldNo, text: row.text, kind: row.kind });
    } else if (row.kind === "added") {
      added.push({ no: row.newNo, text: row.text, kind: row.kind });
    } else {
      flush();
      rows.push({
        left: { no: row.oldNo, text: row.text, kind: row.kind },
        right: { no: row.newNo, text: row.text, kind: row.kind },
      });
    }
  }
  flush();
  return rows;
}

/** The added and removed line counts of hunks, for the stat beside a diff header. */
export function diffStat(hunks: readonly DiffHunk[]): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const row of unifiedRows(hunk)) {
      if (row.kind === "added") added++;
      else if (row.kind === "removed") removed++;
    }
  }
  return { added, removed };
}
