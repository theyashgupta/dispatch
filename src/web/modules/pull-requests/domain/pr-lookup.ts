import { parsePrUrl, type PrRow } from "../../../../shared/pr-rows.js";
import type { PrReviewSession } from "../../../../shared/pr-review.js";
import type { PrDetail, ProviderResult } from "../../../../shared/types.js";
import { prFailureText } from "./pr-error-copy.js";
import {
  findListedPrRow,
  nextStepOf,
  searchPrRows,
  targetRow,
  type NextStepRow,
  type NextStepSection,
} from "./pr-list-rows.js";
import type { RecentPr } from "./pr-recent.js";
import type { PrQuery, PrTarget } from "./pr-query.js";

type LookupRow = PrRow & { githubState?: PrDetail["state"] };
type LookupResult = ProviderResult<{ detail: PrDetail }>;
type Failure = Extract<LookupResult, { ok: false }>;

/** GitHub conceals private pull requests behind the same 404 as missing ones. */
export function prLookupFailure(
  failure: Failure,
  login: string | null,
): string {
  if (failure.error === "not-found") {
    const account = login ? `@${login}` : "the connected GitHub account";
    return `Pull request not found, or ${account} does not have access.`;
  }
  return prFailureText(failure.error, failure.message, failure.ssoUrl);
}

/** Invalid links should explain the refusal even when GitHub is disconnected. */
export function lookupMessage(
  kind: PrQuery["kind"],
  connected: boolean,
): string | null {
  if (kind === "other-host") return "Only links from github.com are supported.";
  if (kind === "not-pr") return "This is not a pull request link.";
  if (kind !== "target") return null;
  return connected ? "Loading pull request…" : prFailureText("no-credential");
}

/** GitHub's spelling keeps links to the same PR in one case-sensitive review session. */
export function prFromDetail(target: PrTarget, detail: PrDetail): LookupRow {
  const { owner, name } = parsePrUrl(detail.url) ?? target;
  return {
    ...targetRow({ owner, name, number: target.number }),
    title: detail.title,
    author: detail.author,
    state: detail.draft && detail.state === "open" ? "Draft" : "Open",
    githubState: detail.state,
    lines: { additions: detail.additions, deletions: detail.deletions },
  };
}

/** Saved display data keeps Recent useful before a detail is in the cache. */
export function recentRow(entry: RecentPr, detail?: PrDetail): LookupRow {
  if (detail) return prFromDetail(entry, detail);
  return {
    ...targetRow(entry),
    title: entry.title,
    author: entry.author,
    githubState: entry.githubState,
  };
}

/** Closed and merged details must recheck GitHub even while visible in Recent. */
export function isPinnedPr(
  row: PrRow,
  rows: readonly PrRow[],
  recent: readonly LookupRow[],
): boolean {
  if (rows.includes(row)) return false;
  const saved = recent.find((entry) => entry.key === row.key);
  return saved?.githubState !== "open";
}

/** Apply this before filters so a hidden list entry cannot reappear in Recent. */
export function unlistedRecent<T extends PrTarget>(
  recent: readonly T[],
  allRows: readonly PrRow[],
): T[] {
  return recent.filter((target) => !findListedPrRow(allRows, target));
}

/** A closed result can still open, but cannot start another review. */
function lookupEntry(
  row: LookupRow,
  session: PrReviewSession | undefined,
): NextStepRow {
  if (row.githubState === "merged" || row.githubState === "closed") {
    return {
      row,
      step: "done",
      stateText: row.githubState === "merged" ? "Merged" : "Closed",
      action: { kind: "open", label: "Open" },
    };
  }
  return { row, ...nextStepOf(session) };
}

/** A direct lookup replaces the groups so even a listed match appears only once. */
export function lookupSections(
  kind: PrQuery["kind"],
  rows: readonly LookupRow[],
  groups: NextStepSection[],
  sessionOf: (row: PrRow) => PrReviewSession | undefined,
  filterText = "",
): NextStepSection[] {
  const visible = kind === "text" ? searchPrRows(rows, filterText) : rows;
  const entries = visible.map((row) => lookupEntry(row, sessionOf(row)));
  if (kind === "target") {
    return entries.length
      ? [{ step: "url", label: "From URL", rows: entries }]
      : [];
  }
  if (kind !== "empty" && kind !== "text") return [];
  return entries.length
    ? [{ step: "recent", label: "Recent", rows: entries }, ...groups]
    : groups;
}

/** Listed rows can open immediately even if the active filters hide them. */
export function lookupPlan(
  query: PrQuery,
  allRows: readonly PrRow[],
  connected: boolean,
  settled: boolean,
  notice: string | null = null,
) {
  const target = query.kind === "target" ? query.target : null;
  const listed = target && connected ? findListedPrRow(allRows, target) : null;
  const available = connected && !notice;
  return {
    listed,
    fetchTarget: available && settled && !listed ? target : null,
    loading: Boolean(target && available && !listed),
    searchMessage:
      target && notice ? notice : lookupMessage(query.kind, connected),
  };
}

/** Ignore cached data until the current search has its own settled target. */
export function lookupState(
  plan: ReturnType<typeof lookupPlan>,
  result: LookupResult | undefined,
  login: string | null,
) {
  if (plan.listed) {
    return { match: plan.listed, loading: false, searchMessage: null };
  }
  if (!plan.fetchTarget || !result) {
    return {
      match: null,
      loading: plan.loading,
      searchMessage: plan.searchMessage,
    };
  }
  return {
    match: result.ok ? prFromDetail(plan.fetchTarget, result.detail) : null,
    loading: false,
    searchMessage: result.ok ? null : prLookupFailure(result, login),
  };
}
