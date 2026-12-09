import type { PrReviewSession } from "../../../../shared/pr-review.js";
import type { PrRow } from "../../../../shared/pr-rows.js";
import { isMine, lastRun, prReviewStatus } from "./pr-review.js";

export interface PrGroup {
  key: string;
  label: string;
  rows: PrRow[];
}

/**
 * Split the rows into "From colleagues" and "Yours", keeping the row order inside each group.
 *
 * @remarks A row is yours when its author is the connected GitHub login. A group with no row is left out.
 */
export function groupPrRows(
  rows: readonly PrRow[],
  login: string | null,
): PrGroup[] {
  return [
    {
      key: "colleagues",
      label: "From colleagues",
      rows: rows.filter((row) => !isMine(row.author, login)),
    },
    {
      key: "yours",
      label: "Yours",
      rows: rows.filter((row) => isMine(row.author, login)),
    },
  ].filter((group) => group.rows.length > 0);
}

export function initialsOf(author: string): string {
  return author === "" ? "?" : author.slice(0, 2).toUpperCase();
}

export type NextStep =
  | "decide"
  | "reviewing"
  | "new-commits"
  | "failed"
  | "not-reviewed"
  | "done";

export type RowActionKind =
  | "decide"
  | "watch"
  | "raise-cap"
  | "run-again"
  | "start"
  | "open";

export interface RowAction {
  kind: RowActionKind;
  label: string;
}

export interface NextStepRow {
  row: PrRow;
  action: RowAction;
}

export interface NextStepSection {
  step: NextStep;
  label: string;
  rows: NextStepRow[];
}

const NEXT_STEPS: readonly { step: NextStep; label: string }[] = [
  { step: "decide", label: "Decide and post" },
  { step: "reviewing", label: "Reviewing" },
  { step: "new-commits", label: "New commits since the review" },
  { step: "failed", label: "Failed" },
  { step: "not-reviewed", label: "Not reviewed" },
  { step: "done", label: "Done" },
];

/**
 * The next step of a pull request and the one action its row shows.
 *
 * @remarks A run stopped at its spend cap reads as reviewing, since raising the cap continues it. A run the person stopped with no finding reads as not reviewed. Findings that are all dismissed or fixed read as done.
 */
export function nextStepOf(session: PrReviewSession | undefined): {
  step: NextStep;
  action: RowAction;
} {
  const run = lastRun(session);
  if (run?.status === "capped") {
    return {
      step: "reviewing",
      action: { kind: "raise-cap", label: "Raise cap" },
    };
  }
  const status = prReviewStatus(session);
  switch (status.kind) {
    case "not-reviewed":
      return {
        step: "not-reviewed",
        action: { kind: "start", label: "Start review" },
      };
    case "running":
      return { step: "reviewing", action: { kind: "watch", label: "Watch" } };
    case "failed":
      return {
        step: "failed",
        action: { kind: "run-again", label: "Run again" },
      };
    case "new-commits":
      return {
        step: "new-commits",
        action: { kind: "run-again", label: "Run again" },
      };
    case "posted":
      return { step: "done", action: { kind: "open", label: "Open" } };
    case "findings":
      if (run?.status === "stopped" && run.findings.length === 0) {
        return {
          step: "not-reviewed",
          action: { kind: "run-again", label: "Run again" },
        };
      }
      return status.count === 0
        ? { step: "done", action: { kind: "open", label: "Open" } }
        : {
            step: "decide",
            action: { kind: "decide", label: `Decide ${status.count}` },
          };
  }
}

/** Group the rows by their next step in a fixed section order, keeping the row order inside, and leave out empty sections. */
export function groupByNextStep(
  rows: readonly PrRow[],
  sessionOf: (row: PrRow) => PrReviewSession | undefined,
): NextStepSection[] {
  const placed = rows.map((row) => ({ row, ...nextStepOf(sessionOf(row)) }));
  return NEXT_STEPS.map(({ step, label }) => ({
    step,
    label,
    rows: placed
      .filter((p) => p.step === step)
      .map(({ row, action }) => ({ row, action })),
  })).filter((section) => section.rows.length > 0);
}
