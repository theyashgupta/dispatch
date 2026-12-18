import type { SessionStatusBar } from "./session-usage.js";

type Item = SessionStatusBar["items"][number];

export const STATUS_VALUES = [
  { id: "context", label: "Context window", default: true },
  { id: "model", label: "Model", default: true },
  { id: "effort", label: "Effort", default: true },
  { id: "window-5h", label: "5 hour usage", default: false },
  { id: "window-week", label: "Weekly usage", default: true },
  { id: "budget", label: "Budget", default: false },
  { id: "cost", label: "Cost of this session", default: true },
  { id: "time", label: "Session time", default: false },
  { id: "branch", label: "Branch", default: false },
  { id: "folder", label: "Folder", default: false },
  { id: "permission", label: "Permission mode", default: false },
] as const;

export type StatusId = (typeof STATUS_VALUES)[number]["id"];

export const DEFAULT_STATUS_SELECTION: StatusId[] = STATUS_VALUES.filter(
  (value) => value.default,
).map((value) => value.id);

/** An empty selection is deliberate, while unreadable preferences need defaults. */
export function parseStatusSelection(raw: unknown): StatusId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_STATUS_SELECTION];
  return [
    ...new Set(
      raw.filter((id): id is StatusId =>
        STATUS_VALUES.some((value) => value.id === id),
      ),
    ),
  ];
}

/** Keep hidden values and boundary moves from disturbing the saved order. */
export function moveStatusValue(
  selection: readonly StatusId[],
  id: StatusId,
  direction: -1 | 1,
): StatusId[] {
  const next = [...selection];
  const from = next.indexOf(id);
  const to = from + direction;
  if (from >= 0 && to >= 0 && to < next.length)
    [next[from], next[to]] = [next[to], id];
  return next;
}

/** Append newly enabled values to preserve the order of existing choices. */
export function toggleStatusValue(
  selection: readonly StatusId[],
  id: StatusId,
): StatusId[] {
  return selection.includes(id)
    ? selection.filter((value) => value !== id)
    : [...selection, id];
}

/** Only stable window labels can identify a saved preference across accounts. */
export function statusItemId(item: Item): StatusId | null {
  if (item.kind !== "window") return item.kind;
  if (item.windowLabel === "5h") return "window-5h";
  if (item.windowLabel === "Week") return "window-week";
  return null;
}

/** Use the saved order even when the session supplies values in a different order. */
export function filterStatusItems(
  items: readonly Item[],
  selection: readonly StatusId[],
): Item[] {
  return selection.flatMap((id) =>
    items.filter((item) => statusItemId(item) === id),
  );
}
