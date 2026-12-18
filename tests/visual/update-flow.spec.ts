import { expect, test } from "@playwright/test";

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
        await expect(
          screen.getByText(
            "Couldn't install v4.19.0. Dispatch stays on v4.18.0.",
          ),
        ).toBeVisible();
        await expect(
          screen.getByText("npm i -g @theyashgupta/dispatch@latest"),
        ).toBeVisible();
        await expect(
          screen.getByRole("button", { name: "Run update" }),
        ).toBeEnabled();
      } else {
        await expect(
          screen.getByText(reasons[state], { exact: true }),
        ).toBeVisible();
        await expect(
          screen.getByRole("button", { name: "Reload" }),
        ).toBeEnabled();
      }
      await page.evaluate(() => document.fonts.ready.then(() => true));
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await expect(screen).toHaveScreenshot(`${name}.png`);
    });
  });
}
