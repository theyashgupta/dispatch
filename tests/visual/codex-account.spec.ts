import { expect, test, type Page } from "@playwright/test";
import type { CodexState } from "../../src/shared/codex-status.js";
import { mockAccounts } from "./accounts-fixture.js";
import { codexStatus, mockCodexStatus } from "./codex-fixture.js";

const url = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}/#/settings/accounts`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const STATES: CodexState[] = [
  "ready",
  "not-signed-in",
  "not-installed",
  "error",
];

const boot = async (page: Page, state: CodexState, theme: string) => {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.addInitScript((value) => {
    localStorage.setItem("dsp.theme", value);
  }, theme);
  await mockAccounts(page, now, 1);
  await mockCodexStatus(page, state);
  await page.goto(url);
  const card = page
    .locator('[data-slot="item"]')
    .filter({ hasText: "Recheck" });
  await expect(card).toBeVisible();
  return card;
};

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const state of STATES) {
        test(`codex card ${state}`, async ({ page }) => {
          const card = await boot(page, state, theme);
          await page.evaluate(() => document.fonts.ready);
          await expect(card).toHaveScreenshot(
            `codex-card-${state}-${theme}-${width}.png`,
          );
        });
      }
    });
  }
}

test("Recheck asks for a fresh status and shows the new state", async ({
  page,
}) => {
  const card = await boot(page, "not-signed-in", "dark");
  await expect(card).toContainText("Run codex login in a terminal");
  await page.unroute("**/api/codex/status*");
  let refreshed = false;
  await page.route("**/api/codex/status*", (route) => {
    refreshed ||=
      new URL(route.request().url()).searchParams.get("refresh") === "1";
    return route.fulfill({ json: codexStatus("ready") });
  });
  await card.getByRole("button", { name: "Recheck" }).click();
  await expect(card).toContainText("ya***@example.com · Pro Lite");
  await expect(card).toContainText("3 models available");
  expect(refreshed).toBe(true);
});

test("the card has no sign in and no sign out button", async ({ page }) => {
  const card = await boot(page, "not-signed-in", "dark");
  await expect(
    card.getByRole("button", { name: /sign (in|out)/i }),
  ).toHaveCount(0);
});
