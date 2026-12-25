import {
  expect,
  test,
  type Locator,
  type Page,
  type Route,
} from "@playwright/test";
import type { ChatSummary } from "../../src/shared/chats.js";
import { mockAccounts } from "./accounts-fixture.js";
import { at, holdOpen, now, seeded } from "./pull-requests-fixture.js";
import { expectShot } from "./shot.js";

const chats: ChatSummary[] = Array.from({ length: 30 }, (_, i) => ({
  id: `aaaaaaaa-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  title: `Review change ${i + 1}`,
  folder: "/work/app",
  scratch: false,
  state: "permission_prompt",
  lastMessageAt: at(i + 1),
}));

const warning = "Disconnected, reconnecting…";

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function checkRail(page: Page, status: Locator) {
  const rail = page.getByRole("navigation", { name: "Primary" });
  await expect(status).toHaveText(warning);
  await expect(status.getByText(warning, { exact: true })).toHaveClass(
    "sr-only",
  );
  const dot = status.locator("span[title]");
  await expect(dot).toBeVisible();
  const { x, y, width, height } = await boxOf(dot);
  for (const container of [rail, status]) {
    const box = await boxOf(container);
    expect(x).toBeGreaterThanOrEqual(box.x);
    expect(y).toBeGreaterThanOrEqual(box.y);
    expect(x + width).toBeLessThanOrEqual(box.x + box.width);
    expect(y + height).toBeLessThanOrEqual(box.y + box.height);
  }
  await expect(rail.getByTestId("usage-chip-summary")).toBeVisible();
  const controls = rail.locator(
    'button, a, [data-testid="usage-chip-summary"], [data-testid="usage-chip-attention-dot"]',
  );
  for (const control of await controls.all()) {
    const box = await control.boundingBox();
    if (!box) continue;
    expect(
      x + width <= box.x ||
        box.x + box.width <= x ||
        y + height <= box.y ||
        box.y + box.height <= y,
      `Status dot overlaps ${await control.evaluate((el) => el.getAttribute("aria-label") ?? el.textContent)}`,
    ).toBe(true);
  }
}

/** Chats that need attention stay visible beyond the recent chat limit. */
async function disconnectSidebar(
  page: Page,
  width: number,
  collapsed: boolean,
) {
  if (collapsed) {
    await page.addInitScript(() =>
      localStorage.setItem("dsp.nav", "collapsed"),
    );
  }
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.route(
    (url) => url.pathname === "/api/chats",
    (route) => route.fulfill({ json: chats }),
  );
  await mockAccounts(page, now);
  const streams: Route[] = [];
  let disconnected = false;
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => {
      if (disconnected) return route.abort();
      streams.push(route);
      return holdOpen();
    },
  );

  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(`${seeded}/#/boards/LOCAL`);
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  if (width === 390) {
    await page.getByRole("button", { name: "Open navigation" }).click();
  }

  const footer = page.locator('[data-slot="sidebar-footer"]');
  const status = footer.locator('[role="status"]');
  await accounts;
  await expect(
    footer.getByRole("button", { name: /^Claude account/ }),
  ).toBeVisible();
  const content = page.locator('[data-slot="sidebar-content"]');
  if (collapsed) {
    await expect(
      footer.getByRole("button", { name: "Expand sidebar" }),
    ).toBeVisible();
  } else {
    await expect(
      content.getByText("Review change 30", { exact: true }),
    ).toBeVisible();
  }
  const lastItem = content
    .locator('[data-slot="sidebar-menu-button"]:visible')
    .last();
  if (!collapsed) await expect(lastItem).toHaveText("Create board");
  await expect.poll(() => streams.length).toBeGreaterThan(0);
  await expect(status).toBeEmpty();
  await page.evaluate(() => document.fonts.ready);
  const before = await boxOf(footer);

  await page.route((url) => url.pathname === "/api/board", holdOpen);
  disconnected = true;
  await Promise.all(streams.map((route) => route.abort()));
  await expect(status).toHaveAttribute("aria-live", "polite");
  if (!collapsed)
    await expect(status.getByText(warning, { exact: true })).toBeVisible();
  const scrollTop = await content.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  if (!collapsed) expect(scrollTop).toBeGreaterThan(0);
  await page.evaluate(() => document.fonts.ready);
  await expect(lastItem).toBeInViewport();
  if (collapsed) await checkRail(page, status);
  return { before, footer, status, lastItem };
}

for (const [width, theme, collapsed] of [
  [1440, "light", false],
  [390, "dark", false],
  [1440, "light", true],
] as const) {
  const variant = collapsed ? "rail-" : "";
  test.describe(`${collapsed ? "rail" : "sidebar"} footer at ${width}px`, () => {
    test.use({ colorScheme: theme, viewport: { width, height: 900 } });

    test("stays in place when the stream disconnects", async ({ page }) => {
      const { before, footer, status, lastItem } = await disconnectSidebar(
        page,
        width,
        collapsed,
      );
      const after = await boxOf(footer);
      expect(after.height).toBe(before.height);
      expect(after.y).toBe(before.y);
      const item = await boxOf(lastItem);
      const line = await boxOf(status);
      expect(item.y + item.height).toBeLessThanOrEqual(line.y);
      expect(line.y + line.height).toBeLessThanOrEqual(after.y);
    });

    test(`disconnected in ${theme} mode`, async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem("dsp.theme", value);
      }, theme);
      await disconnectSidebar(page, width, collapsed);
      await expectShot(
        page,
        `footer-disconnected-${variant}${theme}-${width}.png`,
      );
    });
  });
}
