import { test, expect } from "@playwright/test";
import { mockAccounts } from "./accounts-fixture.js";
import type { ChatDetail } from "../../src/shared/chats.js";
import { settingsModelOptions } from "../../src/shared/session-model.js";
import type { QueueRow } from "../../src/shared/chat-queue.js";

const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const at = new Date(now - 60000).toISOString();
const id = "33333333-3333-4333-8333-333333333333";
const chat: ChatDetail = {
  id,
  title: "Check the share link expiry test",
  folder: "/Users/visual/code/app",
  scratch: false,
  state: "idle",
  lastMessageAt: at,
  permissionMode: "ask",
  turnLost: false,
  cost: 0.42,
  createdAt: at,
  updatedAt: at,
  links: [],
};
const held: QueueRow = {
  id: "44444444-4444-4444-8444-444444444444",
  ownerId: id,
  sessionId: "chat:" + id,
  state: "held",
  text: "Check the expiry date in the test fixture.",
  files: [],
  position: 1,
  rev: 2,
  reason: "stopped",
  holdId: "66666666-6666-4666-8666-666666666666",
};
const rows: QueueRow[] = [
  held,
  {
    ...held,
    id: "55555555-5555-4555-8555-555555555555",
    state: "failed",
    text: "Run the share link tests again.",
    position: 2,
    reason: "not-sent",
    holdId: null,
  },
];
const base = "/api/chats/" + id;
const json: Record<string, unknown> = {
  "/api/chats": [chat],
  [base]: chat,
  [base + "/stream"]: {
    alive: false,
    turn: "idle",
    queued: 0,
    terminal: false,
    notice: null,
    unsent: null,
    requests: [],
  },
  [base + "/model"]: {
    model: "claude-sonnet-5-5",
    effort: "high",
    options: settingsModelOptions(),
    source: "cli",
    busy: false,
  },
  [base + "/transcript"]: {
    found: true,
    sessionId: id,
    generation: "chat",
    rev: 1,
    events: [
      {
        id: "one",
        seq: 1,
        type: "user",
        text: "Why does the share link test fail?",
        at,
      },
    ],
    hasOlder: false,
    format: { unknownCount: 0 },
  },
  "/api/queue": { rows },
};
for (const [theme, width] of [
  ["light", 1440],
  ["dark", 390],
] as const) {
  test.describe(`queued chat ${theme} ${width}`, () => {
    test.use({ colorScheme: theme, viewport: { width, height: 900 } });
    test("held and failed messages", async ({ page }) => {
      await page.clock.install({ time: now });
      await page.clock.setFixedTime(now);
      await page.addInitScript(
        (value) => localStorage.setItem("dsp.theme", value),
        theme,
      );
      await mockAccounts(page, now);
      await page.route(
        (url) => url.pathname === "/api/stream",
        (route) => route.abort(),
      );
      await page.route(
        (url) => url.pathname === base + "/transcript/stream",
        () => undefined,
      );
      await page.route(
        (url) => url.pathname in json,
        (route) =>
          route.fulfill({
            json: json[new URL(route.request().url()).pathname],
          }),
      );
      const accounts = page.waitForResponse("**/api/accounts");
      await page.goto(
        `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}/#/chat/${id}`,
      );
      await accounts;
      await expect(page.locator("div.z-9999")).toHaveCount(0);
      await expect(page.getByText("Held", { exact: true })).toBeVisible();
      await expect(page.getByText("Not sent", { exact: true })).toBeVisible();
      await expect(
        page.getByText("Why does the share link test fail?"),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`chat-queue-${theme}-${width}.png`);
    });
  });
}
