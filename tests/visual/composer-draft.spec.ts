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

for (const late of [false, true]) {
  test(`returned text ${late ? "after" : "at"} mount keeps the stored draft hidden until reload`, async ({
    page,
  }) => {
    const box = page.locator("[data-composer]");
    await page.goto(gallery + screen);
    await box.fill("mine");
    await page.goto(
      gallery + (late ? "?mode=return" : "?unsent=returned") + screen,
    );
    const showReturn = async () => {
      if (late) {
        await expect(box).toHaveValue("mine");
        await page.getByRole("button", { name: "Return message" }).click();
      }
      await expect(box).toHaveValue("returned");
    };
    await showReturn();
    await box.fill("temporary");
    await page.getByText("Session B").click();
    await page.getByText("Session A").click();
    await expect(box).toHaveValue("returned");
    await box.fill("temporary again");
    await page.reload();
    await showReturn();
    await box.fill("send this");
    await box.press("Enter");
    await expect(box).not.toHaveAttribute("data-send-pending", "true");
    await expect(box).toHaveValue("");
    await page.getByText("Session B").click();
    await page.getByText("Session A").click();
    await expect(box).toHaveValue("");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("");
    await page.goto(gallery + screen);
    await expect(box).toHaveValue("mine");
  });
}

test("a failed send restores the edited return and preserves the saved draft", async ({
  page,
}) => {
  const box = page.locator("[data-composer]");
  await page.goto(gallery + screen);
  await box.fill("mine");
  await page.goto(gallery + "?mode=failed&unsent=returned" + screen);
  await expect(box).toHaveValue("returned");
  await box.fill("revised");
  await box.press("Enter");
  await expect(box).not.toHaveAttribute("data-send-pending", "true");
  await expect(box).toHaveValue("revised");
  await page.goto(gallery + screen);
  await expect(box).toHaveValue("mine");
});

test("a return keeps typing visible and cancels the pending save", async ({
  page,
}) => {
  await page.clock.install({ time: 1000 });
  await page.goto(gallery + "?mode=return" + screen);
  await page.clock.pauseAt(60000);
  const box = page.locator("[data-composer]");
  await box.fill("mine");
  await page.clock.runFor(250);
  await box.fill("just typed");
  await page.getByRole("button", { name: "Return message" }).click();
  await expect(box).toHaveValue("just typed");
  await page.clock.runFor(250);
  await box.press("ArrowUp");
  await expect(box).toHaveValue("just typed");
  await page.clock.resume();
  await page.reload();
  await expect(box).toHaveValue("mine");
});

for (const action of ["Accept", "Refuse", "Stop"]) {
  test(`${action} while sending returned text leaves the previous draft alone`, async ({
    page,
  }) => {
    const box = page.locator("[data-composer]");
    await page.goto(gallery + screen);
    await box.fill("mine");
    await page.goto(gallery + "?mode=deferred&unsent=returned" + screen);
    await expect(box).toHaveValue("returned");
    await box.press("Enter");
    await expect(box).toHaveValue("");
    await box.fill("next");
    if (action === "Stop") {
      await box.press("Escape");
      await expect(box).toHaveValue("Interrupted message\nnext");
    }
    const accept = page.getByRole("button", { name: "Accept message" });
    if (action === "Refuse")
      await page.getByRole("button", { name: "Refuse message" }).click();
    else await accept.click();
    await expect(box).not.toHaveAttribute("data-send-pending", "true");
    await expect(box).toHaveValue(
      action === "Refuse"
        ? "returned\nnext"
        : action === "Stop"
          ? "Interrupted message\nnext"
          : "next",
    );
    await box.press("Enter");
    await accept.click();
    await expect(box).not.toHaveAttribute("data-send-pending", "true");
    await expect(box).toHaveValue("");
    await box.press("ArrowUp");
    await expect(box).toHaveValue("");
    await page.goto(gallery + screen);
    await expect(box).toHaveValue("mine");
  });
}

test("a return arriving while sending follows the sent text on failure", async ({
  page,
}) => {
  await page.goto(gallery + "?mode=deferred" + screen);
  const box = page.locator("[data-composer]");
  await box.fill("first");
  await box.press("Enter");
  await page.getByRole("button", { name: "Return message" }).click();
  await expect(box).toHaveValue("returned");
  await page.getByRole("button", { name: "Refuse message" }).click();
  await expect(box).toHaveValue("first\nreturned");
  await page.goto(gallery + screen);
  await expect(box).toHaveValue("");
});

test("a finding suggestion is saved only after editing", async ({ page }) => {
  const box = page.locator("[data-composer]");
  await page.goto(gallery + "?preset=first" + screen);
  await expect(box).toHaveValue("first");
  await page.goto(gallery + "?preset=second" + screen);
  await expect(box).toHaveValue("second");
  await page.goto(gallery + screen);
  await expect(box).toHaveValue("");
  await page.goto(gallery + "?preset=third" + screen);
  await expect(box).toHaveValue("third");
  await box.fill("mine");
  await page.goto(gallery + "?preset=another" + screen);
  await expect(box).toHaveValue("mine");
});

test("sending B after a return removes B across switches and reloads", async ({
  page,
}) => {
  await page.clock.install({ time: 1000 });
  await page.goto(gallery + "?mode=return" + screen);
  await page.clock.pauseAt(60000);
  const box = page.locator("[data-composer]");
  await box.fill("B");
  await page.clock.runFor(250);
  const stored = () =>
    page.evaluate(() => localStorage.getItem("dsp.composer-drafts"));
  expect(await stored()).toContain('"text":"B"');
  await page.getByRole("button", { name: "Return message" }).click();
  await expect(box).toHaveValue("B");
  await box.press("Enter");
  await expect(box).not.toHaveAttribute("data-send-pending", "true");
  await expect(box).toHaveValue("");
  expect(await stored()).toBeNull();
  await page.clock.resume();
  await page.getByText("Session B").click();
  await box.fill("other");
  await page.getByText("Session A").click();
  await expect(box).toHaveValue("");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("");
  await page.reload();
  await expect(box).toHaveValue("");
  await box.press("ArrowUp");
  await expect(box).toHaveValue("Summarize the changes.");
  await page.getByText("Session B").click();
  await expect(box).toHaveValue("other");
});
