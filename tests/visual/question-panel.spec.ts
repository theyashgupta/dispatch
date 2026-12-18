import { expect, test, type Page } from "@playwright/test";
import { mockAccounts } from "./accounts-fixture.js";
import { holdOpen } from "./pull-requests-fixture.js";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const CARD_ID = "v-prog";

const SINGLE = {
  question: "Which database should the cache use?",
  header: "Database",
  options: ["Postgres", "SQLite"],
  descriptions: [
    "The shared server the app already uses",
    "A local file beside the worktree, no server to run",
  ],
  multiSelect: false,
};

const MULTI = {
  question: "Which checks should run before the merge?",
  header: "Checks",
  options: ["Lint", "Unit tests", "Visual suite"],
  descriptions: [
    "Format, oxlint and ESLint",
    "The node:test pass",
    "Playwright screenshots in both themes",
  ],
  multiSelect: true,
};

/**
 * Turn the seeded card into a tmux card that waits at a question held for the chat.
 *
 * @remarks The state is needs_input so the web polls the stream status of a terminal card.
 */
async function heldQuestionRoutes(page: Page, question: object) {
  await page.route(
    (url) => url.pathname === "/api/stream",
    holdOpen,
  );
  await page.route(
    (url) => url.pathname === "/api/board",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as {
        cards: Record<string, unknown>[];
      };
      await route.fulfill({
        response,
        json: {
          ...body,
          cards: body.cards.map((c) =>
            c.id === CARD_ID
              ? {
                  ...c,
                  tmuxSession: "dsp-VIS-102",
                  sessionLost: false,
                  state: "needs_input",
                  column: "needs_input",
                }
              : c,
          ),
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === `/api/sessions/${CARD_ID}/stream`,
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: "running",
          queued: 0,
          terminal: true,
          notice: null,
          requests: [
            {
              id: "hook:toolu_visual_1",
              kind: "question",
              toolName: "AskUserQuestion",
              summary: "Question",
              input: "",
              questions: [question],
              canAllowSession: false,
              toolUseId: "toolu_visual_1",
              at: "2026-10-01T11:59:00.000Z",
            },
          ],
        },
      }),
  );
}

const cases = [
  { name: "single", question: SINGLE },
  { name: "multi", question: MULTI },
];

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test.describe(`question panel ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const c of cases) {
        test(c.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript((value) => {
            localStorage.setItem("dsp.theme", value);
          }, theme);
          await mockAccounts(page, now);
          await heldQuestionRoutes(page, c.question);
          await page.route("**/api/**", (route) =>
            route.request().method() === "GET"
              ? route.fallback()
              : route.abort(),
          );
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(`${seeded}/?card=${CARD_ID}#/boards/LOCAL`);
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          const panel = page.getByRole("region", {
            name: "Claude asks a question",
          });
          await expect(panel).toBeVisible();
          const answer = page.getByRole("button", {
            name: "Answer in terminal",
          });
          await expect(answer).toBeVisible();
          const composer = page.getByRole("textbox").last();
          await expect(composer).toBeVisible();
          await accounts;
          if (width > 390) {
            await expect(
              page.getByRole("button", { name: /^Claude account/ }),
            ).toBeVisible();
            await expect(
              page.locator('[data-slot="sidebar-footer"] [role="status"]'),
            ).toBeEmpty();
          }
          const panelBox = await panel.boundingBox();
          const composerBox = await composer.boundingBox();
          expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(
            composerBox!.y,
          );
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `question-panel-${c.name}-${theme}-${width}.png`,
            {
              mask: [
                page.locator("iframe"),
                page.getByRole("button", { name: /^Claude account/ }),
                page.locator('[role="status"][aria-live="polite"]'),
              ],
            },
          );
        });
      }
    });
  }
}
