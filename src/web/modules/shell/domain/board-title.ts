import type { Page } from "../../../../shared/route.js";

export const BOARD_PAGES: readonly Page[] = [
  "board",
  "inbox",
  "today",
  "tickets",
  "workspaces",
  "flow",
  "archive",
];

export function boardPageTitle(
  page: Page,
  title: string,
  boardName: string | null,
): string {
  return boardName !== null && BOARD_PAGES.includes(page)
    ? `${title} · ${boardName}`
    : title;
}
