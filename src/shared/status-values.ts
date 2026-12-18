import type { SessionStatusBar } from "./session-usage.js";

type Item = SessionStatusBar["items"][number];

export const STATUS_VALUES = [
  { id: "context", label: "Context window", default: true },
  { id: "model", label: "Model", default: true },
  { id: "effort", label: "Effort", default: true },
  { id: "window-5h", label: "5 hour usage", default: true },
  { id: "window-week", label: "Weekly usage", default: true },
  { id: "window-other", label: "Other usage windows", default: true },
  { id: "budget", label: "Budget", default: true },
  { id: "cost", label: "Cost of this session", default: true },
  { id: "time", label: "Session time", default: true },
  { id: "branch", label: "Branch", default: true },
  { id: "folder", label: "Folder", default: true },
  { id: "permission", label: "Permission mode", default: true },
] as const;

export type StatusId = (typeof STATUS_VALUES)[number]["id"];

export const DEFAULT_STATUS_SELECTION: StatusId[] = STATUS_VALUES.filter(
  (value) => value.default,
).map((value) => value.id);

/** An empty selection is deliberate, while unreadable preferences need defaults. */
export function parseStatusSelection(raw: unknown): StatusId[] {
  if (!Array.isArray(raw)) return [...DEFAULT_STATUS_SELECTION];
  const ids = [
    ...new Set(
      raw.filter((id): id is StatusId =>
        STATUS_VALUES.some((value) => value.id === id),
      ),
    ),
  ];
  if (raw.length && !ids.length) return [...DEFAULT_STATUS_SELECTION];
  if (ids.includes("context"))
    return ["context", ...ids.filter((id) => id !== "context")];
  return ids;
}

/** Keep the arrow state and keyboard behavior consistent with the pinned context row. */
export function canMoveStatusValue(
  selection: readonly StatusId[],
  id: StatusId,
  direction: -1 | 1,
): boolean {
  const from = selection.indexOf(id);
  const neighbor = selection[from + direction];
  return (
    from >= 0 &&
    id !== "context" &&
    neighbor !== undefined &&
    neighbor !== "context"
  );
}

/** Keep hidden values and boundary moves from disturbing the saved order. */
export function moveStatusValue(
  selection: readonly StatusId[],
  id: StatusId,
  direction: -1 | 1,
): StatusId[] {
  const next = [...selection];
  if (!canMoveStatusValue(selection, id, direction)) return next;
  const from = next.indexOf(id);
  const to = from + direction;
  [next[from], next[to]] = [next[to], id];
  return next;
}

/** Append newly enabled values to preserve the order of existing choices. */
export function toggleStatusValue(
  selection: readonly StatusId[],
  id: StatusId,
): StatusId[] {
  if (selection.includes(id)) return selection.filter((value) => value !== id);
  return id === "context" ? [id, ...selection] : [...selection, id];
}

/** Group account-specific windows so one preference applies across accounts. */
export function statusItemId(item: Item): StatusId {
  if (item.kind !== "window") return item.kind;
  if (item.windowLabel === "5h") return "window-5h";
  if (item.windowLabel === "Week") return "window-week";
  return "window-other";
}

/** Preserve the account’s window order until the user customizes the bar. */
export function filterStatusItems(
  items: readonly Item[],
  selection: readonly StatusId[],
): Item[] {
  if (
    selection.length === DEFAULT_STATUS_SELECTION.length &&
    selection.every((id, index) => id === DEFAULT_STATUS_SELECTION[index])
  ) {
    return [
      ...items.filter((item) => item.kind === "context"),
      ...items.filter((item) => item.kind !== "context"),
    ];
  }
  return selection.flatMap((id) =>
    items.filter((item) => statusItemId(item) === id),
  );
}
