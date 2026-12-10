import { expect, test, type Page } from "@playwright/test";
import { mockAccounts } from "./accounts-fixture.js";

const seededPort = Number(process.env.DISPATCH_VISUAL_PORT);
const seeded = `http://127.0.0.1:${seededPort}`;
const multiBoard = `http://127.0.0.1:${seededPort + 3}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const SETUP_STATUS = {
  needsKey: true,
  onboardingDone: false,
  prerequisites: ["tmux", "ttyd", "git", "claude"].map((name) => ({
    name,
    present: true,
    hint: null,
    installable: false,
    command: null,
  })),
  node: { ok: true, version: "22.22.0", floor: "22.22" },
  storage: { ok: true, path: "/home/visual/.dispatch/board.db" },
};
const USAGE_THRESHOLDS = {
  warningPercent: 70,
  criticalPercent: 90,
  limitPercent: { session: 100, weekly_all: 95, weekly_scoped: 100 },
};
const DEFAULT_WIDTHS = [1440, 390];

const DONE_CARD_ID = "v-done";
const CLEANUP_DUE_AT = Date.parse("2026-10-08T12:00:00.000Z");

const doneSessionRoutes =
  (kind: "running" | "stopped") => async (page: Page) => {
    const sessionId = `${DONE_CARD_ID}-session`;
    const live = { tmuxSession: "dsp-VIS-107", ttydPort: 7681 };
    const summary = {
      id: sessionId,
      ordinal: 1,
      lost: kind !== "running",
      active: true,
      createdAt: "2026-09-28T09:00:00.000Z",
      updatedAt: "2026-09-30T09:00:00.000Z",
      branch: "visual/vis-107",
      state: kind === "running" ? "idle" : "stopped",
    };
    await page.route(
      (url) => url.pathname === "/api/stream",
      (route) => route.abort(),
    );
    await page.route(
      (url) => url.pathname === `/api/cards/${DONE_CARD_ID}/resume-target`,
      (route) =>
        route.fulfill({
          json: {
            mode: "resume",
            sessionId: "5f0c2a9e-7b1d-4c3e-9a8f-2d6b1e4c7a90",
            startedAt: "2026-09-28T09:00:00.000Z",
          },
        }),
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
              c.id === DONE_CARD_ID
                ? {
                    ...c,
                    sessionSummaries: [summary],
                    activeSessionId: sessionId,
                    cleanupDueAt: CLEANUP_DUE_AT,
                    ...(kind === "running"
                      ? live
                      : {
                          sessionLost: true,
                          workspacePath: "/tmp/dispatch-visual/vis-107",
                        }),
                  }
                : c,
            ),
          },
        });
      },
    );
  };

const CHAT_CARD_ID = "v-prog";

/** Turn the seeded chat card into a live stream session with one open permission request. */
async function chatApprovalRoutes(page: Page) {
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => route.abort(),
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
            c.id === CHAT_CARD_ID
              ? { ...c, sessionRuntime: "stream", state: "working" }
              : c,
          ),
        },
      });
    },
  );
  await page.route(
    (url) => url.pathname === `/api/sessions/${CHAT_CARD_ID}/stream`,
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: "running",
          queued: 0,
          terminal: false,
          notice: null,
          requests: [
            {
              id: "req-1",
              kind: "permission",
              toolName: "Bash",
              summary: "Open a pull request",
              input: "gh pr create --fill",
              canAllowSession: true,
              sessionRule: "Bash(gh pr create:*)",
              at: "2026-10-01T11:59:00.000Z",
            },
          ],
        },
      }),
  );
}

const screens: {
  name: string;
  url: string;
  widths?: number[];
  routes?: (page: Page) => Promise<unknown>;
  ready: (page: Page) => Promise<void>;
  maskSync?: boolean;
}[] = [
  {
    name: "board",
    url: `${seeded}/#/boards/LOCAL`,
    ready: (page) =>
      expect(page.getByText("Todo ticket").first()).toBeVisible(),
  },
  {
    name: "inbox",
    url: `${seeded}/#/boards/LOCAL/inbox`,
    ready: (page) =>
      expect(page.getByText("Inbox ticket").first()).toBeVisible(),
  },
  {
    name: "today",
    url: `${seeded}/#/today`,
    ready: (page) =>
      expect(page.getByText("Ticket that needs input").first()).toBeVisible(),
  },
  {
    name: "settings",
    url: `${seeded}/#/settings`,
    ready: async (page) => {
      await expect(
        page.getByRole("heading", { name: "Settings", level: 1 }),
      ).toBeVisible();
      await expect(page.getByText("Checking", { exact: true })).toHaveCount(0);
    },
  },
  {
    name: "settings-accounts",
    url: `${seeded}/#/settings/accounts`,
    routes: (page) =>
      page.route("**/api/config/usage-thresholds", (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: USAGE_THRESHOLDS })
          : route.fallback(),
      ),
    ready: async (page) => {
      await expect(
        page.getByRole("heading", { name: "Accounts and usage", level: 2 }),
      ).toBeVisible();
      await expect(page.getByLabel("Weekly limit (%)")).toHaveValue("95");
    },
  },
  {
    name: "card-panel",
    url: `${seeded}/?card=v-prog#/boards/LOCAL`,
    ready: async (page) => {
      await expect(
        page.getByText("In progress ticket with a session").last(),
      ).toBeVisible();
      const url = new URL(page.url());
      expect(url.searchParams.has("card")).toBe(false);
      expect(url.hash).toBe("#/boards/LOCAL");
    },
  },
  {
    name: "card-panel-chat-wide",
    url: `${seeded}/?card=v-prog#/boards/LOCAL`,
    widths: [1440],
    ready: async (page) => {
      await page.getByRole("button", { name: "Enter fullscreen" }).click();
      await expect(
        page.getByText("Want me to open a pull request?"),
      ).toBeVisible();
    },
  },
  {
    name: "card-panel-chat-approval",
    maskSync: true,
    url: `${seeded}/?card=v-prog#/boards/LOCAL`,
    widths: [1440],
    routes: chatApprovalRoutes,
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Allow once" }),
      ).toBeVisible();
      await expect(
        page.getByText("Want me to open a pull request?"),
      ).toBeVisible();
    },
  },
  {
    name: "card-panel-done-running",
    maskSync: true,
    url: `${seeded}/?card=${DONE_CARD_ID}#/boards/LOCAL`,
    widths: [1440],
    routes: doneSessionRoutes("running"),
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Stop session" }),
      ).toBeVisible();
    },
  },
  {
    name: "card-panel-done-stopped",
    maskSync: true,
    url: `${seeded}/?card=${DONE_CARD_ID}#/boards/LOCAL`,
    widths: [1440],
    routes: doneSessionRoutes("stopped"),
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Restart session" }),
      ).toBeVisible();
      await expect(page.getByText("Cleanup on Oct 8, 2026")).toBeVisible();
    },
  },
  {
    name: "boards",
    url: `${multiBoard}/#/boards`,
    ready: (page) =>
      expect(
        page.getByText("6 need attention").locator("visible=true"),
      ).toBeVisible(),
  },
  {
    name: "board-keyed",
    url: `${multiBoard}/#/boards/ORC`,
    ready: (page) =>
      expect(page.getByText("Plain todo ticket").first()).toBeVisible(),
  },
  {
    name: "sidebar-boards",
    url: `${multiBoard}/#/boards/ORC`,
    ready: async (page) => {
      if ((page.viewportSize()?.width ?? 0) < 768)
        await page.getByRole("button", { name: "Open navigation" }).click();
      const nav = page.getByRole("navigation", { name: "Primary" });
      const create = nav.getByRole("button", { name: "Create board" });
      await create.scrollIntoViewIfNeeded();
      await expect(create).toBeVisible();
      const row = nav.getByRole("button", { name: /^Operations/ });
      await expect(row).toHaveCount(1);
      await expect(row).toHaveAttribute("aria-current", "true");
      await expect(nav.getByRole("button", { name: "Dashboards" })).toHaveCount(
        0,
      );
    },
  },
  {
    name: "board-create",
    url: `${multiBoard}/#/boards?dialog=new`,
    ready: (page) =>
      expect(
        page.getByRole("dialog", { name: "New board" }).getByLabel("Name"),
      ).toBeVisible(),
  },
  {
    name: "board-settings",
    url: `${multiBoard}/#/boards/ORC/settings`,
    ready: (page) =>
      expect(
        page.getByRole("heading", { name: "Board settings", level: 1 }),
      ).toBeVisible(),
  },
  {
    name: "start-no-repository",
    url: `${multiBoard}/#/boards/ORC`,
    ready: async (page) => {
      await page.getByText("Plain todo ticket").first().click();
      await page.keyboard.press("Meta+k");
      await page.getByRole("option", { name: "Start", exact: true }).click();
      await expect(
        page.getByText("This board has no repository."),
      ).toBeVisible();
    },
  },
  {
    name: "setup-wizard",
    url: `http://127.0.0.1:${seededPort + 1}/#/boards/LOCAL`,
    routes: (page) =>
      page.route("**/api/setup", (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: SETUP_STATUS })
          : route.fallback(),
      ),
    ready: (page) => expect(page.getByRole("dialog")).toBeVisible(),
  },
  {
    name: "account-popover",
    url: `${seeded}/#/boards/LOCAL`,
    widths: [1440],
    routes: (page) => mockAccounts(page, now),
    ready: async (page) => {
      await page.locator("#usage-chip").click();
      await expect(page.locator("#account-popover")).toBeVisible();
    },
  },
  {
    name: "account-popover-collapsed",
    url: `${seeded}/#/boards/LOCAL`,
    widths: [1440],
    routes: (page) => mockAccounts(page, now),
    ready: async (page) => {
      await page.getByRole("button", { name: "Collapse sidebar" }).click();
      await page.locator("#usage-chip").click();
      await expect(page.locator("#account-popover")).toBeVisible();
    },
  },
  {
    name: "gallery",
    url: `http://127.0.0.1:${seededPort + 2}/gallery.html`,
    ready: (page) => expect(page.locator("#gallery > *").first()).toBeVisible(),
  },
];

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390, 768]) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of screens) {
        if (!(screen.widths ?? DEFAULT_WIDTHS).includes(width)) continue;
        test(screen.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript((value) => {
            localStorage.setItem("dsp.theme", value);
          }, theme);
          await screen.routes?.(page);
          await page.route("**/api/**", (route) =>
            route.request().method() === "GET" && screen.name !== "gallery"
              ? route.fallback()
              : route.abort(),
          );
          const accounts =
            screen.name === "gallery"
              ? null
              : page.waitForResponse("**/api/accounts");
          await page.goto(screen.url);
          await accounts;
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await screen.ready(page);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `${screen.name}-${theme}-${width}.png`,
            {
              fullPage: screen.name === "gallery",
              mask: [
                page.locator("iframe"),
                page.getByRole("button", { name: /^Claude account/ }),
                ...(screen.maskSync
                  ? [page.locator('[role="status"][aria-live="polite"]')]
                  : []),
              ],
            },
          );
        });
      }
    });
  }
}
