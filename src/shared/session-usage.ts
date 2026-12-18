import { shortDuration } from "./chat-view.js";
import type { ClaudeUsageWindow, SessionUsage } from "./types.js";
import { dollars, spentOfBudget } from "./cost-text.js";

export type { SessionUsage } from "./types.js";
type Tokens = NonNullable<SessionUsage["tokens"]>;
type Mode = NonNullable<SessionUsage["permissionMode"]>;
type UsageWindow = SessionUsage["windows"][number];

/** Keep unknown values distinct from zero while the transcript loads. */
export function emptySessionUsage(): SessionUsage {
  return {
    model: null,
    effort: null,
    contextUsed: null,
    contextMax: null,
    costUsd: null,
    windows: [],
    tokens: null,
    permissionMode: null,
    branch: null,
    folder: null,
    startedAt: null,
  };
}

/** Output becomes input on the next turn. */
export function contextUsed(tokens: Tokens): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite;
}

type Context = {
  used: number | null;
  max: number | null;
  panePercent: number | null;
};
/** The terminal percentage fills in when the window size is unknown. */
export function contextPercent({
  used,
  max,
  panePercent,
}: Context): number | null {
  return used !== null && max !== null && max > 0
    ? (used * 100) / max
    : panePercent;
}
/** Use the unrounded percentage at warning thresholds. */
export function contextLevel(percent: number): "ok" | "warn" | "high" {
  return percent >= 85 ? "high" : percent >= 70 ? "warn" : "ok";
}
/** Only the fill is capped so the text can report overflow. */
export function barWidth(percent: number): number {
  return Math.max(0, Math.min(100, percent));
}
function count(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  return n >= 1000 ? Math.round(n / 1000) + "k" : String(n);
}
/** A missing window leaves the known token count visible. */
export function contextText(context: Context): string {
  const percent = contextPercent(context);
  const { used, max } = context;
  if (percent === null) {
    if (used === null) return "";
    return count(used) + (used === 1 ? " token" : " tokens");
  }
  const tokens =
    used === null
      ? ""
      : count(used) + (max !== null && max > 0 ? "/" + count(max) : "");
  return [Math.round(percent) + "%", tokens].filter(Boolean).join(" ");
}

/** Only session and weekly limits belong in the row. */
export function usageWindows(
  account:
    | { usage: { windows: readonly ClaudeUsageWindow[] } }
    | null
    | undefined,
): UsageWindow[] {
  return (account?.usage.windows ?? [])
    .filter((w) => w.kind === "session" || w.kind.startsWith("weekly_"))
    .map(({ kind, label, percent, resetsAt }) => ({
      label: kind === "session" ? "5h" : kind === "weekly_all" ? "Week" : label,
      percent,
      resetsAt,
    }));
}

/** Keep the displayed labels independent of provider settings. */
export function permissionText(mode: Mode): string {
  return {
    ask: "Ask",
    acceptEdits: "Accept edits",
    plan: "Plan",
    skip: "Skip permissions",
  }[mode];
}

interface StatusItem {
  kind:
    | "model"
    | "effort"
    | "context"
    | "window"
    | "budget"
    | "cost"
    | "time"
    | "branch"
    | "folder"
    | "permission";
  text: string;
  title?: string;
  accessibleText?: string;
  windowLabel?: string;
  width?: number;
  level?: ReturnType<typeof contextLevel>;
  resetsAt?: string | null;
}

/** The caller supplies the clock so elapsed time can advance between transcript changes. */
export function statusBarView({
  usage,
  live,
  hasModelControl = false,
  panePercent = null,
  budget,
  now,
}: {
  usage?: SessionUsage | null;
  live: boolean;
  now?: number;
  hasModelControl?: boolean;
  panePercent?: number | null;
  budget?: { spent: number; limit: number } | null;
}) {
  const items: StatusItem[] = [];
  if (!usage) return { reserved: live, items };
  const {
    model,
    effort,
    contextUsed: used,
    contextMax: max,
    costUsd,
    branch,
    folder,
    permissionMode,
    startedAt,
  } = usage;
  if (!hasModelControl) {
    if (model) items.push({ kind: "model", text: model });
    if (effort) items.push({ kind: "effort", text: effort });
  }
  const context = { used, max, panePercent };
  const percent = contextPercent(context);
  if (percent !== null)
    items.push({
      kind: "context",
      text: contextText(context),
      level: contextLevel(percent),
      width: barWidth(percent),
    });
  else if (used !== null)
    items.push({
      kind: "context",
      text: contextText(context),
      accessibleText: count(used),
    });
  for (const w of usage.windows)
    items.push({
      kind: "window",
      windowLabel: w.label,
      text: w.label + " " + Math.round(w.percent) + "%",
      resetsAt: w.resetsAt,
    });
  if (budget)
    items.push({
      kind: "budget",
      text: spentOfBudget(budget.spent, budget.limit),
    });
  if (costUsd !== null && costUsd !== budget?.spent)
    items.push({ kind: "cost", text: dollars(costUsd) });
  if (startedAt && now !== undefined && Number.isFinite(Date.parse(startedAt)))
    items.push({
      kind: "time",
      text: shortDuration(now - Date.parse(startedAt)),
    });
  if (branch) items.push({ kind: "branch", text: branch });
  if (folder) {
    const name = folder.split("/").filter(Boolean).at(-1) ?? folder;
    items.push({ kind: "folder", text: name, title: folder });
  }
  if (permissionMode)
    items.push({ kind: "permission", text: permissionText(permissionMode) });
  return { reserved: live || items.length > 0, items };
}

export interface SessionStatusBar {
  reserved: boolean;
  items: StatusItem[];
  tokens: SessionUsage["tokens"];
  startedAt?: number;
}

export interface SessionMetersInput {
  costUsd: number | null;
  panePercent: number | null;
  budget: { spent: number; limit: number } | null;
  effort?: string | null;
  model?: string | null;
  branch?: string;
  folder?: string;
  permissionMode?: SessionUsage["permissionMode"];
}
