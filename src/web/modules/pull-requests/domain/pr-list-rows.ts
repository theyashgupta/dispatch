import {
  FINDING_SEVERITIES,
  type FindingSeverity,
  type PrReviewSession,
} from "../../../../shared/pr-review.js";
import {
  parsePrKey,
  prKey,
  prUrl,
  type PrRow,
} from "../../../../shared/pr-rows.js";
import { samePrTarget, type PrTarget } from "./pr-query.js";
import { lastRun, prReviewStatus } from "./pr-review.js";

/**
 * The first two letters of an author, uppercased, for an avatar fallback; "?" when there is no author.
 *
 * @remarks It splits by code point, so an emoji is never cut into a lone surrogate.
 */
export function initialsOf(author: string): string {
  return author === ""
    ? "?"
    : Array.from(author).slice(0, 2).join("").toUpperCase();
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
  step: NextStep;
  stateText?: string;
  row: PrRow;
  action: RowAction;
}

export interface NextStepSection {
  step: NextStep | "recent" | "url";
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
 * @remarks A run stopped at its spend cap, or waiting for an answer, reads as reviewing, since the review continues from there. A run the person stopped with no finding, also one at its cap, reads as not reviewed, because a stopped session does not continue on a raise. Findings that are all dismissed or fixed read as done.
 */
export function nextStepOf(session: PrReviewSession | undefined): {
  step: NextStep;
  action: RowAction;
} {
  const run = lastRun(session);
  if (run?.status === "capped" && session?.state !== "stopped") {
    return {
      step: "reviewing",
      action: { kind: "raise-cap", label: "Raise cap" },
    };
  }
  if (run?.status === "waiting") {
    return { step: "reviewing", action: { kind: "open", label: "Continue" } };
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
      if (
        (run?.status === "stopped" || run?.status === "capped") &&
        run.findings.length === 0
      ) {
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

const NO_SESSIONS: readonly PrReviewSession[] = [];

/**
 * The review sessions the list groups its rows by, or null while the first read is still pending.
 *
 * @remarks Grouping before the read lands paints every row as not reviewed and then moves it. A
 * failed read groups every row as not reviewed, so the list still shows.
 */
export function listSessions(
  status: "pending" | "error" | "success",
  data: readonly PrReviewSession[] | undefined,
): readonly PrReviewSession[] | null {
  if (data !== undefined) return data;
  return status === "pending" ? null : NO_SESSIONS;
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
      .map(({ row, action }) => ({ row, action, step })),
  })).filter((section) => section.rows.length > 0);
}

/** Search the full list before filters can hide an existing row. */
export function findListedPrRow(
  rows: readonly PrRow[],
  target: PrTarget,
): PrRow | null {
  return rows.find((row) => samePrTarget(row, target)) ?? null;
}

/**
 * Keep rows whose title, repository or author contains the query, or whose number it names.
 *
 * @remarks Text matches ignore case. A leading "#" is optional for an exact number match,
 * so "#14" and "14" both find pull request 14. An empty query keeps every row.
 */
export function searchPrRows(rows: readonly PrRow[], query: string): PrRow[] {
  const q = query.trim().toLowerCase();
  if (q === "") return [...rows];
  const number = /^#?(\d+)$/.exec(q)?.[1];
  return rows.filter(
    (row) =>
      row.title.toLowerCase().includes(q) ||
      row.repo.toLowerCase().includes(q) ||
      row.author.toLowerCase().includes(q) ||
      (number !== undefined && String(row.number) === number),
  );
}

/** Count the open findings of the last run by severity, leaving out fixed and dismissed ones. */
export function openSeverityCounts(
  session: PrReviewSession | undefined,
): { severity: FindingSeverity; count: number }[] {
  const run = lastRun(session);
  const dismissed = new Set(run?.dismissed);
  const open = (run?.findings ?? []).filter(
    (f) => f.state !== "fixed" && !dismissed.has(f.id),
  );
  return FINDING_SEVERITIES.map((severity) => ({
    severity,
    count: open.filter((f) => f.severity === severity).length,
  })).filter((c) => c.count > 0);
}

/**
 * The review state a row shows, worded to match the section the row sits in.
 *
 * @remarks It follows `nextStepOf`, so a capped run reads as stopped at the cap under Reviewing and a stopped run with no finding reads as stopped under Not reviewed.
 */
export function rowStateText(session: PrReviewSession | undefined): string {
  const { step } = nextStepOf(session);
  const run = lastRun(session);
  const status = prReviewStatus(session);
  switch (step) {
    case "decide":
      return status.kind === "findings"
        ? `${status.count} ${status.count === 1 ? "finding" : "findings"}`
        : "Findings";
    case "reviewing":
      if (run?.status === "capped") return "Stopped at the cap";
      if (run?.status !== "waiting") return "Reviewing";
      return run.error ? "Claude stopped" : "Waiting for you";
    case "new-commits":
      return "New commits";
    case "failed":
      return "Failed";
    case "not-reviewed":
      return run ? "Stopped" : "Not reviewed";
    case "done":
      return status.kind === "posted"
        ? `Posted ${status.count}`
        : "No findings";
  }
}

/**
 * Find the selected row, or keep the last one shown while its key stays selected.
 *
 * @remarks A merged or closed pull request leaves the list, but the user may still be reading
 * it, so its detail stays open until the user picks another row. A link to a pull request with no
 * row gets a row built from its key, so the detail reads its state from GitHub.
 */
export function pinnedRow(
  rows: readonly PrRow[],
  selectedKey: string | null,
  last: PrRow | null,
  recent: readonly PrRow[] = [],
): PrRow | null {
  if (selectedKey === null) return null;
  const found =
    rows.find((row) => row.key === selectedKey) ??
    recent.find((row) => row.key === selectedKey) ??
    (last?.key === selectedKey ? last : null);
  const pr = found ? null : parsePrKey(selectedKey);
  if (pr === null) return found;
  return targetRow(pr, selectedKey);
}

/** A saved target can be opened even when its detail has left the cache. */
export function targetRow(
  pr: PrTarget,
  key = prKey(pr.owner, pr.name, pr.number),
): PrRow {
  const repo = `${pr.owner}/${pr.name}`;
  return {
    key,
    owner: pr.owner,
    name: pr.name,
    repo,
    number: pr.number,
    title: `${repo}#${String(pr.number)}`,
    author: "",
    authorAvatar: "",
    state: "Open",
    checks: "",
    mergeable: "unknown",
    createdAt: "",
    reviewRequestedFromMe: false,
    time: "",
    unread: false,
    url: prUrl(pr.owner, pr.name, pr.number),
  };
}
