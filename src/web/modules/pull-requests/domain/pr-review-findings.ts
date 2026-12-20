import {
  FINDING_SEVERITIES,
  type FindingSeverity,
  type ReviewFinding,
} from "../../../../shared/pr-review.js";
import { nextCursorKey } from "./pr-keys.js";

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

/** The finding id a step to the next or previous finding lands on, over the ids in order. */
export function nextFindingId(
  ids: readonly string[],
  current: string | null,
  step: 1 | -1,
): string | null {
  return nextCursorKey(ids, new Set(ids), current, step);
}
