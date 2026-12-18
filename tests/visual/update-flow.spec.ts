import { expect, test } from "@playwright/test";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
]) {
  for (const colorScheme of ["light", "dark"] as const) {
    test.describe(`Updates at ${viewport.width} in ${colorScheme}`, () => {
      test.use({ viewport, colorScheme });
      test("review update states", async ({ page }) => {
        await page.goto(`http://127.0.0.1:${port}/gallery.html#update-flow`);
        await expect(
          page.getByRole("heading", { name: "Dispatch updates" }),
        ).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        await expect(
          page.getByRole("link", { name: "Release notes" }),
        ).toHaveCount(4);
        await expect(
          page.getByText("Wait for the turn to end, then restart."),
        ).toBeVisible();
        await page.evaluate(() => document.fonts.ready.then(() => true));
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(viewport.width);
        await expect(page).toHaveScreenshot(
          `update-flow-${viewport.width}-${colorScheme}.png`,
          { fullPage: true },
        );
      });
    });
  }
}
