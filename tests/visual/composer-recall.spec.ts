import { expect, test } from "@playwright/test";
const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const gallery = `http://127.0.0.1:${port}/gallery.html`;
const screen = "#composer-recall";

test("recall previews preserve the draft until edited", async ({ page }) => {
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("mine");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Summarize the changes.");
  await expect(box).toHaveJSProperty("selectionStart", 22);
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Check the tests.\nList failures.");
  await box.press("ArrowDown");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("mine");
  await box.press("ArrowUp");
  await box.press("!");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("Summarize the changes.!");
  await page.reload();
  await expect(box).toHaveValue("");
});

test("native line moves and slash menu take priority", async ({ page }) => {
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("one\ntwo");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("one\ntwo");
  await expect(box).toHaveJSProperty("selectionStart", 3);
  await box.press("ArrowDown");
  await expect(box).toHaveJSProperty("selectionStart", 7);
  await box.fill("/");
  await expect(box).toHaveAttribute("aria-expanded", "true");
  const active = await box.getAttribute("aria-activedescendant");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("/");
  await expect(box).not.toHaveAttribute("aria-activedescendant", active!);
  await box.press("ArrowDown");
  await expect(box).toHaveAttribute("aria-activedescendant", active!);
});

test("a single long prompt can be recalled and dismissed on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gallery + "?empty=1" + screen);
  const box = page.locator("[data-composer]");
  const text = "word ".repeat(3999) + "final";
  await box.fill(text);
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await box.press("ArrowUp");
  await expect(box).toHaveValue(text);
  await expect(box).toHaveJSProperty("selectionStart", text.length);
  await box.press("ArrowDown");
  await expect(box).toHaveValue("");
});

test("a recalled slash command allows navigation and Enter, editing opens the menu", async ({
  page,
}) => {
  await page.goto(gallery + "?slash=1" + screen);
  const box = page.locator("[data-composer]");
  await box.fill("mine");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("/compact");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await box.press("ArrowDown");
  await expect(box).toHaveValue("mine");
  await box.press("ArrowUp");
  await box.press("Enter");
  await expect(box).toHaveValue("mine");
  await expect(page.getByText("/compact", { exact: true })).toHaveCount(2);
  await box.press("ArrowUp");
  await box.press("Backspace");
  await expect(page.getByRole("listbox")).toBeVisible();
});

for (const mode of ["ok", "failed", "parked", "parked-failed"]) {
  test(`sending a recalled prompt preserves held text for ${mode}`, async ({
    page,
  }) => {
    await page.goto(gallery + "?mode=" + mode + screen);
    const box = page.locator("[data-composer]");
    await box.fill("unfinished");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("Summarize the changes.");
    await box.press("Enter");
    await expect(box).not.toHaveAttribute("data-send-pending", "true");
    await expect(box).toHaveValue(
      mode.endsWith("failed")
        ? "Summarize the changes.\nunfinished"
        : "unfinished",
    );
  });
}

test("wrapped text keeps native arrows on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  const paragraph = "another word ".repeat(18) + "end";
  await box.fill(paragraph);
  await box.press("ArrowUp");
  await expect(box).toHaveValue(paragraph);
  expect(
    await box.evaluate((el: HTMLTextAreaElement) => el.selectionStart),
  ).toBeLessThan(paragraph.length);
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await box.press("ArrowUp");
  await expect(box).toHaveValue(paragraph);
  await box.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(0, 0));
  await box.press("ArrowDown");
  await expect(box).toHaveValue(paragraph);
  expect(
    await box.evaluate((el: HTMLTextAreaElement) => el.selectionStart),
  ).toBeGreaterThan(0);
});

for (const [label, text] of [
  ["Return message", "Returned message"],
  ["Suggest finding", "Ask about this finding"],
]) {
  test(label + " applies the preset to the held text", async ({ page }) => {
    await page.goto(gallery + screen);
    const box = page.locator("[data-composer]");
    const deliver = page.getByRole("button", { name: label });
    for (const held of ["mine", ""]) {
      await box.fill(held);
      await box.press("ArrowUp");
      await expect(box).toHaveValue("Summarize the changes.");
      await deliver.click();
      await expect(box).toHaveValue(held || text);
    }
  });
}

test("Stop restores the interrupted message ahead of the held text", async ({
  page,
}) => {
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("mine");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Summarize the changes.");
  await page
    .getByRole("button", { name: "Restore interrupted message" })
    .click();
  await expect(box).toHaveValue("Interrupted message\nmine");
});
