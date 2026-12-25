import { expect, test, type Page } from "@playwright/test";
const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const url = `http://127.0.0.1:${port}/gallery.html#chat-tools`;
const box = (page: Page) => page.locator("[data-composer]");
const badge = (page: Page) =>
  page.getByRole("button", { name: /^Stashed prompts/ });
async function open(page: Page) {
  await page.goto(url);
  await expect(box(page)).toBeVisible();
  await expect(
    page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
  ).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}
async function stash(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press("ControlOrMeta+s");
  await expect(box(page)).toHaveValue("");
}
for (const theme of ["dark", "light"] as const)
  for (const width of [1440, 390]) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      test("stash and send setting", async ({ page }) => {
        await open(page);
        const shot = (state: string) =>
          expect(page).toHaveScreenshot(`stash-${state}-${theme}-${width}.png`);
        await shot("setting");
        await box(page).press("ControlOrMeta+s");
        await expect(page.getByText(/Nothing stashed/)).toBeVisible();
        await shot("empty");
        await page.keyboard.press("Escape");
        await stash(page, "Review the changes");
        await shot("one");
        await stash(page, "Read the notes");
        await stash(page, "Long draft ".repeat(60));
        await badge(page).click();
        await expect(
          page.getByRole("button", { name: /Restore stashed/ }),
        ).toHaveCount(3);
        await shot("many-long");
      });
      test("find states", async ({ page }) => {
        await open(page);
        await box(page).press("ControlOrMeta+f");
        const find = page.getByLabel("Find in chat", { exact: true });
        for (const [state, query, count] of [
          ["empty", "", ""],
          ["none", "missing", "0 of 0"],
          ["one", "Summarize", "1 of 1"],
          ["many", "the", "1 of 3"],
          ["long", "word ".repeat(60), "0 of 0"],
        ]) {
          await find.fill(query);
          if (count)
            await expect(page.getByText(count, { exact: true })).toBeVisible();
          await expect(page).toHaveScreenshot(
            `find-${state}-${theme}-${width}.png`,
          );
        }
      });
    });
  }
test("the last deletion closes the menu in both tabs without losing a concurrent stash", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await Promise.all([stash(page, "one"), stash(other, "two")]);
  for (const tab of [page, other]) await expect(badge(tab)).toContainText("2");
  await badge(page).click();
  await page
    .getByRole("button", { name: /Delete stashed/ })
    .first()
    .click();
  await expect(badge(other)).toContainText("1");
  await badge(other).click();
  await other.getByRole("button", { name: /Delete stashed/ }).click();
  for (const tab of [page, other]) {
    await expect(badge(tab)).toHaveCount(0);
    await expect(
      tab.getByRole("button", { name: /Restore stashed/ }),
    ).toHaveCount(0);
  }
});
test("restore appends to a draft and removes the entry", async ({ page }) => {
  await open(page);
  await stash(page, "saved");
  await box(page).fill("mine ");
  await badge(page).click();
  await page.getByRole("button", { name: /Restore stashed/ }).click();
  await expect(box(page)).toHaveValue("mine\n\nsaved");
  await expect(badge(page)).toHaveCount(0);
});
test("find wraps, highlights and counts incoming text", async ({ page }) => {
  await open(page);
  await box(page).press("ControlOrMeta+f");
  const find = page.getByLabel("Find in chat", { exact: true });
  await find.fill("the");
  await find.press("Shift+Enter");
  await expect(page.getByText("3 of 3")).toBeVisible();
  await find.press("Enter");
  await expect(page.getByText("1 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Stream reply" }).click();
  await expect(page.getByText("1 of 4")).toBeVisible();
  expect(await page.evaluate(() => CSS.highlights.has("chat-current"))).toBe(
    true,
  );
  await find.press("Escape");
  await expect(find).toHaveCount(0);
});
test("typing and paste append outside fields, buttons retain focus", async ({
  page,
}) => {
  await open(page);
  await page.keyboard.press("n");
  await expect(box(page)).toHaveValue("n");
  await box(page).evaluate((el) => el.blur());
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "otes");
    document.body.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(box(page)).toHaveValue("notes");
  await page.getByRole("button", { name: "Return message" }).press("b");
  await expect(box(page)).toHaveValue("notes");
});
test("Chat shortcuts follow the current send key", async ({ page }) => {
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const keys = (label: string) =>
    dialog.getByRole("listitem").filter({ hasText: label }).locator("kbd");
  const mod = /^(Ctrl|⌘)$/;
  for (const option of [null, "Always", "for multiple lines"]) {
    if (option) {
      await page.getByRole("combobox", { name: "Send key" }).click();
      await page.getByRole("option", { name: option }).click();
    }
    await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
    await expect(dialog.locator("h3")).toHaveText([
      "Global",
      "Chat",
      "Board",
      "Inbox",
    ]);
    await expect(keys("Find in chat")).toHaveText([mod, "F"]);
    await expect(keys("Stash draft")).toHaveText([mod, "S"]);
    if (option === "for multiple lines") {
      await expect(keys("Send one line")).toHaveText(["Enter"]);
      await expect(keys("Send multiple lines")).toHaveText([mod, "Enter"]);
    } else {
      await expect(keys("Send message")).toHaveText(
        option ? [mod, "Enter"] : ["Enter"],
      );
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  }
});

test("the last Inbox shortcut scrolls into view on a phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await open(page);
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const scroller = dialog.locator(".overflow-y-auto");
  expect(
    await scroller.evaluate((el) => el.scrollHeight > el.clientHeight),
  ).toBe(true);
  const last = dialog.getByRole("listitem").last();
  await expect(last).not.toBeInViewport({ ratio: 1 });
  await scroller.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(last).toContainText("Restore");
  await expect(last).toBeVisible();
  await expect(last).toBeInViewport({ ratio: 1 });
});

