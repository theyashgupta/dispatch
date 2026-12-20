import type {
  AccountSessionEntry,
  ClaudeUsageSnapshot,
} from "../../../shared/types.js";

export type LimitSurface =
  | { kind: "a" }
  | { kind: "b"; options: string[]; cursor: number };

export const CREDITS_OPTION =
  /credit|extra usage|upgrade|funds|pay|usage billing|switch to usage/i;

export const CONTINUE_PROMPT = "Continue.";

export const PROMPT_HINT =
  /^(?:Press up to edit queued messages|Try "[^"]+"|\? for shortcuts)$/i;

const INPUT_LINE = /^\s*❯(?!\s*\d+\.)(?!\s*Deny\b)/;
export const AUTO_CONTINUE =
  /continuing (?:automatically|shortly)\b.*esc to cancel/i;
const MENU_TITLE = /what do you want to do\?/i;
const MENU_ROW = /^\s*([❯›>])?\s*(\d+)\.\s+(.+?)\s*$/;
const STOP_OPTION = /^stop(?: and wait\b|$)/i;
const WAIT_OPTION = /^wait here\b/i;
const UNTITLED_LIMIT_OPTION =
  /stop and wait for limit to reset|wait here, then continue automatically/i;
const TITLED_LIMIT_OPTION =
  /^stop\b|limit to reset|continue automatically|usage credits|more usage|upgrade your plan|lower priority/i;

/** Find the last menu numbered from 1. See docs/adr/limit-menu.md. */
function lastMenu(lines: string[]): { options: string[]; cursor: number } {
  let menu = { options: [] as string[], cursor: -1 };
  let current: typeof menu | null = null;
  for (const raw of lines) {
    const row = MENU_ROW.exec(raw.replace(/^\s*│/, "").replace(/│\s*$/, ""));
    if (!row) continue;
    const n = Number(row[2]);
    if (n === 1) {
      current = { options: [], cursor: -1 };
      menu = current;
    } else if (current === null || n !== current.options.length + 1) {
      current = null;
      continue;
    }
    if (row[1] !== undefined && current.cursor < 0) {
      current.cursor = current.options.length;
    }
    current.options.push(row[3]);
  }
  return menu;
}

export function inputLineAt(lines: readonly string[]): number {
  let at = -1;
  lines.forEach((l, i) => {
    if (INPUT_LINE.test(l)) at = i;
  });
  return at;
}

/** Recognise a usage limit surface. See docs/adr/limit-menu.md. */
export function parseLimitSurface(pane: string): LimitSurface | null {
  const all = pane.split("\n");
  const lines = all.slice(inputLineAt(all) + 1);
  let titleAt = -1;
  lines.forEach((l, i) => {
    if (MENU_TITLE.test(l)) titleAt = i;
  });
  const menu = lastMenu(titleAt >= 0 ? lines.slice(titleAt + 1) : lines);
  const isMenu =
    titleAt >= 0
      ? menu.options.some((o) => TITLED_LIMIT_OPTION.test(o))
      : menu.options.some((o) => UNTITLED_LIMIT_OPTION.test(o));
  if (isMenu) return { kind: "b", ...menu };
  if (lines.some((l) => AUTO_CONTINUE.test(l))) return { kind: "a" };
  return null;
}

/** Pick the menu row the limit action selects. See docs/adr/limit-menu.md. */
export function limitChoice(options: readonly string[]): number | null {
  let index = options.findIndex((o) => STOP_OPTION.test(o));
  if (index < 0) index = options.findIndex((o) => WAIT_OPTION.test(o));
  if (index < 0 || CREDITS_OPTION.test(options[index])) return null;
  return index;
}

/** Plan the tmux keys that leave a limit surface without a paid option. See docs/adr/limit-menu.md. */
export function planLimitKeys(surface: LimitSurface): string[] | null {
  if (surface.kind === "a") return ["Escape"];
  const index = limitChoice(surface.options);
  const { cursor } = surface;
  if (index === null || cursor < 0 || cursor >= surface.options.length) {
    return null;
  }
  const arrow = index > cursor ? "Down" : "Up";
  return [
    ...Array.from({ length: Math.abs(index - cursor) }, () => arrow),
    "Enter",
  ];
}

export function continueActionFor(
  usage: ClaudeUsageSnapshot,
): AccountSessionEntry["continueAction"] {
  if (usage.windows.length === 0) return "usage-unknown";
  return usage.windows.every((w) => w.percent < 100) ? "available" : undefined;
}
