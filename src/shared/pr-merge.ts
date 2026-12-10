/** What the detail read knows about a squash merge of an open pull request. */
export interface PrMergeInfo {
  mergeableState: string | null;
  canMerge: boolean;
  squashAllowed: boolean;
}

const MERGEABLE = new Set(["clean", "unstable", "has_hooks"]);

const BLOCKED: Record<string, string> = {
  dirty: "The branch has conflicts with the base branch.",
  blocked:
    "GitHub blocks the merge: a required review or a required check is missing.",
  behind:
    "The branch is behind the base branch, and the base requires it to be up to date.",
  draft: "The pull request is a draft.",
};

export const MERGE_CHECKING =
  "GitHub is still checking whether the pull request can merge.";

/**
 * Say why GitHub would not squash merge the pull request now, or null when it can.
 *
 * @remarks `unstable` (a failed check that is not required) merges, with a warning on the confirm.
 * An admin token can merge through `blocked`, so the server refuses it here and never bypasses the
 * branch rules.
 */
export function mergeBlockReason(mergeableState: string | null): string | null {
  if (mergeableState !== null && MERGEABLE.has(mergeableState)) return null;
  if (mergeableState === null || mergeableState === "unknown") {
    return MERGE_CHECKING;
  }
  return (
    BLOCKED[mergeableState] ??
    `GitHub reports the merge state ${mergeableState}.`
  );
}
