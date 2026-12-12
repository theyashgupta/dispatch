import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ChatDetail, ChatSummary } from "../../src/shared/chats.js";
import type { SessionModelState } from "../../src/shared/session-model.js";
import { settingsModelOptions } from "../../src/shared/session-model.js";
import type { StreamStatus } from "../../src/shared/stream-session.js";
import { createTranscriptMapper } from "../../src/server/services/domain/transcript-events.js";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const at = (minutesAgo: number) =>
  new Date(now - minutesAgo * 60_000).toISOString();

const CHAT_ID = "33333333-3333-4333-8333-333333333333";
const FOLDER = "/Users/visual/code/app";
const WIDTHS = [320, 390, 1024, 1440];

const CHATS: ChatSummary[] = [
  {
    id: CHAT_ID,
    title: "The share link expiry test fails on main",
    folder: FOLDER,
    scratch: false,
    state: "permission_prompt",
    lastMessageAt: at(1),
  },
  {
    id: "44444444-4444-4444-8444-444444444444",
    title: "Explain the retry policy of the sync worker",
    folder: "/Users/visual/.dispatch/chats/44444444",
    scratch: true,
    state: "working",
    lastMessageAt: at(20),
  },
  {
    id: "55555555-5555-4555-8555-555555555555",
    title: "Draft the release notes for the export fix",
    folder: "/Users/visual/.dispatch/chats/55555555",
    scratch: true,
    state: "idle",
    lastMessageAt: at(60 * 26),
  },
];

const DETAIL: ChatDetail = {
  ...CHATS[0],
  permissionMode: "ask",
  turnLost: false,
  cost: 0.42,
  createdAt: at(60),
  updatedAt: at(1),
};

const STATUS: StreamStatus = {
  alive: true,
  turn: "running",
  queued: 0,
  terminal: false,
  notice: null,
  unsent: null,
  requests: [
    {
      id: "req-1",
      kind: "permission",
      toolName: "Bash",
      summary: "Open a pull request",
      input: "gh pr create --fill",
      canAllowSession: true,
      sessionRule: "Bash(gh pr create:*)",
      at: at(1),
    },
  ],
};

const MODEL: SessionModelState = {
  model: "claude-sonnet-5-5",
  effort: "high",
  options: settingsModelOptions(),
  source: "cli",
  busy: false,
};

/** Serve the chat list, and the open chat with its fixture transcript and one open approval request. */
async function chatRoutes(page: Page) {
  const mapper = createTranscriptMapper({ cwd: FOLDER });
  const events = readFileSync(
    join(import.meta.dirname, "fixtures/chat-session.jsonl"),
    "utf8",
  )
    .replaceAll("__CWD__", FOLDER)
    .split("\n")
    .filter((line) => line !== "")
    .flatMap((line) => mapper.push(line));
  const base = `/api/chats/${CHAT_ID}`;
  const json: Record<string, unknown> = {
    "/api/chats": CHATS,
    [base]: DETAIL,
    [`${base}/stream`]: STATUS,
    [`${base}/model`]: MODEL,
    [`${base}/transcript`]: {
      found: true,
      sessionId: "11111111-1111-4111-8111-111111111111",
      generation: "gen-chat",
      rev: 1,
      events,
      hasOlder: false,
      format: mapper.format(),
    },
  };
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.pathname === `${base}/transcript/stream`,
    () => undefined,
  );
  await page.route(
    (url) => url.pathname in json,
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: json[new URL(route.request().url()).pathname] })
        : route.abort(),
  );
}

const screens: {
  name: string;
  url: string;
  ready: (page: Page) => Promise<void>;
}[] = [
  {
    name: "chat-home",
    url: `${seeded}/#/chat`,
    ready: async (page) => {
      await expect(
        page.getByText("What do you want to work on?"),
      ).toBeVisible();
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toBeVisible();
    },
  },
  {
    name: "chat-page",
    url: `${seeded}/#/chat/${CHAT_ID}`,
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Allow once" }),
      ).toBeVisible();
      await expect(
        page.getByText("Want me to open a pull request?"),
      ).toBeVisible();
    },
  },
];

for (const theme of ["dark", "light"] as const) {
  for (const width of [390, 1440]) {
    test.describe(`${theme} ${width} trust`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      test("chat-home-trust", async ({ page }) => {
        await page.clock.install({ time: now });
        await page.clock.setFixedTime(now);
        await page.addInitScript((value) => {
          localStorage.setItem("dsp.theme", value);
        }, theme);
        await chatRoutes(page);
        await page.route("**/api/**", (route) =>
          route.request().method() === "GET" ? route.fallback() : route.abort(),
        );
        await page.route(
          (url) => url.pathname === "/api/chats",
          (route) =>
            route.request().method() === "POST"
              ? route.fulfill({
                  status: 409,
                  json: {
                    error: "folder-untrusted",
                    folder: FOLDER,
                    reason: "untrusted",
                    message: "untrusted",
                  },
                })
              : route.fulfill({ json: CHATS }),
        );
        const accounts = page.waitForResponse("**/api/accounts");
        await page.goto(`${seeded}/#/chat`);
        await accounts;
        await expect(page.locator("div.z-9999")).toHaveCount(0);
        await page
          .getByRole("textbox", { name: "Message Claude" })
          .fill("Find why the share link test fails");
        await page.getByRole("button", { name: "Send" }).click();
        const dialog = page.getByRole("alertdialog");
        await expect(
          dialog.getByText(`Claude can read and run files in ${FOLDER}.`, {
            exact: false,
          }),
        ).toBeVisible();
        await expect(
          dialog.getByRole("button", { name: "Trust and start" }),
        ).toBeVisible();
        await expect(
          page.locator('[role="status"][aria-live="polite"]:empty'),
        ).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(
          `chat-home-trust-${theme}-${width}.png`,
          {
            mask: [
              page.getByRole("button", { name: /^Claude account/ }),
              page.locator('[role="status"][aria-live="polite"]'),
            ],
          },
        );
      });
    });
  }

  for (const width of WIDTHS) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of screens) {
        test(screen.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript((value) => {
            localStorage.setItem("dsp.theme", value);
          }, theme);
          await chatRoutes(page);
          await page.route("**/api/**", (route) =>
            route.request().method() === "GET"
              ? route.fallback()
              : route.abort(),
          );
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(screen.url);
          await accounts;
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await screen.ready(page);
          await expect(
            page.locator('[role="status"][aria-live="polite"]:empty'),
          ).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `${screen.name}-${theme}-${width}.png`,
            {
              mask: [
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
