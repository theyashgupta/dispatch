import type {
  FindingDecision,
  FindingSeverity,
  ReviewFinding,
  ReviewPost,
  ReviewRun,
} from "../../../../shared/pr-review.js";
import type { ShortcutEntry } from "../../../../shared/shortcuts.js";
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

/**
 * The counts of the strip and the finding ids the post sends, in the order given.
 *
 * @remarks A finding the session marked fixed is left out of the post even when kept, since the new commits fixed it.
 */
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
        return (
          (d === "keep" || d === "edit") &&
          !state.posted.has(f.id) &&
          f.state !== "fixed"
        );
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

function comments(count: number): string {
  return `${count} ${count === 1 ? "comment" : "comments"}`;
}

/**
 * The label of the post button, or null when the button does not show.
 *
 * @remarks The button and the `p` key both read it, so the key works exactly when the button shows. After a post of the run, only new kept findings bring the button back, so a lone Approve does not show.
 */
export function postButtonLabel(input: {
  toPost: number;
  approvable: boolean;
  posted: boolean;
  editing: boolean;
  locked: boolean;
}): string | null {
  if (input.editing || input.locked) return null;
  if (input.toPost > 0) return `Post ${comments(input.toPost)}`;
  return input.approvable && !input.posted ? "Approve" : null;
}

/** The title, confirm label and count line of the post dialog. */
export function postDialogCopy(input: {
  where: string;
  inline: number;
  body: number;
  approve: boolean;
}): { title: string; confirm: string; counts: string } {
  const count = input.inline + input.body;
  const counts = [
    input.inline > 0 &&
      `${input.inline} on ${input.inline === 1 ? "a line" : "lines"}`,
    input.body > 0 && `${input.body} in the review body`,
  ]
    .filter(Boolean)
    .join(", ");
  if (!input.approve)
    return {
      title: `Post ${comments(count)} to ${input.where}?`,
      confirm: `Post ${comments(count)}`,
      counts,
    };
  if (count === 0)
    return { title: `Approve ${input.where}?`, confirm: "Approve", counts };
  return {
    title: `Approve ${input.where} and post ${comments(count)}?`,
    confirm: `Approve and post ${count}`,
    counts,
  };
}

export const WIDE_STRIP_MAX = 12;

export const PASS_SHORTCUTS = [
  { key: "k", label: "Keep" },
  { key: "e", label: "Edit" },
  { key: "d", label: "Dismiss" },
  { key: "a", label: "Ask" },
  { key: "ArrowLeft", label: "Previous finding" },
  { key: "ArrowRight", label: "Next finding" },
  { key: "1", label: "One finding" },
  { key: "2", label: "All findings" },
  { key: "p", label: "Post" },
] as const satisfies readonly ShortcutEntry[];

/** The finding the stage shows: the chosen one while it exists, else the first that waits, else the first. */
export function currentFindingId(
  findings: readonly ReviewFinding[],
  state: PassState,
  chosen: string | null,
): string | null {
  if (chosen !== null && findings.some((f) => f.id === chosen)) return chosen;
  return (
    findings.find((f) => needsDecision(f, state))?.id ?? findings[0]?.id ?? null
  );
}

/**
 * The pass state with a decision applied to some findings, before the server answers.
 *
 * @remarks It mirrors the decisions route: keep and dismiss replace each other, and none clears both.
 */
export function withDecision(
  state: PassState,
  ids: readonly string[],
  decision: FindingDecision,
): PassState {
  const kept = new Set(state.kept);
  const dismissed = new Set(state.dismissed);
  for (const id of ids) {
    kept.delete(id);
    dismissed.delete(id);
    if (decision === "keep") kept.add(id);
    if (decision === "dismiss") dismissed.add(id);
  }
  return { ...state, kept, dismissed };
}

/** The decision a Keep or Dismiss press sends: the same press again clears the decision. */
export function toggledDecision(
  current: PassDecision,
  pressed: "keep" | "dismiss",
): FindingDecision {
  const on =
    pressed === "keep"
      ? current === "keep" || current === "edit"
      : current === pressed;
  return on ? "none" : pressed;
}

/** True when the strip draws one numbered segment per finding, false for thin segments. */
export function isWideStrip(count: number): boolean {
  return count <= WIDE_STRIP_MAX;
}

/**
 * The chat draft that Ask puts in the composer for one finding.
 *
 * @remarks
 * It names the finding id so the answer in the chat links back to the finding.
 */
export function askDraft(
  finding: Pick<ReviewFinding, "id" | "file" | "line">,
): string {
  return `About finding ${finding.id} at ${finding.file}:${String(finding.line)}: `;
}

/**
 * Drop the pending decisions that the settled call with this token still owns.
 *
 * @remarks A newer decide on an id takes over that id, so the older call settling later does not
 * clear the newer pending decision and make the buttons flicker.
 */
export function settlePending<T>(
  pending: Readonly<Record<string, T>>,
  owners: Readonly<Record<string, number>>,
  token: number,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(pending).filter(([id]) => owners[id] !== token),
  );
}
