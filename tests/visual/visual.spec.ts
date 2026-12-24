import { permissionOptions } from "../../src/server/modules/providers/index.js";
import type { BoardSnapshot } from "../../src/shared/types.js";
import { patchBoardRoute } from "./board-route.js";
import { expect, test, type Page } from "@playwright/test";
import type { SessionModelState } from "../../src/shared/session-model.js";
import { settingsModelOptions } from "../../src/shared/session-model.js";
import { createTranscriptMapper } from "../../src/server/modules/providers/index.js";
import { mockAccounts, mockCodex } from "./accounts-fixture.js";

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
  (kind: "running" | "stopped", extra: object = {}) =>
  async (page: Page) => {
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
      (route) =>
        patchBoardRoute(
          route,
          (body: { cards: Record<string, unknown>[] }) => ({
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
                    ...extra,
                  }
                : c,
            ),
          }),
        ),
    );
  };

const CHAT_CARD_ID = "v-prog";

const APPROVAL_REQUEST = {
  id: "req-1",
  kind: "permission",
  options: permissionOptions({
    source: "stream",
    canAllowSession: true,
    tooLong: false,
  }),
  toolName: "Bash",
  summary: "Open a pull request",
  input: "gh pr create --fill",
  canAllowSession: true,
  sessionRule: "Bash(gh pr create:*)",
  at: "2026-10-01T11:59:00.000Z",
};

const DB_QUESTION = {
  question: "Which database should the cache use?",
  header: "Database",
  options: ["Postgres", "SQLite", "Redis"],
  descriptions: [
    "The shared server the app already uses",
    "A local file beside the worktree, no server to run",
    "Fast, but one more service to start and watch",
  ],
  multiSelect: false,
};

const CHECKS_QUESTION = {
  question: "Which checks should run before the merge?",
  header: "Checks",
  options: ["Lint", "Unit tests", "Visual suite", "End to end"],
  descriptions: [
    "Format, oxlint and ESLint",
    "The node:test pass",
    "Playwright screenshots in both themes",
    "The tmux scenarios, about ten minutes",
  ],
  multiSelect: true,
};

function questionRequest(questions: object[]) {
  return {
    id: "req-q",
    kind: "question",
    toolName: "AskUserQuestion",
    summary: "Question",
    input: "",
    questions,
    canAllowSession: false,
    at: "2026-10-01T11:59:00.000Z",
  };
}

const chatApprovalRoutes = (page: Page) =>
  chatRequestRoutes(page, [APPROVAL_REQUEST]);

async function chatRequestRoutes(page: Page, requests: object[]) {
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.pathname === "/api/board",
    (route) =>
      patchBoardRoute(route, (body: { cards: Record<string, unknown>[] }) => ({
        ...body,
        cards: body.cards.map((c) =>
          c.id === CHAT_CARD_ID
            ? { ...c, sessionRuntime: "stream", state: "working" }
            : c,
        ),
      })),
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
          requests,
        },
      }),
  );
}

async function terminalChatRoutes(page: Page, extra: object = {}) {
  const launched: SessionModelState = {
    model: "claude-sonnet-5-5",
    effort: "high",
    options: settingsModelOptions(),
    source: "settings",
    busy: false,
  };
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => route.abort(),
  );
  await page.route(
    (url) => url.pathname === "/api/board",
    (route) =>
      patchBoardRoute(route, (body: { cards: Record<string, unknown>[] }) => ({
        ...body,
        cards: body.cards.map((c) =>
          c.id === CHAT_CARD_ID
            ? {
                ...c,
                tmuxSession: "dsp-VIS-102",
                sessionLost: false,
                state: "idle",
                ...extra,
              }
            : c,
        ),
      })),
  );
  await page.route(
    (url) => url.pathname === `/api/sessions/${CHAT_CARD_ID}/model`,
    (route) => route.fulfill({ json: launched }),
  );
}

/**
 * Serve the chat card a transcript of two long pastes, mapped by the server's own transcript mapper.
 *
 * @remarks The lines carry the `pasted_content` wrapper Claude Code 2.1.341 writes for a long paste.
 */
