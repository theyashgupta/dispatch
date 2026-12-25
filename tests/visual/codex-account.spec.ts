import { expect, test } from "@playwright/test";
import { mockCodex, mockAccounts } from "./accounts-fixture.js";
import { expectShot } from "./shot.js";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471);
for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390, 320]) {
    test.describe(`Codex ${colorScheme} ${width}`, () => {
      test.use({ colorScheme, viewport: { width, height: 844 } });
      test("account states fit the row", async ({ page }) => {
        await mockCodex(page);
        await page.goto(
          `http://127.0.0.1:${port + 2}/gallery.html#codex-account`,
        );
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        const rows = page.locator("main");
        await expect(rows.getByRole("button", { name: "Recheck" })).toHaveCount(
          13,
        );
        await expect(rows.getByText("At limit")).toHaveCount(2);
        await expect(rows.locator("#pending button")).toBeDisabled();
        await page.evaluate(() => document.fonts.ready);
        if (width === 320) {
          expect(
            await rows.evaluate((root) =>
              [
                root,
                ...root.querySelectorAll<HTMLElement>(
                  "section,div,span,button",
                ),
              ]
                .filter(
                  (el) =>
                    el.clientWidth > 0 &&
                    (el.scrollWidth > el.clientWidth ||
                      el.scrollHeight > el.clientHeight) &&
                    !el.matches("#long-email [title]"),
                )
                .map((el) => el.textContent),
            ),
          ).toEqual([]);
          const email = rows.locator("#long-email [title]");
          await expect(email).toHaveCSS("text-overflow", "ellipsis");
          expect(
            await email.evaluate((el) => el.scrollWidth > el.clientWidth),
          ).toBe(true);
        } else
          await expectShot(rows, `codex-account-${colorScheme}-${width}.png`);
      });
    });
  }
}

test("Recheck leaves Claude actions available and the chain unchanged", async ({
  page,
}) => {
  await mockAccounts(page, Date.parse(process.env.DISPATCH_VISUAL_NOW ?? ""));
  await mockCodex(page);
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/providers/codex/recheck", async (route) => {
    await gate;
    await route.fulfill({
      status: 500,
      json: { error: "provider-read-failed" },
    });
  });
  await page.goto(`http://127.0.0.1:${port}/#/settings/accounts`);
  const list = page.getByTestId("accounts-tab");
  await expect(list.getByText("Weekly 42%", { exact: true })).toBeVisible();
  const button = list.getByRole("button", { name: "Recheck" });
  await button.click();
  try {
    await expect(button).toBeDisabled();
    await expect(list.getByText("Checking Codex…")).toBeVisible();
    await expect(
      list.getByRole("button", { name: "Add account" }),
    ).toBeEnabled();
    await expect(list.locator("[data-account-id]")).toHaveCount(3);
    await expect(page.getByTestId("account-chain")).not.toContainText("Codex");
  } finally {
    release();
  }
  await expect(list.getByText("Dispatch could not check Codex.")).toBeVisible();
  await expect(button).toBeEnabled();
});
