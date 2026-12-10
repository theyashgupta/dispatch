import { expect, test } from "@playwright/test";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test(`remote login ${theme} ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.setExtraHTTPHeaders({ origin: "https://remote.example" });
      await page.goto(seeded);
      await expect(
        page.getByRole("heading", { name: "Enter access code" }),
      ).toBeVisible();
      await page.locator("input[name=code]").blur();
      await expect(page).toHaveScreenshot(`remote-login-${theme}-${width}.png`);

      await page.getByRole("button", { name: "Continue" }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await page.locator("input[name=code]").blur();
      await expect(page).toHaveScreenshot(
        `remote-login-error-${theme}-${width}.png`,
      );
    });
  }
}
