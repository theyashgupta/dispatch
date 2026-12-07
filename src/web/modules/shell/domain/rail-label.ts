import { formatCount } from "../../../../shared/format-count.js";

/** Join a label and its non-empty spoken parts with commas. */
export function railLabel(label: string, parts: readonly string[]): string {
  return [label, ...parts.filter((p) => p.length > 0)].join(", ");
}

/** Spoken label of the collapsed Boards icon: selected board key and its live loops. */
export function boardsRailLabel(
  selected: { key: string; loops: number } | null,
): string {
  if (selected === null || selected.loops <= 0) return "Boards";
  return railLabel("Boards", [
    selected.key,
    `${formatCount(selected.loops)} live`,
  ]);
}

/** Label with its formatted count appended only when the count is positive. */
export function navRailLabel(label: string, count: number): string {
  return count > 0 ? railLabel(label, [formatCount(count)]) : label;
}

/** Dot tone of the collapsed Boards icon: live while the board runs loops. */
export function boardsRailDot(loops: number): "live" | null {
  return loops > 0 ? "live" : null;
}

/** Dot tone of a collapsed nav icon: none without a count, muted for a neutral row. */
export function navRailDot(
  count: number,
  neutral: boolean,
): "accent" | "muted" | null {
  if (count <= 0) return null;
  return neutral ? "muted" : "accent";
}
