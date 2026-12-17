import { parsePrTarget, samePrTarget, type PrTarget } from "./pr-query.js";

const MAX_RECENT = 10;

/** A saved entry can have different casing from the entry being removed. */
export function removeRecentPr(
  recent: readonly PrTarget[],
  target: PrTarget,
): PrTarget[] {
  return recent.filter((entry) => !samePrTarget(entry, target));
}

/** Keep only the identity so a listed row cannot persist stale review data. */
export function addRecentPr(
  recent: readonly PrTarget[],
  target: PrTarget,
): PrTarget[] {
  const { owner, name, number } = target;
  return [{ owner, name, number }, ...removeRecentPr(recent, target)].slice(
    0,
    MAX_RECENT,
  );
}

/** Storage is newest first, so the first occurrence has the latest spelling. */
export function parseRecentPrs(raw: unknown): PrTarget[] {
  if (!Array.isArray(raw)) return [];
  const recent: PrTarget[] = [];
  for (const entry of raw) {
    const target = parsePrTarget(entry);
    if (!target || recent.some((item) => samePrTarget(item, target))) continue;
    recent.push(target);
    if (recent.length === MAX_RECENT) break;
  }
  return recent;
}
