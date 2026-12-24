import { expect, test, type Page } from "@playwright/test";
import type { Card } from "../../src/shared/types.js";
import { patchBoardRoute } from "./board-route.js";

const base = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const cardId = "v-prog";
const start = { name: "Start another session", exact: true };

async function openBoard(page: Page, lost: boolean) {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => localStorage.setItem("dsp.theme", "dark"));
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.pathname === "/api/board",
    (route) =>
      patchBoardRoute(route, (body: { cards: Card[] }) => ({
        ...body,
        cards: body.cards.map((card) =>
          card.id === cardId
            ? {
                ...card,
                state: "released",
                sessionLost: lost,
                tmuxSession: lost ? undefined : "terminal",
                claudeSessionId: undefined,
                sessionSummaries: card.sessionSummaries?.map((session) => ({
                  ...session,
                  lost,
                  state: "released",
                })),
              }
            : card,
        ),
      })),
  );
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(`${base}/#/boards/LOCAL`);
  await accounts;
  const card = page.locator(`#board-card-${cardId}`);
  await expect(card).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await page.evaluate(() => document.fonts.ready);
  return card;
}

for (const width of [1440, 390]) {
  test.describe(`parked without a conversation dark ${width}`, () => {
    test.use({ colorScheme: "dark", viewport: { width, height: 900 } });

    test("lost terminal on the board", async ({ page }) => {
      const card = await openBoard(page, true);
      await expect(card.getByRole("button", start)).toBeVisible();
      await expect(card).toHaveScreenshot(`parked-lost-card-dark-${width}.png`);
    });

    test("live terminal in the detail panel", async ({ page }) => {
      const card = await openBoard(page, false);
      await card.getByText("In progress ticket with a session").click();
      const notice = page.getByRole("status", {
        name: "No saved conversation",
      });
      const panel = page
        .locator("aside[data-side-panel]")
        .filter({ has: notice });
      await expect(notice.getByRole("button", start)).toBeVisible();
      await expect(panel.getByRole("button", start)).toHaveCount(1);
      await expect(panel.getByText("Switch to chat view")).toHaveCount(0);
      await expect(
        panel.getByText("Want me to open a pull request?"),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(panel).toHaveScreenshot(
        `parked-no-conversation-dark-${width}.png`,
        {
          mask: [panel.getByRole("button", { name: /^Claude account/ })],
        },
      );
    });
  });
}
