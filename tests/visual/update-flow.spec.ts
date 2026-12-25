import { expect, test } from "@playwright/test";
import { expectShot } from "./shot.js";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;

const reasons = {
  safe: "Dispatch was updated.",
  draft:
    "Dispatch was updated. Send or clear your draft. Then the tab reloads.",
  dialog: "Dispatch was updated. Close the dialog to reload.",
};

for (const [state, width, colorScheme] of [
  ["safe", 390, "light"],
  ["safe", 1440, "light"],
  ["safe", 390, "dark"],
  ["draft", 390, "light"],
  ["dialog", 390, "light"],
  ["setting", 390, "light"],
  ["setting", 1440, "light"],
  ["failure", 390, "light"],
  ["failure", 1440, "light"],
  ["failure", 1440, "dark"],
] as const) {
  const name = `update-flow-${state}-${width}-${colorScheme}`;
  test.describe(name, () => {
    test.use({
      viewport: { width, height: width === 390 ? 844 : 900 },
      colorScheme,
    });
    test("review update state", async ({ page }) => {
      await page.goto(
        `http://127.0.0.1:${port}/gallery.html?state=${state}#update-flow`,
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        colorScheme,
      );
      const screen = page.locator("main");
      if (state === "setting") {
        await page.getByRole("combobox", { name: "Updates" }).click();
        const options = page.getByRole("option");
        await expect(options).toHaveText([
          "Tell me",
          "Install when idle",
          "Off",
        ]);
        await expect(options.first()).toHaveAttribute("data-state", "checked");
        await expect(options.last()).toBeInViewport({ ratio: 1 });
      } else if (state === "failure") {
        const error = screen.getByRole("alert");
        await expect(error).toHaveText(
          "Couldn't install v4.19.0. Dispatch stays on v4.18.0. Select Run update to try again.",
        );
        await expect(error).toBeInViewport({ ratio: 1 });
        const title = error.locator('[data-slot="alert-title"]');
        expect(
          await title.evaluate(
            (node) => node.scrollHeight <= node.clientHeight,
          ),
        ).toBe(true);
        await expect(screen.getByRole("button")).toHaveCount(2);
        const retry = screen.getByRole("button", { name: "Run update" });
        await expect(retry).toBeEnabled();
        await expect(retry).toBeInViewport({ ratio: 1 });
        const dismiss = screen.getByRole("button", {
          name: "Dismiss update notice",
        });
        await expect(dismiss).toBeInViewport({ ratio: 1 });
        await expect(dismiss.locator("svg")).toBeVisible();
      } else {
        await expect(
          screen.getByText(reasons[state], { exact: true }),
        ).toBeVisible();
        if (state === "dialog") {
          await expect(screen.getByRole("button")).toHaveCount(0);
        } else {
          const name = state === "draft" ? "Go to draft" : "Reload";
          await expect(
            screen.getByRole("button", { name, exact: true }),
          ).toBeEnabled();
        }
      }
      await expect(screen).not.toContainText(/@|npm i -g/);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expectShot(screen, `${name}.png`);
    });
  });
}
