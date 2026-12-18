import { expect, test, type Page } from "@playwright/test";
import type { StreamRequest } from "../../src/shared/stream-session.js";
import type {
  ChatEvent,
  SubagentState,
  TranscriptPage,
} from "../../src/shared/transcript-events.js";
import { mockAccounts } from "./accounts-fixture.js";
import {
  DETAIL_URL,
  ITEMS,
  REVIEW_TRANSCRIPT,
  RUNNING,
  holdOpen,
  now,
  seeded,
  stubPullRequests,
} from "./pull-requests-fixture.js";

const CARD_ID = "v-prog";
const longName =
  "Review the retry logic for simultaneous refresh requests across all dashboard widgets and background workers";
const names = [
  "Check retry limits",
  "Review test coverage",
  "Inspect error handling",
  "Trace refresh requests",
  "Read the migration",
  "Check timeouts",
  "Verify cache keys",
  "Inspect logging",
  "Check permissions",
  "Read the release notes",
  "Compare API responses",
  "Review the schema",
];
/** At 1024px the PR page squeezes its detail column and breaks words independently of the strip. */
const cases = [
  { name: "closed-1", count: 1 },
  { name: "closed-3", count: 3 },
  { name: "open-3", count: 3 },
  { name: "open-12", count: 12 },
  { name: "all-ended", count: 3 },
  { name: "question-agents", count: 2 },
  { name: "pr-review", count: 2 },
] as const;
type Scenario = (typeof cases)[number];

function iso(secondsAgo: number) {
  return new Date(now - secondsAgo * 1000).toISOString();
}

function transcript(scenario: Scenario, width: number): TranscriptPage {
  const review = scenario.name === "pr-review";
  const ended = scenario.name === "all-ended";
  const mixed = scenario.name === "open-3" || ended;
  const long = width === 320 || scenario.name === "open-12";
  const calls = Array.from({ length: scenario.count }, (_, i): ChatEvent => {
    const state: SubagentState =
      mixed && i === 2
        ? "failed"
        : ended || (mixed && i === 1)
          ? "done"
          : "running";
    const description = long && i === 0 ? longName : names[i];
    const endedAt = state === "running" ? undefined : iso(i + 1);
    const id = "agent-" + String(i + 1);
    return {
      id,
      seq: i + 2,
      type: "tool",
      name: "Agent",
      summary: description,
      at: iso(42 - i),
      detail: {
        kind: "task",
        description,
        prompt: description + " and summarize the findings.",
        agent: { id, state, endedAt },
      },
      result:
        endedAt === undefined
          ? undefined
          : {
              at: endedAt,
              text:
                state === "failed"
                  ? "The test runner exited early."
                  : "All retry paths are covered.",
              isError: state === "failed",
              truncated: false,
            },
    };
  });
  return {
    found: true,
    sessionId: review
      ? REVIEW_TRANSCRIPT.sessionId
      : "22222222-2222-4222-8222-222222222222",
    generation: "gen-agents",
    rev: calls.length + 1,
    hasOlder: false,
    format: { unknownCount: 0 },
    events: [
      {
        id: "u1",
        seq: 1,
        type: "user",
        text: review
          ? "Review the retry changes in this pull request."
          : "Review the changes in the dashboard.",
        at: iso(60),
      },
      ...calls,
    ],
  };
}

function question(): StreamRequest {
  return {
    id: "hook:toolu_visual_1",
    kind: "question",
    toolName: "AskUserQuestion",
    summary: "Question",
    input: "",
    questions: [
      {
        question: "Which database should the cache use?",
        header: "Database",
        options: ["Postgres", "SQLite"],
        multiSelect: false,
      },
    ],
    canAllowSession: false,
    toolUseId: "toolu_visual_1",
    at: iso(10),
  };
}

async function panelRoutes(page: Page, scenario: Scenario, width: number) {
  const data = transcript(scenario, width);
  if (scenario.name === "pr-review") {
    await stubPullRequests(page, RUNNING, ITEMS);
    await page.route(
      (url) => url.pathname === "/api/pr-reviews/" + RUNNING.id + "/transcript",
      (route) => route.fulfill({ json: data }),
    );
    return;
  }
  const request = scenario.name === "question-agents" ? question() : null;
  await page.route(
    (url) => url.pathname === `/api/sessions/${CARD_ID}/transcript`,
    (route) => route.fulfill({ json: data }),
  );
  await page.route(
    (url) => url.pathname === `/api/sessions/${CARD_ID}/transcript/stream`,
    holdOpen,
  );
  await page.route((url) => url.pathname === "/api/stream", holdOpen);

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
                  state: request === null ? "working" : "needs_input",
                  column: request === null ? "in_progress" : "needs_input",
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
          requests: request === null ? [] : [request],
        },
      }),
  );
}

