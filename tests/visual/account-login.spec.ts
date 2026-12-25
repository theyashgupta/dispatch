import { expect, test } from "@playwright/test";
import { expectShot } from "./shot.js";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    const name = `account-login-${colorScheme}-${width}`;
    test.describe(name, () => {
      test.use({ colorScheme, viewport: { width, height: 844 } });
      test("lost logins keep their labels and actions", async ({ page }) => {
        await page.goto(`http://127.0.0.1:${port}/gallery.html#account-login`);
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        const rows = page.locator("main");
        await expect(rows.locator('[data-slot="badge"]')).toHaveText([
          "Logged out",
          "Logged out",
        ]);
        await expect(rows.getByText("Renewing the login")).toBeVisible();
        await expect(
          rows.getByText("The login renewal does not respond"),
        ).toBeVisible();
        for (const id of ["login-expired", "needs-login"]) {
          const row = rows.locator(`[data-account-id="${id}"]`);
          const controls = row.getByRole("button");
          await expect(controls).toHaveCount(3);
          await expect(
            row.getByRole("button", { name: /Switch/ }),
          ).toBeDisabled();
          if (width === 390) {
            const tops = await controls.evaluateAll((nodes) =>
              nodes.map((n) => n.getBoundingClientRect().top),
            );
            expect(new Set(tops).size).toBe(1);
          }
        }
        const buttons = rows.getByRole("button", { name: "Log in again" });
        await expect(buttons).toHaveCount(2);
        for (const button of await buttons.all())
          await expect(button).toBeInViewport({ ratio: 1 });
        expect(
          await rows.evaluate((node) => node.scrollWidth <= node.clientWidth),
        ).toBe(true);
        await expectShot(rows, `${name}.png`);
      });
    });
  }
}
