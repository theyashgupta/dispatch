import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGES, parseRoute, type Page } from "./route.js";
import {
  NAV_ITEMS,
  navGroups,
  sidebarNavItems,
  visibleNavItems,
  type NavItem,
} from "./nav-items.js";

test("every route page except settings, boards, board settings, board, dashboard and the command centre has exactly one nav row", () => {
  for (const page of PAGES) {
    const rows = NAV_ITEMS.filter((item) => item.page === page).length;
    const noNavRow =
      page === "settings" ||
      page === "boards" ||
      page === "board-settings" ||
      page === "board" ||
      page === "dashboard" ||
      page === "orchestrator";
    assert.equal(rows, noNavRow ? 0 : 1, page);
  }
});

test("every nav row's page parses back to itself", () => {
  for (const item of NAV_ITEMS) {
    assert.equal(parseRoute(`#/${item.page}`).page, item.page);
  }
});

test("groups with no rows are omitted and order is Home, Sources, System", () => {
  assert.deepEqual(
    navGroups(NAV_ITEMS).map((entry) => entry.group),
    ["Home", "Sources", "System"],
  );
  assert.deepEqual(
    navGroups(NAV_ITEMS.filter((item) => item.group !== "System")).map(
      (entry) => entry.group,
    ),
    ["Home", "Sources"],
  );
});

test("an empty item list yields no groups", () => {
  assert.deepEqual(navGroups([]), []);
});

test("the System group lists its pages in order, Workspaces after Archive, Flow last", () => {
  assert.deepEqual(
    NAV_ITEMS.filter((item) => item.group === "System").map(
      (item) => item.page,
    ),
    ["accounts", "playbooks", "vault", "archive", "workspaces", "flow"],
  );
});

test("no nav row opens Activity", () => {
  assert.equal(
    NAV_ITEMS.some((item) => (item.page as string) === "activity"),
    false,
  );
});

test("the Sources group holds Tickets, Pull Requests, Meetings and Calendar", () => {
  assert.deepEqual(
    NAV_ITEMS.filter((item) => item.group === "Sources").map(
      (item) => item.page,
    ),
    ["tickets", "pull-requests", "meetings", "calendar"],
  );
});

test("the Home group lists Today first, then Inbox, then Ask", () => {
  assert.deepEqual(
    NAV_ITEMS.filter((item) => item.group === "Home").map((item) => item.page),
    ["today", "inbox", "ask"],
  );
});

test("NAV_ITEMS has exactly one Tickets row, in the Sources group", () => {
  const rows = NAV_ITEMS.filter((item) => item.page === "tickets");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.group, "Sources");
});

test("navGroups orders Home, Sources, System", () => {
  const groups = navGroups(NAV_ITEMS).map((entry) => entry.group);
  assert.deepEqual(groups, ["Home", "Sources", "System"]);
});

test("no nav row opens the board or the dashboard", () => {
  assert.equal(
    NAV_ITEMS.some((i) => i.page === "board" || i.page === "dashboard"),
    false,
  );
});

const HIDDEN_PAGES: Page[] = [
  "today",
  "ask",
  "calendar",
  "accounts",
  "playbooks",
  "archive",
  "workspaces",
  "flow",
];

test("the sidebar list holds Inbox, Tickets, Pull requests, Meetings and Vault only", () => {
  const sidebar = sidebarNavItems(visibleNavItems(NAV_ITEMS, []));
  assert.deepEqual(
    sidebar.map((item) => item.page),
    ["inbox", "tickets", "vault", "pull-requests", "meetings"],
  );
});

test("visibleNavItems drops a row tied to a source while that source is disabled", () => {
  const rows: NavItem[] = [
    { page: "pull-requests", label: "PRs", group: "Sources", source: "github" },
    { page: "vault", label: "Vault", group: "System" },
  ];
  assert.deepEqual(
    visibleNavItems(rows, []).map((item) => item.page),
    ["vault"],
  );
  assert.deepEqual(
    visibleNavItems(rows, ["github"]).map((item) => item.page),
    ["pull-requests", "vault"],
  );
});

test("the sidebar groups Home, Sources and System, with Inbox alone in Home and Vault alone in System", () => {
  const groups = navGroups(sidebarNavItems(NAV_ITEMS));
  assert.deepEqual(
    groups.map((entry) => [entry.group, entry.items.map((item) => item.page)]),
    [
      ["Home", ["inbox"]],
      ["Sources", ["tickets", "pull-requests", "meetings"]],
      ["System", ["vault"]],
    ],
  );
});

test("the palette list keeps a row for each of the eight pages the sidebar hides", () => {
  const palette = visibleNavItems(NAV_ITEMS, []).map((item) => item.page);
  const sidebar = sidebarNavItems(visibleNavItems(NAV_ITEMS, [])).map(
    (item) => item.page,
  );
  for (const page of HIDDEN_PAGES) {
    assert.ok(palette.includes(page), page);
    assert.equal(sidebar.includes(page), false, page);
  }
  assert.equal(palette.length - sidebar.length, HIDDEN_PAGES.length);
});
