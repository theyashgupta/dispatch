import { expect, test } from "@playwright/test";
import { expectShot } from "./shot.js";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;

for (const colorScheme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    const name = `queued-messages-${colorScheme}-${width}`;
    test.describe(name, () => {
      test.use({
        colorScheme,
        viewport: { width, height: width === 390 ? 844 : 900 },
      });
      test("queued messages and composer states", async ({ page }) => {
        await page.goto(
          `http://127.0.0.1:${port}/gallery.html#queued-messages`,
        );
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        const screen = page.locator("main");
        await expect(
          screen.getByRole("button", { name: "Send queue" }),
        ).toHaveCount(1);
        await expect(
          screen.getByRole("button", { name: "Send", exact: true }),
        ).toHaveAttribute("aria-busy", "true");
        await expect(
          screen.getByRole("button", { name: "Show fewer" }),
        ).toHaveAttribute("aria-expanded", "true");
        const toggle = screen.getByRole("button", { name: /Show all/ });
        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await page.evaluate(() => document.fonts.ready.then(() => true));
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await expectShot(screen, `${name}.png`);
        await toggle.click();
        await expect(
          screen.getByRole("button", { name: "Show fewer" }),
        ).toHaveCount(2);
      });
    });
  }
}
