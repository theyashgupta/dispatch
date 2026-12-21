import { DEFAULT_BOARD_KEY, parseBoardKey } from "./board-key.js";
import { parseRoute, switchBoardLocation, type Page } from "./route.js";
import type { Board, BoardKey } from "./types.js";

export type BoardEntry = Pick<Board, "key" | "archived">;

export interface BoardChoice {
  key: BoardKey;
  unavailable: string | null;
}

function activeBoard(
  key: unknown,
  boards: readonly BoardEntry[],
): BoardKey | null {
  return (
    boards.find((board) => board.key === key && !board.archived)?.key ?? null
  );
}

/**
 * Resolve the `board` search parameter to the board the app shows.
 *
 * @remarks While the board list is still loading, a parameter that is a valid board key is trusted as given, so a deep link does not wait for the list. Once the list is known, an unknown or archived key falls back to `LOCAL` and names the rejected key for the toast.
 */
export function selectBoard(
  param: unknown,
  boards: readonly BoardEntry[] | undefined,
): BoardChoice {
  if (param === undefined || param === DEFAULT_BOARD_KEY) {
    return { key: DEFAULT_BOARD_KEY, unavailable: null };
  }
  if (boards === undefined && typeof param === "string") {
    const key = parseBoardKey(param);
    if (key !== null) return { key, unavailable: null };
  }
  const key = boards === undefined ? null : activeBoard(param, boards);
  return key === null
    ? {
        key: DEFAULT_BOARD_KEY,
        unavailable: typeof param === "string" ? param : JSON.stringify(param),
      }
    : { key, unavailable: null };
}

/**
 * The toast text for a rejected `board` parameter.
 *
 * @remarks A value that is not a board key is never echoed, so a crafted link cannot put its own text in the toast.
 */
export function unavailableBoardMessage(unavailable: string): string {
  return parseBoardKey(unavailable) === null
    ? "This board link is not valid."
    : `Board ${unavailable} is not available.`;
}

export function boardSearch(board: BoardKey): { board: BoardKey | undefined } {
  return { board: board === DEFAULT_BOARD_KEY ? undefined : board };
}

export function boardSwitchTarget(
  page: Page,
  board: BoardKey,
):
  | { href: string }
  | {
      to: ".";
      search: (prev: Record<string, unknown>) => Record<string, unknown>;
    } {
  const href = switchBoardLocation({ page }, board);
  return href !== null
    ? { href }
    : { to: ".", search: (prev) => ({ ...prev, ...boardSearch(board) }) };
}

export function withBoard(path: string, board: BoardKey): string {
  if (board === DEFAULT_BOARD_KEY) return path;
  return `${path}${path.includes("?") ? "&" : "?"}board=${encodeURIComponent(board)}`;
}

export function cardBoardSwitch(
  cardBoard: BoardKey | undefined,
  selected: BoardKey,
  split: BoardKey | null = null,
): BoardKey | null {
  const board = cardBoard ?? DEFAULT_BOARD_KEY;
  return board === selected || board === split ? null : board;
}

export function entryBoard(
  remembered: string | null,
  boards: readonly BoardEntry[] | undefined,
): BoardKey | null {
  if (remembered === null || remembered === DEFAULT_BOARD_KEY) return null;
  return boards === undefined ? null : activeBoard(remembered, boards);
}

export function staleCountsLabel(counts: {
  isError: boolean;
  data: { at: string } | undefined;
}): string | null {
  if (!counts.isError || counts.data === undefined) return null;
  return `Counts from ${new Date(counts.data.at).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  })}`;
}

/**
 * The raw board key in a `/boards/<key>` path.
 *
 * @remarks The key is not validated here.
 */
export function boardKeyFromPath(pathname: string): string | null {
  return parseRoute(`#${pathname}`).board ?? null;
}

/**
 * Pick the board parameter the root resolves.
 *
 * @remarks A key in a `/boards/<key>` path wins, and a keyed path must not carry a `board` search parameter.
 */
export function resolveBoardParam(
  pathname: string,
  searchBoard: unknown,
): { param: unknown; stripSearchBoard: boolean } {
  const pathKey = boardKeyFromPath(pathname);
  if (pathKey === null) return { param: searchBoard, stripSearchBoard: false };
  return { param: pathKey, stripSearchBoard: searchBoard !== undefined };
}

/**
 * Whether a path is the settings page of an archived board in the loaded list.
 *
 * @remarks That page is the one place an archived board is shown, read only, so the root keeps the selected board instead of rejecting the key.
 */
export function isArchivedSettingsPath(
  pathname: string,
  boards: readonly BoardEntry[] | undefined,
): boolean {
  const route = parseRoute(`#${pathname}`);
  return (
    route.page === "board-settings" &&
    boards?.some((board) => board.key === route.board && board.archived) ===
      true
  );
}