async function footerSettled(
  page: Page,
  accounts: Promise<unknown>,
  width: number,
  review: boolean,
) {
  await accounts;
  const footer = page.locator('[data-slot="sidebar-footer"]');
  await expect(
    footer.getByText(/Disconnected, reconnecting|Syncing…/),
  ).toHaveCount(0);
  if (width <= 390) return;
  if (review) {
    await expect(footer).toBeVisible();
    return;
  }
  await expect(
    page.getByRole("button", { name: /^Claude account/ }),
  ).toBeVisible();
  await expect(
    page.locator('[data-slot="sidebar-footer"] [role="status"]'),
  ).toBeEmpty();
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [320, 390, 1024, 1440]) {
    test.describe(`subagent strip ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const scenario of cases) {
        if (width === 320 && scenario.name !== "open-3") continue;
        if (width === 1024 && scenario.name === "pr-review") continue;
        test(scenario.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript(
            (value) => localStorage.setItem("dsp.theme", value),
            theme,
          );
          await panelRoutes(page, scenario, width);
          await mockAccounts(page, now);
          await page.route("**/api/**", (route) =>
            route.request().method() === "GET"
              ? route.fallback()
              : route.abort(),
          );
          const accounts = page.waitForResponse("**/api/accounts");
          const review = scenario.name === "pr-review";
          await page.goto(
            review ? DETAIL_URL : `${seeded}/?card=${CARD_ID}#/boards/LOCAL`,
          );
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          if (review) {
            const toggle = page
              .getByRole("button", { name: /^Chat, / })
              .locator("visible=true");
            if ((await toggle.getAttribute("aria-expanded")) !== "true")
              await toggle.click();
          }
          const count = String(scenario.count);
          const label =
            scenario.name === "all-ended"
              ? "3 subagents · 2 done · 1 failed"
              : scenario.name === "open-3"
                ? "3 subagents · 1 working · 1 done · 1 failed"
                : scenario.count === 1
                  ? "1 subagent · 1 working"
                  : count + " subagents · " + count + " working";
          const trigger = page
            .getByRole("button", { name: label, exact: true })
            .filter({ has: page.locator('[aria-live="polite"]') });
          await expect(trigger).toBeVisible();
          await expect(trigger).toHaveAttribute("aria-expanded", "false");
          if (scenario.name === "question-agents")
            await expect(page.locator("[data-request-panel]")).toBeVisible();
          if (scenario.name === "open-3" || scenario.name === "open-12") {
            await trigger.click();
            await expect(trigger).toHaveAttribute("aria-expanded", "true");
            const list = page.locator(
              '[id="' + (await trigger.getAttribute("aria-controls")) + '"]',
            );
            await expect(list.getByRole("button")).toHaveCount(scenario.count);
            if (scenario.name === "open-3") {
              for (const state of ["working", "done", "failed"])
                await expect(
                  list.getByText(state, { exact: true }),
                ).toBeVisible();
              const first = list.getByRole("button").first();
              await first.click();
              await expect(first).toHaveAttribute("aria-expanded", "true");
              await expect(
                list.getByText("Prompt", { exact: true }),
              ).toBeVisible();
            } else {
              await expect(
                list.getByText("6 more", { exact: true }),
              ).toBeVisible();
              expect(
                await list
                  .locator(".overflow-y-auto")
                  .evaluate((el) => el.scrollHeight > el.clientHeight),
              ).toBe(true);
            }
            if (width === 320 || scenario.name === "open-12")
              await expect(
                list.getByRole("button", { name: longName }),
              ).toBeVisible();
            expect(
              await list.evaluate((el) => el.scrollWidth <= el.clientWidth),
            ).toBe(true);
          }
          await page.mouse.move(0, 0);
          await footerSettled(page, accounts, width, review);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `subagent-strip-${scenario.name}-${theme}-${width}.png`,
          );
        });
      }
    });
  }
}