test("send key changes apply in the same and another tab", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await Promise.all([open(page), open(other)]);
  await page.getByRole("combobox", { name: "Send key" }).click();
  await page.getByRole("option", { name: /Always/ }).click();
  for (const tab of [page, other]) {
    await expect(box(tab)).toHaveAttribute("data-send-key", "mod-enter");
    await box(tab).fill("draft");
    await box(tab).press("Enter");
    await expect(box(tab)).toHaveValue("draft\n");
    await box(tab).press("ControlOrMeta+Enter");
    await expect(box(tab)).toHaveValue("");
  }
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`Chat feedback ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      test("New chat shortcut and send key choices", async ({ page }) => {
        await open(page);
        await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
        await expect(page.getByRole("dialog")).toContainText("New chat");
        await expect(page).toHaveScreenshot(
          `chat-shortcuts-${theme}-${width}.png`,
        );
        await page.keyboard.press("Escape");
        await page.getByRole("combobox", { name: "Send key" }).click();
        await expect(page.getByRole("option")).toHaveCount(3);
        await expect(page).toHaveScreenshot(
          `send-choices-${theme}-${width}.png`,
        );
      });
      test("file omitted and storage unavailable", async ({ page }) => {
        await open(page);
        await page.locator("input[type=file]").setInputFiles({
          name: "large.txt",
          mimeType: "text/plain",
          buffer: Buffer.alloc(2025001, 65),
        });
        await expect(
          page.getByRole("button", { name: "Remove large.txt" }),
        ).toBeVisible();
        await stash(page, "Check the file");
        await expect(page.getByRole("alert")).toContainText("large.txt");
        await expect(page).toHaveScreenshot(
          `stash-omitted-${theme}-${width}.png`,
        );
        await page.evaluate(() => {
          Object.defineProperty(window, "localStorage", {
            get() {
              throw new DOMException("Blocked", "SecurityError");
            },
          });
        });
        await box(page).fill("Keep this draft");
        await box(page).press("ControlOrMeta+s");
        await expect(page.getByRole("alert")).toContainText("unchanged");
        await expect(box(page)).toHaveValue("Keep this draft");
        await expect(page).toHaveScreenshot(
          `stash-blocked-${theme}-${width}.png`,
        );
      });
    });
  }
}

test("fields, links, terminal, request and menu own typing and paste", async ({
  page,
}) => {
  await open(page);
  for (const html of [
    "<input>",
    '<a href="#">link</a>',
    '<div role="menu"></div>',
    '<div role="dialog"></div>',
    '<div class="xterm"></div>',
    "<div data-request-panel></div>",
  ]) {
    await page.evaluate((markup) => {
      const holder = document.createElement("div");
      holder.innerHTML = markup;
      holder.id = "guard";
      document.body.append(holder);
      const element = holder.querySelector<HTMLElement>("*");
      if (element) {
        element.tabIndex = 0;
        element.focus();
      }
    }, html);
    await page.keyboard.press("9");
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData("text/plain", "other");
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
      document.getElementById("guard")?.remove();
    });
    await expect(box(page)).toHaveValue("");
  }
});

test("IME confirmation does not submit a draft", async ({ page }) => {
  await open(page);
  await box(page).fill("確認");
  await box(page).dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(box(page)).toHaveValue("確認");
});

test("find stays with the browser while focus is beside a chat", async ({
  page,
}) => {
  await open(page);
  const sibling = page.getByRole("button", { name: "Stream reply" });
  await sibling.focus();
  expect(
    await sibling.evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent("keydown", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          key: "f",
        }),
      ),
    ),
  ).toBe(true);
  await expect(page.getByLabel("Find in chat")).toHaveCount(0);
});

async function pasteTooMuch(page: Page) {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement)
      document.activeElement.blur();
    const data = new DataTransfer();
    data.setData("text/plain", "x".repeat(20001));
    document.body.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: data,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await expect(page.getByRole("alert")).toContainText("too long");
}

test("stashing a recalled prompt clears an oversized paste warning", async ({
  page,
}) => {
  await open(page);
  await box(page).press("ArrowUp");
  await expect(box(page)).not.toHaveValue("");
  await pasteTooMuch(page);
  await box(page).press("ControlOrMeta+s");
  await expect(box(page)).toHaveValue("");
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an oversized paste from outside the answer box explains the refusal", async ({
  page,
}) => {
  await page.goto(url.replace("#chat-tools", "#session-switch"));
  await expect(page.locator("[data-request-panel]")).toBeVisible();
  await pasteTooMuch(page);
  await expect(box(page)).toHaveValue("");
});