async function pastedChatRoutes(page: Page) {
  await terminalChatRoutes(page);
  const mapper = createTranscriptMapper({ cwd: "/work/vis-102" });
  const line = (uuid: string, type: string, content: unknown, sec: number) =>
    JSON.stringify({
      uuid,
      type,
      version: "2.1.340",
      timestamp: `2026-10-01T11:5${sec}:00.000Z`,
      message: { role: type, content },
    });
  const events = [
    line(
      "p1",
      "user",
      '\n\n<pasted_content id="7a1c">\nThe login button sits under the footer on phones.\nSee the screenshot. Attached files: /work/vis-102/.dispatch-uploads/login-footer.png\n</pasted_content id="7a1c">\n',
      1,
    ),
    line(
      "p2",
      "assistant",
      [
        {
          type: "text",
          text: "The footer is fixed, so it covers the button. I will add bottom padding to the page.",
        },
      ],
      2,
    ),
    line(
      "p3",
      "user",
      [
        {
          type: "text",
          text: '[Image #1] \n\n<pasted_content id="b2e4">\nThe settings page has the same gap.\nCan the fix cover it too?\n</pasted_content id="b2e4">\n',
        },
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "iVBOR" },
        },
      ],
      3,
    ),
  ].flatMap((l) => mapper.push(l));
  await page.route(
    (url) => url.pathname === `/api/sessions/${CHAT_CARD_ID}/transcript`,
    (route) =>
      route.fulfill({
        json: {
          found: true,
          sessionId: "22222222-2222-4222-8222-222222222222",
          generation: "gen-pasted",
          rev: 1,
          events,
          hasOlder: false,
          format: mapper.format(),
        },
      }),
  );
  await page.route(
    (url) => url.pathname === `/api/sessions/${CHAT_CARD_ID}/transcript/stream`,
    () => undefined,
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
    name: "tickets-gap",
    url: `${seeded}/#/tickets`,
    maskSync: true,
    routes: async (page) => {
      await page.route(
        (url) => url.pathname === "/api/stream",
        (route) => route.abort(),
      );
      await page.route(
        (url) => url.pathname === "/api/board",
        (route) =>
          patchBoardRoute(route, (body: BoardSnapshot) => ({
            ...body,
            cardCount: 60,
            ticketCount: 60,
            doneCounts: { total: 60, awaiting: 0, cleaned: 60 },
            cards: Array.from({ length: 50 }, (_, index) => ({
              id: `done-${index}`,
              boardKey: body.boardKey,
              issueId: `done-${index}`,
              identifier: `VIS-${index + 1}`,
              title: `Completed ticket ${index + 1}`,
              source: "linear",
              column: "done",
              description: null,
              priority: 0,
              updatedAt: "2026-10-01T11:00:00Z",
            })),
          })),
      );
    },
    ready: async (page) => {
      await expect(page.getByText("50 of 60 tickets loaded")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Load more" }),
      ).toBeEnabled();
    },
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
    routes: async (page) => {
      await mockCodex(page);
      return page.route("**/api/config/usage-thresholds", (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: USAGE_THRESHOLDS })
          : route.fallback(),
      );
    },
    ready: async (page) => {
      await expect(page.getByText("Weekly 42%", { exact: true })).toBeVisible();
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
    name: "card-panel-chat-launch-model",
    maskSync: true,
    url: `${seeded}/?card=${CHAT_CARD_ID}#/boards/LOCAL`,
    routes: terminalChatRoutes,
    ready: async (page) => {
      if ((page.viewportSize()?.width ?? 0) >= 768)
        await page.getByRole("button", { name: "Enter fullscreen" }).click();
      await expect(
        page.getByRole("button", { name: /^Model: Claude Sonnet 5\.5/ }),
      ).toBeVisible();
      await expect(
        page.getByText("Want me to open a pull request?"),
      ).toBeVisible();
    },
  },
  {
    name: "card-panel-chat-account",
    maskSync: true,
    url: `${seeded}/?card=${CHAT_CARD_ID}#/boards/LOCAL`,
    routes: async (page) => {
      await mockAccounts(page, now);
      await terminalChatRoutes(page, { claudeAccountId: "a1" });
    },
    ready: async (page) => {
      if ((page.viewportSize()?.width ?? 0) >= 768)
        await page.getByRole("button", { name: "Enter fullscreen" }).click();
      await expect(
        page.getByRole("button", { name: /^Model: Claude Sonnet 5\.5/ }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Account: Default" }).click();
      await expect(
        page.getByRole("option", { name: /At its limit until/ }),
      ).toBeVisible();
    },
  },
  {
    name: "card-panel-chat-pasted-image",
    maskSync: true,
    url: `${seeded}/?card=${CHAT_CARD_ID}#/boards/LOCAL`,
    routes: pastedChatRoutes,
    ready: async (page) => {
      if ((page.viewportSize()?.width ?? 0) >= 768)
        await page.getByRole("button", { name: "Enter fullscreen" }).click();
      await expect(
        page.getByText("Can the fix cover it too?", { exact: false }),
      ).toBeVisible();
      await expect(page.getByText("pasted_content")).toHaveCount(0);
    },
  },
  {
    name: "card-panel-chat-question",
    maskSync: true,
    url: `${seeded}/?card=v-prog#/boards/LOCAL`,
    widths: [1440, 390],
    routes: (page) => chatRequestRoutes(page, [questionRequest([DB_QUESTION])]),
    ready: async (page) => {
      await expect(page.getByRole("radio", { name: /SQLite/ })).toBeVisible();
      await expect(
        page.getByRole("region", { name: "Claude asks a question" }),
      ).toBeFocused();
    },
  },
  {
    name: "card-panel-chat-questions",
    maskSync: true,
    url: `${seeded}/?card=v-prog#/boards/LOCAL`,
    widths: [1440, 390],
    routes: (page) =>
      chatRequestRoutes(page, [
        questionRequest([DB_QUESTION, CHECKS_QUESTION]),
        APPROVAL_REQUEST,
      ]),
    ready: async (page) => {
      await page.getByRole("radio", { name: /Postgres/ }).click();
      await expect(page.getByText("1 more waiting")).toBeVisible();
      await expect(page.getByText("1/2")).toBeVisible();
    },
  },
  {
    name: "card-panel-chat-multi",
    maskSync: true,
    url: `${seeded}/?card=v-prog#/boards/LOCAL`,
    widths: [1440, 390],
    routes: (page) =>
      chatRequestRoutes(page, [questionRequest([CHECKS_QUESTION])]),
    ready: async (page) => {
      await page.keyboard.press("1");
      await page.keyboard.press("3");
      await expect(
        page.getByRole("button", { name: /Visual suite/, pressed: true }),
      ).toBeVisible();
      await expect(page.getByPlaceholder("Type your own answer")).toBeVisible();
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
    name: "card-panel-lost-account",
    maskSync: true,
    url: `${seeded}/?card=${DONE_CARD_ID}#/boards/LOCAL`,
    routes: async (page) => {
      await mockAccounts(page, now);
      await doneSessionRoutes("stopped", { claudeAccountId: "a1" })(page);
    },
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Restart session" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Account: Default" }),
      ).toBeVisible();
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
    name: "board-header",
    url: `${multiBoard}/#/boards/ORC`,
    widths: [320, 1024],
    ready: async (page) => {
      await expect(page.getByText("Plain todo ticket").first()).toBeVisible();
      await expect(
        page.locator("header").getByRole("button", { name: "New ticket" }),
      ).toBeVisible();
    },
  },
  {
    name: "new-ticket-board-select",
    url: `${multiBoard}/#/boards/ORC/inbox`,
    ready: async (page) => {
      await expect(
        page.getByRole("heading", { name: "Inbox · Operations", level: 1 }),
      ).toBeAttached();
      await page.keyboard.press("n");
      await expect(
        page
          .getByRole("dialog", { name: "New ticket" })
          .getByRole("combobox", { name: "Board" }),
      ).toHaveText("Local");
    },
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
    name: "start-dialog-account",
    url: `${multiBoard}/#/boards/ORC`,
    routes: (page) => mockAccounts(page, now),
    ready: async (page) => {
      await page.getByText("Plain todo ticket").first().click();
      await page.keyboard.press("Meta+k");
      await page.getByRole("option", { name: "Start", exact: true }).click();
      await page.getByRole("button", { name: /^Account: Default/ }).click();
      await expect(
        page.getByRole("option", { name: /At its limit until/ }),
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
  for (const width of [1440, 1024, 768, 390, 320]) {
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
          if (screen.maskSync) {
            await expect(
              page.locator('[role="status"][aria-live="polite"]:empty'),
            ).toHaveCount(0);
          }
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
