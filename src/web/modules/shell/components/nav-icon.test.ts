import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GitHubMark } from "@/components/icons/brands/GitHubMark";
import { GranolaMark } from "@/components/icons/brands/GranolaMark";
import { LinearMark } from "@/components/icons/brands/LinearMark";
import { PAGES } from "../../../../shared/route.js";
import { SOURCE_MARK } from "../../../components/badges/source-mark.js";
import { NAV_ITEMS, sidebarNavItems } from "../../../../shared/nav-items.js";
import { BOTTOM_BAR_SLOTS } from "../domain/bottom-bar.js";
import { NAV_ICON, NavIcon } from "./NavIcon.js";

test("every route page has an icon, including settings", () => {
  for (const page of PAGES) {
    assert.ok(NAV_ICON[page] != null, page);
  }
  for (const item of NAV_ITEMS) {
    assert.ok(NAV_ICON[item.page] != null, item.page);
  }
});

test("every Sources row shows the mark of its brand, and no other row has a brand", () => {
  for (const item of NAV_ITEMS) {
    if (item.group !== "Sources") {
      assert.equal(item.brand, undefined, item.page);
      continue;
    }
    assert.ok(item.brand !== undefined, item.page);
    assert.equal(NAV_ICON[item.page], SOURCE_MARK[item.brand], item.page);
  }
  assert.deepEqual(
    NAV_ITEMS.filter((item) => item.group === "Sources").map((item) => [
      item.page,
      item.brand,
    ]),
    [
      ["tickets", "linear"],
      ["pull-requests", "github"],
      ["meetings", "meeting"],
      ["calendar", "calendar"],
    ],
  );
});

test("every nav icon in the sidebar and the bottom bar takes the text colour of its row", () => {
  const pages = new Set([
    ...PAGES,
    ...sidebarNavItems(NAV_ITEMS).map((item) => item.page),
    ...BOTTOM_BAR_SLOTS.flatMap((slot) =>
      slot.page === null ? [] : [slot.page],
    ),
  ]);
  for (const page of pages) {
    const html = renderToStaticMarkup(createElement(NavIcon, { page }));
    assert.doesNotMatch(
      html,
      /--icon-|--src-|class="[^"]*(?:text|fill|stroke)-/,
      page,
    );
    for (const [, paint] of html.matchAll(/(?:fill|stroke)="([^"]+)"/g)) {
      assert.ok(["currentColor", "none"].includes(paint), `${page}: ${paint}`);
    }
  }
});

test("the calendar row keeps a generic glyph, because calendar has more than one provider", () => {
  for (const mark of [LinearMark, GitHubMark, GranolaMark]) {
    assert.notEqual(NAV_ICON.calendar, mark);
  }
  assert.deepEqual(
    [NAV_ICON.tickets, NAV_ICON["pull-requests"], NAV_ICON.meetings],
    [LinearMark, GitHubMark, GranolaMark],
  );
});
