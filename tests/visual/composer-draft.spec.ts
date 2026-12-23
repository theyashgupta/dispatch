import { expect, test } from "@playwright/test";
const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const gallery = `http://127.0.0.1:${port}/gallery.html`;
const screen = "#composer-draft";

test("draft follows its session through switches and reloads until send", async ({
  page,
}) => {
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("unfinished");
  await page.getByText("Session B").click();
  await expect(box).toHaveValue("");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("");
  await box.fill("other");
  await page.getByText("Session A").click();
  await expect(box).toHaveValue("unfinished");
  await box.fill("edited");
  await page.reload();
  await expect(box).toHaveValue("edited");
  await box.fill("send now");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await page.reload();
  await expect(box).toHaveValue("");
  await page.getByText("Session B").click();
  await expect(box).toHaveValue("other");
});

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
  await page.reload();
  await expect(box).toHaveValue("mine");
  await box.press("ArrowUp");
  await box.press("!");
  await box.press("ArrowDown");
  await expect(box).toHaveValue("Summarize the changes.!");
  await page.reload();
  await expect(box).toHaveValue("Summarize the changes.!");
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

test("question and disabled composer retain the session draft on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("my answer");
  await page.getByText("Question", { exact: true }).click();
  await expect(box).toHaveAttribute("placeholder", "Type your own answer");
  await expect(box).toHaveValue("my answer");
  await page.goto(gallery + "?disabled=1" + screen);
  await expect(box).toBeDisabled();
  await expect(box).toHaveValue("my answer");
});

for (const mode of ["failed", "parked", "parked-failed"]) {
  test(`send outcome ${mode}`, async ({ page }) => {
    await page.goto(gallery + "?mode=" + mode + screen);
    const box = page.locator("[data-composer]");
    await box.fill("save me");
    await box.press("Enter");
    await expect(box).not.toHaveAttribute("data-send-pending", "true");
    await page.reload();
    await expect(box).toHaveValue(mode === "parked" ? "" : "save me");
  });
}

test("Stop returns the interrupted text to the saved draft", async ({
  page,
}) => {
  await page.goto(gallery + "?mode=stop" + screen);
  const box = page.locator("[data-composer]");
  await box.fill("next");
  await box.press("Escape");
  await expect(box).toHaveValue("Interrupted message\nnext");
  await page.reload();
  await expect(box).toHaveValue("Interrupted message\nnext");
});

test("a single long prompt can be recalled and dismissed on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(gallery + screen);
  await page.getByText("Session B").click();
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
