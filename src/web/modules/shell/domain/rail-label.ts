import { formatCount } from "../../../../shared/format-count.js";

export function railLabel(label: string, parts: readonly string[]): string {
  return [label, ...parts.filter((p) => p.length > 0)].join(", ");
}

export function boardsRailLabel(
  selected: { key: string; liveCards: number } | null,
): string {
  if (selected === null || selected.liveCards <= 0) return "Boards";
  return railLabel("Boards", [
    selected.key,
    `${formatCount(selected.liveCards)} live`,
  ]);
}

export function navRailLabel(label: string, count: number): string {
  return count > 0 ? railLabel(label, [formatCount(count)]) : label;
}

export function boardsRailDot(liveCards: number): "live" | null {
  return liveCards > 0 ? "live" : null;
}

export function navRailDot(
  count: number,
  neutral: boolean,
): "accent" | "muted" | null {
  if (count <= 0) return null;
  return neutral ? "muted" : "accent";
}
