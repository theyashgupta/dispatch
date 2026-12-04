import type { ItemSourceId } from "./types.js";
import type { Page } from "./route.js";

export type NavGroup = "Home" | "Sources" | "System";

export interface NavItem {
  page: Page;
  label: string;
  group: NavGroup;
  source?: ItemSourceId;
  brand?: string;
}

export type NavCounts = Partial<Record<Page, number>>;

export const NAV_GROUPS: readonly NavGroup[] = ["Home", "Sources", "System"];

export const NAV_ITEMS: readonly NavItem[] = [
  { page: "today", label: "Today", group: "Home" },
  { page: "inbox", label: "Inbox", group: "Home" },
  { page: "ask", label: "Ask", group: "Home" },
  {
    page: "tickets",
    label: "Tickets",
    group: "Sources",
    brand: "linear",
  },
  {
    page: "accounts",
    label: "Accounts and Usage",
    group: "System",
  },
  {
    page: "playbooks",
    label: "Playbooks",
    group: "System",
  },
  { page: "vault", label: "Vault", group: "System" },
  { page: "archive", label: "Archive", group: "System" },
  {
    page: "pull-requests",
    label: "Pull Requests",
    group: "Sources",
    brand: "github",
  },
  {
    page: "errors",
    label: "Errors",
    group: "Sources",
    brand: "sentry",
  },
  {
    page: "meetings",
    label: "Meetings",
    group: "Sources",
    brand: "meeting",
  },
  {
    page: "calendar",
    label: "Calendar",
    group: "Sources",
    brand: "calendar",
  },
  {
    page: "slack",
    label: "Slack",
    group: "Sources",
    source: "slack",
    brand: "slack",
  },
  {
    page: "workspaces",
    label: "Workspaces",
    group: "System",
  },
  { page: "flow", label: "Flow", group: "System" },
];

/** Groups the nav rows in display order, dropping every group that has no row. */
export function navGroups(
  items: readonly NavItem[],
): { group: NavGroup; items: NavItem[] }[] {
  return NAV_GROUPS.map((group) => ({
    group,
    items: items.filter((item) => item.group === group),
  })).filter((entry) => entry.items.length > 0);
}

/**
 * Return the nav rows the palette lists: a row tied to a source appears only while that source is enabled.
 *
 * @remarks Rows without a source always show. The sidebar takes a subset of this list, see `sidebarNavItems`.
 */
export function visibleNavItems(
  items: readonly NavItem[],
  enabledSources: readonly string[],
): NavItem[] {
  return items.filter(
    (item) => item.source === undefined || enabledSources.includes(item.source),
  );
}

/** Pages that keep a palette "Go to" command and a route but get no sidebar row. */
const PALETTE_ONLY_PAGES: ReadonlySet<Page> = new Set<Page>([
  "today",
  "ask",
  "calendar",
  "accounts",
  "playbooks",
  "archive",
  "workspaces",
  "flow",
]);

/** Return the rows the sidebar and the collapsed rail draw: the palette list without the palette-only pages. */
export function sidebarNavItems(items: readonly NavItem[]): NavItem[] {
  return items.filter((item) => !PALETTE_ONLY_PAGES.has(item.page));
}
