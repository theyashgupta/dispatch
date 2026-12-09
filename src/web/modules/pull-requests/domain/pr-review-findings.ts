import {
  FINDING_SEVERITIES,
  type FindingSeverity,
  type ReviewFinding,
} from "../../../../shared/pr-review.js";
import { nextCursorKey } from "./pr-keys.js";

export const COLLAPSE_ABOVE_COUNT = 8;
export const LONG_COMMENT_CHARS = 280;

export interface SeverityGroup {
  severity: FindingSeverity;
  findings: ReviewFinding[];
}

export type GroupSelection = "all" | "some" | "none";

/** Split findings into blocker, should fix and nit groups, leaving out empty groups. */
export function groupBySeverity(
  findings: readonly ReviewFinding[],
): SeverityGroup[] {
  return FINDING_SEVERITIES.map((severity) => ({
    severity,
    findings: findings.filter((f) => f.severity === severity),
  })).filter((group) => group.findings.length > 0);
}

/**
 * The finding ids a group checkbox leaves alone: dismissed, already posted and fixed.
 *
 * @remarks Posting a posted finding again duplicates its comment on GitHub, so bulk select skips it; a single checkbox still can.
 */
export function bulkSkipIds(
  findings: readonly ReviewFinding[],
  dismissed: ReadonlySet<string>,
  posted: ReadonlySet<string>,
): Set<string> {
  return new Set(
    findings
      .filter(
        (f) => dismissed.has(f.id) || posted.has(f.id) || f.state === "fixed",
      )
      .map((f) => f.id),
  );
}

/** The checked state of a group checkbox and the ids its bulk select acts on, leaving out the skipped ids. */
export function groupSelection(
  ids: readonly string[],
  selected: ReadonlySet<string>,
  skipped: ReadonlySet<string>,
): { state: GroupSelection; eligible: string[] } {
  const eligible = ids.filter((id) => !skipped.has(id));
  const count = eligible.filter((id) => selected.has(id)).length;
  const state =
    count === 0 ? "none" : count === eligible.length ? "all" : "some";
  return { state, eligible };
}

/**
 * True when a finding card opens collapsed.
 *
 * @remarks A long list collapses every card so it scans as rows; a long comment collapses only when it shares the list.
 */
export function startsCollapsed(
  finding: ReviewFinding,
  total: number,
): boolean {
  return (
    total > COLLAPSE_ABOVE_COUNT ||
    (total > 1 && finding.comment.length > LONG_COMMENT_CHARS)
  );
}

/** The finding id a j or k press moves focus to, over the ids in rendered order. */
export function nextFindingId(
  ids: readonly string[],
  current: string | null,
  step: 1 | -1,
): string | null {
  return nextCursorKey(ids, new Set(ids), current, step);
}

export type FindingKeyAction = "next" | "previous" | "select" | "open";

/**
 * Map a key press on the findings list to its action, or null when the list leaves the key alone.
 *
 * @remarks A key typed into a text field or held with a modifier belongs to that field or the browser. Enter opens only when the card itself has focus, so Enter on a button inside it keeps its click.
 */
export function findingKeyAction(press: {
  key: string;
  modified: boolean;
  editable: boolean;
  onCard: boolean;
}): FindingKeyAction | null {
  if (press.modified || press.editable) return null;
  switch (press.key) {
    case "j":
    case "ArrowDown":
      return "next";
    case "k":
    case "ArrowUp":
      return "previous";
    case "x":
      return "select";
    case "o":
      return "open";
    case "Enter":
      return press.onCard ? "open" : null;
    default:
      return null;
  }
}
