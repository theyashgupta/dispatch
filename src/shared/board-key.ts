import type { BoardKey, BoardPolicy } from "./types.js";

export const BOARD_KEY_RE = /^[A-Z][A-Z0-9]{1,5}$/;

export const DEFAULT_BOARD_KEY = "LOCAL" as BoardKey;

export const ALL_BOARDS = "*" as const;

export const DEFAULT_CHECK_COMMAND = "npm run check";

const RESERVED_BOARD_KEYS: ReadonlySet<string> = new Set(["LOCAL", "GROUP"]);

export function parseBoardKey(value: string): BoardKey | null {
  return BOARD_KEY_RE.test(value) ? (value as BoardKey) : null;
}

export function isReservedBoardKey(value: string): boolean {
  return RESERVED_BOARD_KEYS.has(value);
}

export function deriveBoardKey(
  name: string,
  taken: ReadonlySet<string>,
): BoardKey | null {
  let base = name
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .replace(/^[0-9]+/, "")
    .slice(0, 6);
  if (base === "") base = "BOARD";
  else if (base.length === 1) base += "1";
  const candidates = [base];
  for (let d = 2; d <= 9; d++) candidates.push(base.slice(0, 5) + d);
  for (let n = 10; n <= 99; n++) candidates.push(base.slice(0, 4) + n);
  for (const candidate of candidates) {
    if (
      BOARD_KEY_RE.test(candidate) &&
      !isReservedBoardKey(candidate) &&
      !taken.has(candidate)
    ) {
      return candidate as BoardKey;
    }
  }
  return null;
}

export function boardLink(key: BoardKey | string): string {
  return `/boards/${key}`;
}

export function identifierPrefix(id: string): string {
  return id.replace(/-\d+$/, "");
}

export function defaultBoardPolicy(key: BoardKey): BoardPolicy {
  return {
    concurrencyCap: 3,
    loopModel: null,
    handoffPercent: 50,
    handoffHardPercent: 80,
    usageLimit: "wait",
    budgetPerGroup: null,
    budgetWarnPercent: 80,
    supervisor: key === DEFAULT_BOARD_KEY ? "off" : "on",
    groupPlaybook: null,
    crossSessionInbound: null,
    memoryFloorMb: 1024,
    swapCeilingMb: 8192,
    sessionRuntime: "tmux",
    repoHooks: false,
    defaultAccountId: null,
  };
}
