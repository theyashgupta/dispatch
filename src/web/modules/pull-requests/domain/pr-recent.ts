import type { PrDetail } from "../../../../shared/types.js";
import { parsePrTarget, samePrTarget, type PrTarget } from "./pr-query.js";

const MAX_RECENT = 10;

export interface RecentPr extends PrTarget {
  title: string;
  author: string;
  githubState: PrDetail["state"];
}

/** A saved entry can have different casing from the entry being removed. */
export function removeRecentPr(
  recent: readonly RecentPr[],
  target: PrTarget,
): RecentPr[] {
  return recent.filter((entry) => !samePrTarget(entry, target));
}

/** Keep enough to display the row after reload without storing review data. */
export function addRecentPr(
  recent: readonly RecentPr[],
  row: Omit<RecentPr, "githubState"> & { githubState?: PrDetail["state"] },
): RecentPr[] {
  const { owner, name, number, title, author, githubState = "open" } = row;
  const entry = { owner, name, number, title, author, githubState };
  return [entry, ...removeRecentPr(recent, row)].slice(0, MAX_RECENT);
}

/** A detail refresh can repair an old entry without changing the opening order. */
export function refreshRecentPr(
  recent: RecentPr[],
  target: PrTarget,
  detail: Pick<PrDetail, "title" | "author" | "state">,
): RecentPr[] {
  const index = recent.findIndex((entry) => samePrTarget(entry, target));
  const entry = recent[index];
  if (
    !entry ||
    (entry.title === detail.title &&
      entry.author === detail.author &&
      entry.githubState === detail.state)
  ) {
    return recent;
  }
  const next = [...recent];
  next[index] = {
    ...entry,
    title: detail.title,
    author: detail.author,
    githubState: detail.state,
  };
  return next;
}

/** Older entries have only a target. Preserve each usable display field. */
function restoreEntry(value: unknown): RecentPr | null {
  const target = parsePrTarget(value);
  if (!target) return null;
  const { title, author, githubState } = value as Partial<RecentPr>;
  return {
    ...target,
    title:
      typeof title === "string" && title.trim()
        ? title
        : `${target.owner}/${target.name}#${target.number}`,
    author: typeof author === "string" ? author : "",
    githubState:
      githubState === "merged" || githubState === "closed"
        ? githubState
        : "open",
  };
}

/** Storage is newest first, so the first occurrence has the latest spelling. */
export function parseRecentPrs(raw: unknown): RecentPr[] {
  if (!Array.isArray(raw)) return [];
  const recent: RecentPr[] = [];
  for (const entry of raw) {
    const saved = restoreEntry(entry);
    if (!saved || recent.some((item) => samePrTarget(item, saved))) continue;
    recent.push(saved);
    if (recent.length === MAX_RECENT) break;
  }
  return recent;
}
