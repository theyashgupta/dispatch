import { expect, test, type Page, type Route } from "@playwright/test";
import type { ChatSummary } from "../../src/shared/chats.js";
import { mockAccounts } from "./accounts-fixture.js";
import { at, holdOpen, now, seeded } from "./pull-requests-fixture.js";

/** Chats that need attention stay visible beyond the recent chat limit. */
const chats: ChatSummary[] = Array.from({ length: 30 }, (_, i) => ({
  id: `aaaaaaaa-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  title: `Review change ${i + 1}`,
  folder: "/work/app",
  scratch: false,
  state: "permission_prompt",
  lastMessageAt: at(i + 1),
}));

async function disconnectSidebar(page: Page, width: number) {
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
  await expect(
    content.getByText("Review change 30", { exact: true }),
  ).toBeVisible();
  const lastItem = content
    .locator('[data-slot="sidebar-menu-button"]:visible')
    .last();
  await expect(lastItem).toHaveText("Create board");
  await expect.poll(() => streams.length).toBeGreaterThan(0);
  await expect(status).toBeEmpty();
  await page.evaluate(() => document.fonts.ready);
  const before = await footer.boundingBox();
  expect(before).not.toBeNull();

  await page.route((url) => url.pathname === "/api/board", holdOpen);
  disconnected = true;
  await Promise.all(streams.map((route) => route.abort()));
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(
    status.getByText("Disconnected, reconnecting…", { exact: true }),
  ).toBeVisible();
  const scrollTop = await content.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(0);
  await page.evaluate(() => document.fonts.ready);
  await expect(lastItem).toBeInViewport();
  return { before, footer, status, lastItem };
}

for (const [width, theme] of [
  [1440, "light"],
  [390, "dark"],
] as const) {
  test.describe(`sidebar footer at ${width}px`, () => {
    test.use({ colorScheme: theme, viewport: { width, height: 900 } });

    test("stays in place when the stream disconnects", async ({ page }) => {
      const { before, footer, status, lastItem } = await disconnectSidebar(
        page,
        width,
      );
      const after = await footer.boundingBox();
      expect(after).not.toBeNull();
      expect(after!.height).toBe(before!.height);
      expect(after!.y).toBe(before!.y);
      const item = await lastItem.boundingBox();
      const line = await status.boundingBox();
      expect(item!.y + item!.height).toBeLessThanOrEqual(line!.y);
    });

    test(`disconnected in ${theme} mode`, async ({ page }) => {
      await page.addInitScript((value) => {
        localStorage.setItem("dsp.theme", value);
      }, theme);
      await disconnectSidebar(page, width);
      await expect(page).toHaveScreenshot(
        `footer-disconnected-${theme}-${width}.png`,
      );
    });
  });
}
