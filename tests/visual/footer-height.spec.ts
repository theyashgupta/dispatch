import { expect, test, type Route } from "@playwright/test";
import { mockAccounts } from "./accounts-fixture.js";
import { holdOpen, now, seeded } from "./pull-requests-fixture.js";

for (const width of [1440, 390]) {
  test(`sidebar footer stays in place when the stream disconnects at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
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
    const after = await footer.boundingBox();
    expect(after).not.toBeNull();
    expect(after!.height).toBe(before!.height);
    expect(after!.y).toBe(before!.y);
  });
}
