import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PANEL_MIN_WIDTH_PX } from "../../src/shared/side-panel-width.js";
import { mockAccounts } from "./accounts-fixture.js";
import {
  DETAIL_URL,
  ITEMS,
  FINDINGS,
  LIST_URL,
  THIRTY,
  finishedWith,
  holdOpen,
  RUNNING,
  now,
  stubPullRequests,
} from "./pull-requests-fixture.js";

async function footerSettled(page: Page, accounts: Promise<unknown>) {
  await accounts;
  const footer = page.locator('[data-slot="sidebar-footer"]');
  await expect(footer).toBeVisible();
  await expect(
    footer.getByText(/Disconnected, reconnecting|Syncing…/),
  ).toHaveCount(0);
  await expect(page.getByText("Disconnected, reconnecting")).toHaveCount(0);
}

async function expectPageFits(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

async function expectReadableFindings(detail: Locator) {
  const messages = detail.locator(
    'section [data-slot="card"] > span:last-child',
  );
  await expect(messages).toHaveCount(RUNNING.runs[0].findings.length);
  for (const message of await messages.all()) {
    await expect(message).toBeVisible();
    const readable = await message.evaluate((element) => {
      const text = element.firstChild;
      if (!(text instanceof Text) || text.length < 20) return false;
      const prefix = document.createRange();
      prefix.setStart(text, 0);
      prefix.setEnd(text, 20);
      const box = element.getBoundingClientRect();
      const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
      return (
        box.height > lineHeight &&
        box.height <= 3 * lineHeight &&
        Array.from(prefix.getClientRects()).every(
          (rect) => rect.right <= box.right && rect.bottom <= box.bottom,
        )
      );
    });
    expect(readable, (await message.textContent()) ?? "").toBe(true);
  }
}

async function expectLampAligned(chat: Locator, width: number) {
  const composer = chat.locator("textarea[data-composer]").locator("..");
  const attach = composer.getByRole("button", { name: "Attach files" });
  const dot = composer.getByTestId("session-lamp").locator("span.rounded-full");
  await expect(dot).toBeVisible();
  const button = await attach.boundingBox();
  const lamp = await dot.boundingBox();
  if (!button || !lamp)
    throw new Error("The composer controls are not visible.");
  console.log(`${width} px, attach top ${button.y} px, dot top ${lamp.y} px`);
  expect(
    Math.abs(button.y + button.height / 2 - (lamp.y + lamp.height / 2)),
  ).toBeLessThanOrEqual(4);
}

async function expectChatControls(chat: Locator) {
  const header = chat
    .getByText("Review chat", { exact: true })
    .locator("../..");
  await expect(header.getByText("Working", { exact: true })).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Stop session" }),
  ).toBeVisible();
  await expect(
    header.getByRole("button", { name: "Close the chat" }),
  ).toBeVisible();
  const clear = header.getByRole("button", { name: "Clear context" });
  await expect(clear).toBeVisible();
  await expect(clear.getByText("Clear context")).toBeHidden();
  const aligned = await header.evaluate((row) => {
    const middle = row.getBoundingClientRect().top + row.clientHeight / 2;
    return Array.from(
      row.querySelectorAll("button, span[title], div > span:first-child"),
    ).every((node) => {
      const box = node.getBoundingClientRect();
      return box.top <= middle && box.bottom >= middle;
    });
  });
  expect(aligned).toBe(true);
  const composer = chat.locator("textarea[data-composer]").locator("..");
  await expect(composer).toBeVisible();
  for (const group of [header, composer]) {
    const buttons = group.locator("button:visible");
    const fits = await buttons.evaluateAll((nodes) => {
      const boxes = nodes.map((node) => node.getBoundingClientRect());
      return (
        boxes.length > 1 &&
        boxes.every((a, index) =>
          boxes
            .slice(index + 1)
            .every(
              (b) =>
                a.right <= b.left ||
                b.right <= a.left ||
                a.bottom <= b.top ||
                b.bottom <= a.top,
            ),
        )
      );
    });
    expect(fits).toBe(true);
  }
}

