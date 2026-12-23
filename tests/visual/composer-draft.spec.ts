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

test("returned text merges once with a draft and takes priority over suggestions", async ({
  page,
}) => {
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("mine");
  await page.goto(gallery + "?unsent=returned&preset=suggestion" + screen);
  await expect(box).toHaveValue("returned\nmine");
  await page.getByText("Session B").click();
  await page.getByText("Session A").click();
  await expect(box).toHaveValue("returned\nmine");
  await page.reload();
  await expect(box).toHaveValue("returned\nmine");
  await page.goto(gallery + "?preset=suggestion" + screen);
  await expect(box).toHaveValue("returned\nmine");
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
  test(`sending a preview keeps the saved draft for ${mode}`, async ({
    page,
  }) => {
    await page.goto(gallery + "?mode=" + mode + screen);
    const box = page.locator("[data-composer]");
    await box.fill("unfinished");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("Summarize the changes.");
    await box.press("Enter");
    await expect(box).not.toHaveAttribute("data-send-pending", "true");
    await expect(box).toHaveValue("unfinished");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("Summarize the changes.");
    await page.reload();
    await expect(box).toHaveValue("unfinished");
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

test("an open question leaves with its session without duplicate keys", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.text().includes("same key")) errors.push(msg.text());
  });
  await page.goto(gallery + screen);
  await page.getByText("Question", { exact: true }).click();
  const card = page.locator("[data-request-panel]");
  await expect(card).toBeVisible();
  await page.getByText("Session B").click();
  await expect(card).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("returned text arriving after typing includes the pending edit", async ({
  page,
}) => {
  await page.goto(gallery + "?mode=return" + screen);
  const box = page.locator("[data-composer]");
  await box.fill("just typed");
  await page.getByRole("button", { name: "Return message" }).click();
  await expect(box).toHaveValue("returned\njust typed");
  await page.reload();
  await expect(box).toHaveValue("returned\njust typed");
});

test("editing or clearing returned text survives switching, loading and reload", async ({
  page,
}) => {
  const url = gallery + "?unsent=returned" + screen;
  await page.goto(url);
  const box = page.locator("[data-composer]");
  await expect(box).toHaveValue("returned");
  await box.fill("edited");
  await page.getByText("Session B").click();
  await page.getByText("Session A").click();
  await expect(box).toHaveValue("edited");
  await page.reload();
  await expect(box).toHaveValue("edited");
  await box.clear();
  await page.reload();
  await expect(box).toHaveValue("");
  await box.fill("new text");
  await page.goto(gallery + "?mode=loading" + screen);
  await expect(box).toHaveValue("new text");
  await page.goto(url);
  await expect(box).toHaveValue("new text");
  await page.reload();
  await expect(box).toHaveValue("new text");
});

test("only a fresh return id allows the same sent text again", async ({
  page,
}) => {
  const url = gallery + "?unsent=returned" + screen;
  await page.goto(url);
  const box = page.locator("[data-composer]");
  await expect(box).toHaveValue("returned");
  await box.press("Enter");
  await expect(box).toHaveValue("");
  await page.getByText("Session B").click();
  await page.getByText("Session A").click();
  await expect(box).toHaveValue("");
  await page.reload();
  await expect(box).toHaveValue("");
  await page.goto(gallery + "?mode=return" + screen);
  await expect(box).toHaveValue("");
  await page.goto(url);
  await expect(box).toHaveValue("");
  await box.fill("mine");
  await page.goto(gallery + "?unsent=returned&returnId=second" + screen);
  await expect(box).toHaveValue("returned\nmine");
});

test("merged drafts preserve text beyond the typing limit", async ({
  page,
}) => {
  await page.goto(gallery + "?mode=return" + screen);
  const box = page.locator("[data-composer]");
  const text = "x".repeat(20000);
  await expect(box).toHaveAttribute("maxlength", "20000");
  await box.fill(text);
  await page.getByRole("button", { name: "Return message" }).click();
  await expect(box).toHaveValue("returned\n" + text);
  await page.reload();
  await expect(box).toHaveValue("returned\n" + text);
});

test("an empty marked draft accepts a finding preset on remount", async ({
  page,
}) => {
  await page.goto(gallery + "?unsent=returned" + screen);
  const box = page.locator("[data-composer]");
  await expect(box).toHaveValue("returned");
  await box.clear();
  await page.goto(gallery + "?unsent=returned&preset=question" + screen);
  await expect(box).toHaveValue("question");
});

test("legacy returned text fills only an empty composer", async ({ page }) => {
  await page.goto(gallery + screen);
  const box = page.locator("[data-composer]");
  await box.fill("mine");
  await page.goto(gallery + "?mode=legacy&unsent=returned" + screen);
  await expect(box).toHaveValue("mine");
  await box.clear();
  await page.reload();
  await expect(box).toHaveValue("returned");
  expect(
    await page.evaluate(() => localStorage.getItem("dsp.composer-drafts")),
  ).toBeNull();
});

test("an already restored retry consumes the new id without repeating the text", async ({
  page,
}) => {
  await page.goto(gallery + "?unsent=returned" + screen);
  const box = page.locator("[data-composer]");
  await box.fill("returned\nmore");
  await page.goto(gallery + "?unsent=returned&returnId=retry" + screen);
  await expect(box).toHaveValue("returned\nmore");
  await box.fill("edited");
  await page.reload();
  await expect(box).toHaveValue("edited");
});

for (const [local, remote, expected] of [
  ["", "returned", "returned"],
  ["next", "returned", "returned\nnext"],
  ["next", "edited elsewhere", "edited elsewhere\nnext"],
  ["", "", ""],
  ["", "edited elsewhere", "edited elsewhere"],
]) {
  test(`after sending, local "${local}" reconciles with "${remote}" in the other tab`, async ({
    page,
    context,
  }) => {
    await page.clock.install({ time: 1000 });
    await page.goto(gallery + "?mode=return" + screen);
    const box = page.locator("[data-composer]");
    await box.fill("returned");
    await box.press("Enter");
    await expect(box).toHaveValue("");
    const other = await context.newPage();
    await other.goto(gallery + "?unsent=returned" + screen);
    const editor = other.locator("[data-composer]");
    await expect(editor).toHaveValue("returned");
    if (remote !== "returned") await editor.fill(remote);
    await other.getByText("Session B").click();
    await other.close();
    await page.clock.pauseAt(60000);
    if (local) await box.fill(local);
    await page.getByRole("button", { name: "Return message" }).click();
    await expect(box).toHaveValue(expected);
    await page.clock.resume();
    await page.reload();
    await expect(box).toHaveValue(expected);
  });
}
test("a stale poll after reload cannot return an earlier message again", async ({
  page,
}) => {
  const first = gallery + "?unsent=old&returnId=first" + screen;
  const box = page.locator("[data-composer]");
  await page.goto(first);
  await expect(box).toHaveValue("old");
  await page.goto(gallery + "?unsent=new&returnId=second" + screen);
  await expect(box).toHaveValue("new\nold");
  await box.fill("edited");
  await page.goto(first);
  await expect(box).toHaveValue("edited");
});
