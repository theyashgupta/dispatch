import { expect, type Locator, test } from "@playwright/test";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;

async function expectDismissInside(screen: Locator, dismiss: Locator) {
  const bar = await screen.boundingBox();
  const icon = dismiss.locator("svg");
  for (const target of [dismiss, icon]) {
    const box = await target.boundingBox();
    if (!bar || !box) throw new Error("Missing update bar or dismiss control");
    expect(box.width).toBeGreaterThan(16);
    expect(box.height).toBeGreaterThan(16);
    expect(box.x).toBeGreaterThanOrEqual(bar.x);
    expect(box.y).toBeGreaterThanOrEqual(bar.y);
    expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
    expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height);
  }
  const clippedBy = await icon.evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    for (
      let parent = svg.parentElement;
      parent;
      parent = parent.parentElement
    ) {
      const rect = parent.getBoundingClientRect();
      if (
        box.left < rect.left ||
        box.right > rect.right ||
        box.top < rect.top ||
        box.bottom > rect.bottom
      ) {
        return parent.outerHTML.split(">")[0];
      }
    }
    return null;
  });
  expect(clippedBy).toBeNull();
  await dismiss.click({ trial: true });
}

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
        if (width === 390) {
          await page.evaluate(() => document.fonts.ready.then(() => true));
          await expect(
            screen.getByRole("link", { name: "Release notes" }),
          ).toBeVisible();
          await expectDismissInside(screen, dismiss);
        }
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
      await expect(screen).toHaveScreenshot(`${name}.png`);
    });
  });
}