for (const width of [320, 390, 768, 900, 1000, 1024, 1100, 1180, 1280]) {
  const capture = width === 1024 || width === 1280;
  const themes =
    capture || width === 900
      ? (["light", "dark"] as const)
      : (["light"] as const);
  for (const theme of themes) {
    test.describe(`Review chat at ${width} px in ${theme} mode`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const state of ["open", "collapsed"]) {
        test(`List starts ${state}`, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript(
            ({ theme, state }) => {
              localStorage.setItem("dsp.theme", theme);
              localStorage.setItem(
                "dsp.pr.list.collapsed",
                String(state === "collapsed"),
              );
            },
            { theme, state },
          );
          await stubPullRequests(page, RUNNING, ITEMS);
          await mockAccounts(page, now);
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(DETAIL_URL);
          await expect(page.locator("div.z-9999")).toHaveCount(0);

          if (width < 1024) {
            await page.getByRole("button", { name: /^Chat, / }).click();
          }
          const list = page.locator("#pr-list");
          const chat = page.locator('aside[data-side-panel="inline"]');
          await expect(
            chat.getByText("I am checking the cap now."),
          ).toBeVisible();
          await page.mouse.move(0, 0);
          await page.evaluate(() => document.fonts.ready);

          if (width === 320 || width === 390 || width === 1024)
            await expectLampAligned(chat, width);

          /** The running review puts the test ID on the scroll area inside the detail root. */
          const detail = page.getByTestId("pr-detail").locator("..");
          await expect(detail).toHaveCount(1);
          const listWidth = (await list.count())
            ? ((await list.boundingBox())?.width ?? 0)
            : 0;
          const detailWidth = (await detail.boundingBox())?.width ?? 0;
          const chatWidth = (await chat.boundingBox())?.width ?? 0;
          const name = `pr-review-${width}-list-${state}-${theme}`;
          console.log(
            `${name} list ${listWidth} px, detail ${detailWidth} px, chat ${chatWidth} px`,
          );

          const dir = process.env.REVIEW_PACK_DIR;
          const captureSheet = width === 900 && state === "open";
          async function saveShot(filename: string) {
            if (!dir) return;
            await footerSettled(page, accounts);
            await page.screenshot({
              path: join(dir, filename + ".png"),
              animations: "disabled",
              caret: "hide",
            });
          }
          if (capture) await saveShot(name);
          if (captureSheet) await saveShot(`pr-review-900-chat-open-${theme}`);

          await expectPageFits(page);
          if (width >= 1024) {
            await expect(detail).toBeVisible();
            expect(listWidth).toBe(64);
            expect(detailWidth).toBeGreaterThanOrEqual(PANEL_MIN_WIDTH_PX);
            expect(chatWidth).toBeGreaterThanOrEqual(PANEL_MIN_WIDTH_PX);
            if (width === 1024) {
              expect([listWidth, detailWidth, chatWidth]).toEqual([
                64, 360, 360,
              ]);
              await expectReadableFindings(detail);
              await expectChatControls(chat);
            }
          } else {
            await expect(detail).toBeHidden();
            const sheet = await page.locator("#pr-sheet").boundingBox();
            expect(chatWidth).toBe(sheet?.width);
          }

          await chat.getByRole("button", { name: "Close the chat" }).click();
          await expect(chat).toBeHidden();
          await expect(detail).toBeVisible();
          await expectPageFits(page);
          if (captureSheet)
            await saveShot(`pr-review-900-chat-closed-${theme}`);
          if (width >= 1024) {
            await expect(page.locator("nav#pr-list")).toHaveCount(
              state === "collapsed" ? 1 : 0,
            );
            await expect(list).toBeVisible();
          }
          if (width === 1180 && state === "open") {
            await page.getByRole("button", { name: /^Chat, / }).click();
            await page
              .getByRole("button", { name: "Show the pull request list" })
              .click();
            await expect(chat).toBeHidden();
            await expect(page.locator("div#pr-list")).toBeVisible();
          }
        });
      }
    });
  }
}

for (const width of [320, 390, 1024, 1180]) {
  test(`Close the chat and read a long finding at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const row = { ...ITEMS[0], title: ITEMS[0].title.repeat(12) };
    const session = finishedWith({
      findings: [
        { ...FINDINGS[0], comment: FINDINGS[0].comment.repeat(10) },
        ...FINDINGS.slice(1),
      ],
    });
    await stubPullRequests(
      page,
      session,
      width === 1180 ? [row, ...THIRTY] : [row],
    );
    await page.goto(DETAIL_URL);
    const detail = page.getByTestId("pr-detail");
    await detail.getByRole("button", { name: /^Chat, / }).click();
    const chat = page.locator('aside[data-side-panel="inline"]');
    await expect(chat).toBeVisible();
    if (width >= 1024) {
      await expect(page.locator("nav#pr-list")).toBeVisible();
      expect((await detail.boundingBox())?.width).toBeGreaterThanOrEqual(
        PANEL_MIN_WIDTH_PX,
      );
    } else {
      await expect(detail).toBeHidden();
    }
    await chat.getByRole("button", { name: "Close the chat" }).click();
    await expect(detail).toBeVisible();
    await expect(detail).toContainText(FINDINGS[0].comment);
  });
}

for (const state of ["loading", "empty", "error"]) {
  test(`List state at 1024 px is ${state}`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 900 });
    await stubPullRequests(page, null, []);
    if (state === "loading")
      await page.route((url) => url.pathname === "/api/pr-reviews", holdOpen);
    if (state === "error")
      await page.route("**/api/github/repos", (route) =>
        route.fulfill({ status: 503, json: { error: "unreachable" } }),
      );
    await page.goto(LIST_URL);
    const content =
      state === "loading"
        ? page.getByTestId("pr-list-skeleton")
        : page.getByText(
            state === "empty"
              ? "No open pull requests"
              : "Couldn't load pull requests",
          );
    await expect(content).toBeVisible();
    await expect(page.locator("nav#pr-list")).toHaveCount(0);
  });
}
