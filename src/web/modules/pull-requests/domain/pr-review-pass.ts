import type {
  FindingSeverity,
  ReviewFinding,
  ReviewPost,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import { nextCursorKey } from "./pr-keys.js";
import { postedIds } from "./pr-review.js";
import {
  bulkSkipIds,
  groupSelection,
  type SeverityGroup,
} from "./pr-review-findings.js";

export type PassDecision = "keep" | "edit" | "dismiss" | "none";

export interface PassState {
  kept: ReadonlySet<string>;
  dismissed: ReadonlySet<string>;
  edited: ReadonlySet<string>;
  posted: ReadonlySet<string>;
}

export interface StripSegment {
  id: string;
  severity: FindingSeverity;
  decision: PassDecision;
  posted: boolean;
  current: boolean;
}

export interface PassTally {
  kept: number;
  edited: number;
  dismissed: number;
  undecided: number;
  toPost: string[];
}

/**
 * The decisions of a run as sets.
 *
 * @remarks A run stored before the pass has no kept list, so each of its findings that is not dismissed starts undecided.
 */
export function passState(
  run: ReviewRun,
  posts: readonly ReviewPost[],
): PassState {
  return {
    kept: new Set(run.kept ?? []),
    dismissed: new Set(run.dismissed),
    edited: new Set(Object.keys(run.edits)),
    posted: postedIds(run, posts),
  };
}

/** The decision of one finding: dismiss wins over keep, and a kept finding with own text is an edit. */
export function findingDecision(id: string, state: PassState): PassDecision {
  if (state.dismissed.has(id)) return "dismiss";
  if (state.kept.has(id)) return state.edited.has(id) ? "edit" : "keep";
  return "none";
}

/** True when a finding still waits for a decision: undecided, not posted and not fixed by the session. */
export function needsDecision(
  finding: ReviewFinding,
  state: PassState,
): boolean {
  return (
    findingDecision(finding.id, state) === "none" &&
    !state.posted.has(finding.id) &&
    finding.state !== "fixed"
  );
}

/** One strip segment per finding, in the order given. */
export function stripSegments(
  findings: readonly ReviewFinding[],
  state: PassState,
  currentId: string | null,
): StripSegment[] {
  return findings.map((f) => ({
    id: f.id,
    severity: f.severity,
    decision: findingDecision(f.id, state),
    posted: state.posted.has(f.id),
    current: f.id === currentId,
  }));
}

/** The counts of the strip and the finding ids the post sends, in the order given. */
export function passTally(
  findings: readonly ReviewFinding[],
  state: PassState,
): PassTally {
  const decisions = findings.map((f) => findingDecision(f.id, state));
  const count = (d: PassDecision) => decisions.filter((x) => x === d).length;
  return {
    kept: count("keep") + count("edit"),
    edited: count("edit"),
    dismissed: count("dismiss"),
    undecided: findings.filter((f) => needsDecision(f, state)).length,
    toPost: findings
      .filter((f, i) => {
        const d = decisions[i];
        return (d === "keep" || d === "edit") && !state.posted.has(f.id);
      })
      .map((f) => f.id),
  };
}

/**
 * The finding the stage shows after a decision: the next one that waits, or null when none waits.
 *
 * @remarks When no finding waits after the current one, the stage goes back to the last one that waits before it.
 */
export function nextAfterDecision(
  findings: readonly ReviewFinding[],
  state: PassState,
  currentId: string,
): string | null {
  const waiting = new Set(
    findings.filter((f) => needsDecision(f, state)).map((f) => f.id),
  );
  const ids = findings.map((f) => f.id);
  const reachable = new Set([...waiting].filter((id) => id !== currentId));
  return nextCursorKey(ids, reachable, currentId, 1);
}

/**
 * The bulk decision of one severity group and the findings it acts on: "Keep all N", or "Dismiss all N" for nits.
 *
 * @remarks It leaves out dismissed, posted, fixed and already kept findings, so it never overrides a decision the person made.
 */
export function bulkDecision(
  group: SeverityGroup,
  state: PassState,
): { decision: "keep" | "dismiss"; ids: string[] } {
  const skipped = bulkSkipIds(group.findings, state.dismissed, state.posted);
  const { eligible } = groupSelection(
    group.findings.map((f) => f.id),
    state.kept,
    skipped,
  );
  return {
    decision: group.severity === "nit" ? "dismiss" : "keep",
    ids: eligible.filter((id) => !state.kept.has(id)),
  };
}
