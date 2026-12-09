import { test } from "node:test";
import assert from "node:assert/strict";
import { PAGES } from "../../../../shared/route.js";
import { SOURCE_MARK } from "../../../components/badges/source-mark.js";
import { NAV_ITEMS, sidebarNavItems } from "../../../../shared/nav-items.js";
import { BOTTOM_BAR_SLOTS } from "../domain/bottom-bar.js";
import { NAV_HUE, NAV_ICON } from "./NavIcon.js";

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

test("every page icon takes an icon hue token, distinct within the sidebar and the bottom bar", () => {
  for (const page of PAGES) {
    assert.match(NAV_HUE[page], /^text-\(--icon-[a-z]+\)$/, page);
  }
  const sidebar = [
    ...sidebarNavItems(NAV_ITEMS).map((item) => item.page),
    "boards" as const,
    "settings" as const,
  ];
  const bar = BOTTOM_BAR_SLOTS.flatMap((slot) =>
    slot.page === null ? [] : [slot.page],
  );
  for (const pages of [sidebar, bar]) {
    const hues = pages.map((page) => NAV_HUE[page]);
    assert.equal(new Set(hues).size, hues.length, pages.join(", "));
  }
});
