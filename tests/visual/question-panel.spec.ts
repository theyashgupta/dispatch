import { expect, test, type Page } from "@playwright/test";
import { patchBoardRoute } from "./board-route.js";
import { permissionOptions } from "../../src/server/modules/providers/index.js";
import type { StreamRequest } from "../../src/shared/stream-session.js";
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

const COMMAND =
  "git diff " +
  Array.from(
    { length: 520 },
    (_, i) => `packages/dashboard/src/widgets/summary-${String(i)}.ts`,
  ).join(" ");
const DENIAL = "Keep the local changes and inspect the diff first.";

function questionRequest(question: typeof SINGLE): StreamRequest {
  return {
    id: "hook:toolu_visual_1",
    kind: "question",
    toolName: "AskUserQuestion",
    summary: "Question",
    input: "",
    questions: [question],
    canAllowSession: false,
    toolUseId: "toolu_visual_1",
    at: "2026-10-01T11:59:00.000Z",
  };
}

function permissionRequest(terminal: boolean): StreamRequest {
  return {
    id: "hook:p-10-1000",
    kind: "permission",
    toolName: "Bash",
    agent: "Assistant",
    summary: "Inspect changes to the dashboard widgets",
    folder: "/home/user/projects/dashboard",
    account: "Work",
    input: terminal ? "git diff" : COMMAND,
    canAllowSession: false,
    options: terminal
      ? []
      : permissionOptions({
          source: "hook",
          canAllowSession: false,
          tooLong: false,
        }),
    at: "2026-10-01T11:59:00.000Z",
  };
}

/** A closed request lives in the transcript while an open one comes from the status poll. */
async function panelRoutes(page: Page, request: StreamRequest | null) {
  if (request === null) {
    await page.route(
      (url) => url.pathname === `/api/sessions/${CARD_ID}/transcript`,
      (route) =>
        route.fulfill({
          json: {
            found: true,
            sessionId: "22222222-2222-4222-8222-222222222222",
            generation: "gen-denied",
            rev: 1,
            hasOlder: false,
            format: { unknownCount: 0 },
            events: [
              {
                id: "u1",
                seq: 1,
                type: "user",
                text: "Review the changes in the dashboard.",
              },
              {
                id: "t1",
                seq: 2,
                type: "tool",
                name: "Bash",
                summary: "git restore src/widgets",
                detail: { kind: "bash", command: "git restore src/widgets" },
                result: {
                  text: DENIAL,
                  isError: true,
                  truncated: false,
                  decision: "deny",
                },
              },
              { id: "end", seq: 3, type: "turn" },
            ],
          },
        }),
    );
    await page.route(
      (url) => url.pathname === `/api/sessions/${CARD_ID}/transcript/stream`,
      () => undefined,
    );
  }
  await page.route((url) => url.pathname === "/api/stream", holdOpen);

  await page.route(
    (url) => url.pathname === "/api/board",
    (route) =>
      patchBoardRoute(route, (body: { cards: Record<string, unknown>[] }) => ({
        ...body,
        cards: body.cards.map((c) =>
          c.id === CARD_ID
            ? {
                ...c,
                tmuxSession: "dsp-VIS-102",
                sessionLost: false,
                state: request === null ? "working" : "needs_input",
                column: request === null ? "in_progress" : "needs_input",
              }
            : c,
        ),
      })),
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
          requests: request === null ? [] : [request],
        },
      }),
  );
}

/**
 * Wait until the sidebar footer is one row before a screenshot.
 *
 * @remarks The status line shows "Disconnected, reconnecting" for a short window after load, which makes the footer one row taller. The chip is only in the layout above 390.
 */
async function footerSettled(
  page: Page,
  accounts: Promise<unknown>,
  width: number,
) {
  await accounts;
  if (width <= 390) return;
  await expect(
    page.getByRole("button", { name: /^Claude account/ }),
  ).toBeVisible();
  await expect(
    page.locator('[data-slot="sidebar-footer"] [role="status"]'),
  ).toBeEmpty();
}

const cases = [
  { name: "single", request: questionRequest(SINGLE) },
  { name: "multi", request: questionRequest(MULTI) },
  { name: "permission-long", request: permissionRequest(false) },
  { name: "denied", request: null },
  { name: "terminal", request: permissionRequest(true) },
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
          await panelRoutes(page, c.request);
          await page.route("**/api/**", (route) =>
            route.request().method() === "GET"
              ? route.fallback()
              : route.abort(),
          );
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(`${seeded}/?card=${CARD_ID}#/boards/LOCAL`);
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          const panel = page.locator("[data-request-panel]");
          if (c.request === null) {
            const fold = page.getByRole("button", {
              name: "Worked",
              exact: true,
            });
            await expect(fold).toHaveAttribute("aria-expanded", "false");
            await expect(page.getByText(DENIAL)).toHaveCount(0);
            await fold.click();
            await expect(
              page.getByText("Denied", { exact: true }),
            ).toBeVisible();
            await expect(page.getByText(DENIAL)).toBeVisible();
            await expect(panel).toHaveCount(0);
          } else {
            await expect(panel).toBeVisible();
            await expect(panel).toHaveAccessibleName(
              c.request.kind === "question"
                ? "Claude asks a question"
                : "Assistant asks for permission",
            );
            const terminal = c.name === "terminal";
            await expect(
              panel.getByRole("button", {
                name: terminal ? "Open in terminal" : "Answer in terminal",
              }),
            ).toBeVisible();
            if (terminal) {
              await expect(
                panel.getByText(/Answer in the terminal\./),
              ).toBeVisible();
              await expect(panel.getByRole("button")).toHaveCount(1);
            }
            if (c.name === "permission-long") {
              const input = panel.locator("pre");
              await expect(input).toHaveJSProperty("textContent", COMMAND);
              expect(
                await input.evaluate((el) => el.scrollHeight > el.clientHeight),
              ).toBe(true);
              for (const option of c.request.options ?? [])
                await expect(
                  panel.getByRole("button", {
                    name: option.label,
                    exact: true,
                  }),
                ).toBeVisible();
            }
            expect(
              await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
            ).toBe(true);
            const composer = page.getByRole("textbox").last();
            await expect(composer).toBeVisible();
            const panelBox = await panel.boundingBox();
            const composerBox = await composer.boundingBox();
            expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(
              composerBox!.y,
            );
          }
          await footerSettled(page, accounts, width);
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
