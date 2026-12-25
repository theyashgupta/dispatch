import { permissionOptions } from "../../src/server/modules/providers/index.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { DEFAULT_BOARD_KEY } from "../../src/shared/board-key.js";
import type { ChatDetail, ChatSummary } from "../../src/shared/chats.js";
import type { SessionModelState } from "../../src/shared/session-model.js";
import { settingsModelOptions } from "../../src/shared/session-model.js";
import {
  emptySessionUsage,
  type SessionUsage,
} from "../../src/shared/session-usage.js";
import type { StreamStatus } from "../../src/shared/stream-session.js";
import { createTranscriptMapper } from "../../src/server/modules/providers/index.js";
import { mockAccounts } from "./accounts-fixture.js";
import { holdOpen } from "./pull-requests-fixture.js";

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
  links: [],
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

async function chatRoutes(
  page: Page,
  chats: readonly ChatSummary[] = CHATS,
  usage?: SessionUsage,
) {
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
    "/api/chats": chats,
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
      usage,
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

const DAY = 60 * 24;
const LONG_TITLE =
  "Compare the caching options of the image proxy and pick one for the mobile app";
const MARKUP_TITLE = "<b>x</b> shows as text in the title";
const NEEDS_YOU_TITLE = "Why the export job retries twice";
const SCRATCH_TITLE = "Draft the release notes for the export fix";
const PICKED_TITLE = "Plan the migration of the settings table";
const FLAKY_TITLE = "Review the flaky upload test";

function historyChat(
  n: number,
  title: string,
  minutesAgo: number,
  extra: Partial<ChatSummary> = {},
): ChatSummary {
  return {
    id: `aaaaaaaa-0000-4000-8000-${String(n).padStart(12, "0")}`,
    title,
    folder: "/work/app",
    scratch: false,
    state: "idle",
    lastMessageAt: at(minutesAgo),
    ...extra,
  };
}

const HISTORY: ChatSummary[] = [
  historyChat(1, "Weekly sync notes", 40 * DAY, { pinnedAt: at(2 * DAY) }),
  historyChat(2, NEEDS_YOU_TITLE, 5, {
    id: CHAT_ID,
    state: "permission_prompt",
  }),
  historyChat(3, LONG_TITLE, 45),
  historyChat(4, MARKUP_TITLE, 90, {
    state: "working",
    scratch: true,
    folder: "/work/scratch/4",
  }),
  historyChat(5, SCRATCH_TITLE, 20 * 60, {
    scratch: true,
    folder: "/work/scratch/5",
  }),
  historyChat(6, PICKED_TITLE, 3 * DAY, { folder: "/work/api" }),
  historyChat(7, FLAKY_TITLE, 5 * DAY),
  historyChat(8, "Rename the board columns", 30 * DAY),
  historyChat(9, "Sketch the onboarding copy", 60 * DAY),
];

const MANY: ChatSummary[] = Array.from({ length: 200 }, (_, i) =>
  historyChat(100 + i, `Chat ${i + 1} about the sync worker`, 30 + i * 180),
);

/** The writes change the served list and detail like the server does, so a refetch after a write cannot bring back a deleted row or an old pin. The write handler is registered after the catch-all, because the last registered route runs first and the catch-all aborts every write. */
async function historyRoutes(
  page: Page,
  chats: readonly ChatSummary[],
  deleteStatus = 204,
) {
  const writes: string[] = [];
  const live = chats.map((chat) => ({ ...chat }));
  const deleted = new Set<string>();
  const patched = new Set<string>();
  await chatRoutes(page, chats);
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route(
    (url) => /^\/api\/chats(\/[^/]+(\/scratch)?)?$/.test(url.pathname),
    (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === "/api/chats") {
        return request.method() === "GET"
          ? route.fulfill({ json: live })
          : route.fallback();
      }
      if (path.endsWith("/scratch")) {
        return route.fulfill({ json: { files: 3 } });
      }
      const id = path.slice("/api/chats/".length);
      const index = live.findIndex((c) => c.id === id);
      if (request.method() === "GET") {
        if (deleted.has(id)) {
          return route.fulfill({ status: 404, json: { error: "not-found" } });
        }
        return patched.has(id)
          ? route.fulfill({ json: { ...DETAIL, ...live[index] } })
          : route.fallback();
      }
      const body = request.postData() ?? "";
      writes.push(`${request.method()} ${path} ${body}`.trim());
      if (request.method() === "DELETE") {
        deleted.add(id);
        if (index >= 0) live.splice(index, 1);
        return route.fulfill({ status: deleteStatus });
      }
      const { title, pinned } = JSON.parse(body) as {
        title?: string;
        pinned?: boolean;
      };
      const { pinnedAt, ...rest } = live[index];
      live[index] = {
        ...rest,
        ...(title === undefined ? {} : { title }),
        ...((pinned ?? pinnedAt !== undefined)
          ? { pinnedAt: pinnedAt ?? at(0) }
          : {}),
      };
      patched.add(id);
      return route.fulfill({ json: { ...DETAIL, ...live[index] } });
    },
  );
  return writes;
}

async function openNav(page: Page) {
  if ((page.viewportSize()?.width ?? 0) < 768) {
    await page.getByRole("button", { name: "Open navigation" }).click();
  }
  return page.getByRole("navigation", { name: "Primary" });
}

async function openRowMenu(page: Page, title: string) {
  const nav = await openNav(page);
  await nav.getByRole("button", { name: `Actions for ${title}` }).click();
  await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
}

async function openDelete(page: Page, title: string, text: string) {
  await openRowMenu(page, title);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(
    page.getByRole("alertdialog").getByText(text, { exact: false }),
  ).toBeVisible();
}

async function searchChats(page: Page, query: string) {
  const nav = await openNav(page);
  await nav.getByRole("button", { name: "Search chats" }).click();
  const input = page.getByRole("combobox", { name: "Search chats" });
  await expect(input).toBeFocused();
  await input.fill(query);
}

async function expectNoSideScroll(page: Page) {
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

async function tabTo(page: Page, target: Locator) {
  for (let i = 0; i < 200; i += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluate((el) => el === document.activeElement)) return;
  }
  await expect(target).toBeFocused();
}

const historyScreens: {
  name: string;
  url: string;
  chats: readonly ChatSummary[];
  widths: number[];
  ready: (page: Page) => Promise<void>;
}[] = [
  {
    name: "chat-history-sidebar",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: WIDTHS,
    ready: async (page) => {
      const nav = await openNav(page);
      await expect(nav.getByRole("group", { name: "Pinned" })).toBeVisible();
      await expect(nav.getByRole("group", { name: "Recent" })).toBeVisible();
      for (const day of ["Today", "Yesterday", "Previous 7 days", "Older"]) {
        await expect(nav.getByText(day, { exact: true })).toHaveCount(0);
      }
      await expect(nav.getByTitle(LONG_TITLE, { exact: true })).toBeVisible();
      const markup = nav.getByTitle(MARKUP_TITLE, { exact: true });
      await expect(markup).toHaveText(MARKUP_TITLE);
      await expect(markup.locator("b")).toHaveCount(0);
      await expect(
        nav.getByRole("button", { name: /^Why the export job.*Needs you$/ }),
      ).toBeVisible();
    },
  },
  {
    name: "chat-history-row-menu",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: [390, 1440],
    ready: (page) => openRowMenu(page, NEEDS_YOU_TITLE),
  },
  {
    name: "chat-history-rename",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: [390, 1440],
    ready: async (page) => {
      await openRowMenu(page, PICKED_TITLE);
      await page.getByRole("menuitem", { name: "Rename" }).click();
      await expect(
        page.getByRole("textbox", { name: "Chat title" }),
      ).toBeFocused();
    },
  },
  {
    name: "chat-delete-scratch",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: [390, 1440],
    ready: (page) =>
      openDelete(
        page,
        SCRATCH_TITLE,
        `The chat "${SCRATCH_TITLE}" in Dispatch and its scratch folder with 3 files are deleted. This cannot be undone. The Claude conversation file stays.`,
      ),
  },
  {
    name: "chat-delete-folder",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: [390, 1440],
    ready: (page) =>
      openDelete(
        page,
        PICKED_TITLE,
        `The chat "${PICKED_TITLE}" in Dispatch is deleted. This cannot be undone. The Claude conversation file and the folder /work/api with its files stay.`,
      ),
  },
  {
    name: "chat-palette-chats",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: [390, 1440],
    ready: async (page) => {
      await searchChats(page, "export");
      await expect(page.getByRole("option")).toHaveText([
        NEEDS_YOU_TITLE,
        SCRATCH_TITLE,
      ]);
    },
  },
  {
    name: "chat-palette-chats-empty",
    url: `${seeded}/#/chat`,
    chats: HISTORY,
    widths: [390, 1440],
    ready: async (page) => {
      await searchChats(page, "kubernetes");
      await expect(page.getByText("No chat has that title")).toBeVisible();
    },
  },
  {
    name: "chat-list-empty",
    url: `${seeded}/#/chats`,
    chats: [],
    widths: WIDTHS,
    ready: (page) => expect(page.getByText("No chats yet")).toBeVisible(),
  },
  {
    name: "chat-list-one",
    url: `${seeded}/#/chats`,
    chats: [HISTORY[5]],
    widths: WIDTHS,
    ready: (page) =>
      expect(
        page.locator(".scroll-stable-y").getByTitle(PICKED_TITLE, {
          exact: true,
        }),
      ).toBeVisible(),
  },
  {
    name: "chat-list-many",
    url: `${seeded}/#/chats`,
    chats: MANY,
    widths: WIDTHS,
    ready: (page) =>
      expect(
        page.locator(".scroll-stable-y").getByTitle(MANY[0].title, {
          exact: true,
        }),
      ).toBeVisible(),
  },
  {
    name: "chat-page-actions",
    url: `${seeded}/#/chat/${CHAT_ID}`,
    chats: CHATS,
    widths: [390, 1440],
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: "Allow once" }),
      ).toBeVisible();
      await page.getByRole("button", { name: "Chat actions" }).click();
      await expect(
        page.getByRole("menuitem", { name: "Rename" }),
      ).toBeVisible();
    },
  },
];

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

  for (const width of WIDTHS) {
    test.describe(`${theme} ${width} history`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of historyScreens) {
        if (!screen.widths.includes(width)) continue;
        test(screen.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript((value) => {
            localStorage.setItem("dsp.theme", value);
          }, theme);
          await historyRoutes(page, screen.chats);
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(screen.url);
          await accounts;
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await screen.ready(page);
          await expect(
            page.locator('[role="status"][aria-live="polite"]:empty'),
          ).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          await expectNoSideScroll(page);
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

for (const width of [320, 1440]) {
  test(`200 chats scroll inside the page at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.setFixedTime(now);
    await historyRoutes(page, MANY);
    await page.goto(`${seeded}/#/chats`);
    const scroller = page.locator(".scroll-stable-y", {
      has: page.getByRole("button", { name: /^Today \d+$/ }),
    });
    await expect(
      scroller.getByTitle(MANY[0].title, { exact: true }),
    ).toBeVisible();
    const heading = page.getByRole("heading", { level: 1 }).first();
    const before = await heading.boundingBox();
    expect(
      await scroller.evaluate((el) => el.scrollHeight > el.clientHeight),
    ).toBe(true);
    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(
      scroller.getByTitle(MANY[199].title, { exact: true }),
    ).toBeInViewport();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await heading.boundingBox()).toEqual(before);
    await expectNoSideScroll(page);
    const shift = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let sum = 0;
          const observer = new PerformanceObserver((list) => {
            const entries = list.getEntries() as unknown as {
              value: number;
              sources: { node: Node | null }[];
            }[];
            for (const entry of entries) {
              const inPage = entry.sources.some((source) => {
                const node = source.node;
                const element =
                  node instanceof Element
                    ? node
                    : (node?.parentElement ?? null);
                return element?.closest('[data-slot="sidebar"]') === null;
              });
              if (inPage) sum += entry.value;
            }
          });
          observer.observe({ type: "layout-shift", buffered: true });
          setTimeout(() => {
            observer.disconnect();
            resolve(sum);
          }, 300);
        }),
    );
    expect(shift).toBe(0);
    if (width === 1440) {
      const nav = page.getByRole("navigation", { name: "Primary" });
      await expect(
        nav.getByRole("button", { name: "Show all chats" }),
      ).toBeVisible();
      for (const part of [
        nav.getByText("Inbox", { exact: true }),
        nav.getByText("Sources", { exact: true }),
        nav.getByRole("button", { name: "Boards", exact: true }),
      ]) {
        await expect(part).toBeInViewport({ ratio: 1 });
      }
    }
  });
}

test("8 chats over 5 day groups keep Create board in view in the sidebar at 1440", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.clock.setFixedTime(now);
  const minutesAgo = [30, 60, 60 * 25, 60 * 26, 3 * DAY, 5 * DAY, 30 * DAY];
  await historyRoutes(page, [
    historyChat(210, "Pinned weekly sync", 60 * DAY, { pinnedAt: at(DAY) }),
    ...minutesAgo.map((ago, i) =>
      historyChat(200 + i, `Chat ${i + 1} of the spread`, ago),
    ),
  ]);
  await page.goto(`${seeded}/#/chat`);
  const nav = page.getByRole("navigation", { name: "Primary" });
  await expect(
    nav.getByTitle("Chat 7 of the spread", { exact: true }),
  ).toBeVisible();
  await expect(nav.getByText("Yesterday", { exact: true })).toHaveCount(0);
  await expect(
    nav.getByRole("button", { name: "Create board" }),
  ).toBeInViewport({ ratio: 1 });
});

for (const motion of ["reduce", "no-preference"] as const) {
  test.describe(`390 palette, motion ${motion}`, () => {
    test.use({ viewport: { width: 390, height: 900 }, reducedMotion: motion });

    test("the palette keeps each typed key after the sheet closes", async ({
      page,
    }) => {
      await page.clock.setFixedTime(now);
      await historyRoutes(page, HISTORY);
      await page.goto(`${seeded}/#/chat`);
      const nav = await openNav(page);
      await nav.getByRole("button", { name: "Search chats" }).click();
      const input = page.getByRole("combobox", { name: "Search chats" });
      await input.pressSequentially("export", { delay: 80 });
      await expect(input).toHaveValue("export");
      await page.keyboard.press("Escape");
      await expect(input).toHaveCount(0);
      await expect(
        page.getByRole("button", { name: "Open navigation" }),
      ).toBeFocused();
    });
  });
}

test.describe("keyboard", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a sidebar chat row renames, cancels and opens delete", async ({
    page,
  }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, HISTORY);
    await page.goto(`${seeded}/#/chat`);
    const nav = page.getByRole("navigation", { name: "Primary" });
    const input = nav.getByRole("textbox", { name: "Chat title" });
    const picked = nav.getByRole("button", {
      name: `Actions for ${PICKED_TITLE}`,
    });
    await expect(picked).toBeAttached();

    await tabTo(page, picked);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await page.keyboard.type("Plan the settings table move");
    const patch = page.waitForRequest((r) => r.method() === "PATCH");
    await page.keyboard.press("Enter");
    await patch;
    await expect(input).toHaveCount(0);
    expect(writes).toEqual([
      `PATCH /api/chats/${HISTORY[5].id} {"title":"Plan the settings table move"}`,
    ]);

    writes.length = 0;
    const flaky = nav.getByRole("button", {
      name: `Actions for ${FLAKY_TITLE}`,
    });
    await tabTo(page, flaky);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(input).toBeFocused();
    await page.keyboard.type("A title that is not saved");
    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(nav.getByTitle(FLAKY_TITLE, { exact: true })).toBeVisible();
    await page.waitForTimeout(300);
    expect(writes).toEqual([]);

    const scratch = nav.getByRole("button", {
      name: `Actions for ${SCRATCH_TITLE}`,
    });
    await tabTo(page, scratch);
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await expect(
      dialog.getByText("its scratch folder with 3 files are deleted", {
        exact: false,
      }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(writes).toEqual([]);
  });

  test("the chat page header renames and cancels", async ({ page }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, CHATS);
    await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
    await expect(
      page.getByRole("button", { name: "Allow once" }),
    ).toBeVisible();
    const trigger = page.getByRole("button", { name: "Chat actions" });
    const input = page.getByRole("textbox", { name: "Chat title" });

    await tabTo(page, trigger);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.soft(input).toBeFocused();
    await input.focus();
    await page.keyboard.type("Share link expiry on main");
    const patch = page.waitForRequest((r) => r.method() === "PATCH");
    await page.keyboard.press("Enter");
    await patch;
    await expect(input).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(writes).toEqual([
      `PATCH /api/chats/${CHAT_ID} {"title":"Share link expiry on main"}`,
    ]);

    writes.length = 0;
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.soft(input).toBeFocused();
    await input.focus();
    await page.keyboard.type("A title that is not saved");
    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.waitForTimeout(300);
    expect(writes).toEqual([]);
  });

  test("the chat page header opens delete", async ({ page }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, CHATS);
    await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
    await expect(
      page.getByRole("button", { name: "Allow once" }),
    ).toBeVisible();
    await tabTo(page, page.getByRole("button", { name: "Chat actions" }));
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await expect(
      dialog.getByText(
        `Claude stops first. The chat "${CHATS[0].title}" in Dispatch is deleted.`,
        { exact: false },
      ),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(writes).toEqual([]);
  });

  test("the palette Chats group opens a chat with Enter", async ({ page }) => {
    await page.clock.setFixedTime(now);
    await historyRoutes(page, HISTORY);
    await page.goto(`${seeded}/#/chat`);
    const search = page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("button", { name: "Search chats" });
    await expect(search).toBeVisible();
    await tabTo(page, search);
    await page.keyboard.press("Enter");
    const box = page.getByRole("combobox", { name: "Search chats" });
    await expect(box).toBeFocused();
    await page.keyboard.type("retries");
    await expect(page.getByRole("option")).toHaveText([NEEDS_YOU_TITLE]);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`#/chat/${CHAT_ID}`));
    await expect(box).toHaveCount(0);
  });

  test("a sidebar chat row deletes with the keyboard", async ({ page }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, HISTORY);
    await page.goto(`${seeded}/#/chat`);
    const nav = page.getByRole("navigation", { name: "Primary" });
    const scratch = nav.getByRole("button", {
      name: `Actions for ${SCRATCH_TITLE}`,
    });
    await expect(scratch).toBeAttached();

    await tabTo(page, scratch);
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await tabTo(page, dialog.getByRole("button", { name: "Delete chat" }));
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(nav.getByTitle(SCRATCH_TITLE, { exact: true })).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(writes).toEqual([`DELETE /api/chats/${HISTORY[4].id}`]);
  });

  test("a delete of the open chat goes to the chat home with no load error", async ({
    page,
  }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, CHATS);
    await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
    await expect(
      page.getByRole("button", { name: "Allow once" }),
    ).toBeVisible();
    await page.evaluate(() => {
      const state = window as unknown as { sawLoadError: boolean };
      const check = () => {
        if (document.body.textContent.includes("Couldn't load this chat")) {
          state.sawLoadError = true;
        }
      };
      state.sawLoadError = false;
      check();
      new MutationObserver(check).observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    });

    await tabTo(page, page.getByRole("button", { name: "Chat actions" }));
    await page.keyboard.press("Enter");
    await page.keyboard.press("End");
    await expect(page.getByRole("menuitem", { name: "Delete" })).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("alertdialog");
    await tabTo(page, dialog.getByRole("button", { name: "Delete chat" }));
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/chat(\?.*)?$/);
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(500);
    expect(writes).toEqual([`DELETE /api/chats/${CHAT_ID}`]);
    expect(
      await page.evaluate(
        () => (window as unknown as { sawLoadError: boolean }).sawLoadError,
      ),
    ).toBe(false);
  });

  test("the chat page header pins the chat", async ({ page }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, CHATS);
    await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
    await expect(
      page.getByRole("button", { name: "Allow once" }),
    ).toBeVisible();
    const trigger = page.getByRole("button", { name: "Chat actions" });

    await tabTo(page, trigger);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("menuitem", { name: "Pin" })).toBeFocused();
    const patch = page.waitForResponse((r) => r.request().method() === "PATCH");
    await page.keyboard.press("Enter");
    await patch;
    expect(writes).toEqual([`PATCH /api/chats/${CHAT_ID} {"pinned":true}`]);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("menuitem", { name: "Unpin" })).toBeVisible();
  });

  test("a delete that another tab did first closes as done", async ({
    page,
  }) => {
    await page.clock.setFixedTime(now);
    const writes = await historyRoutes(page, HISTORY, 404);
    await page.goto(`${seeded}/#/chat`);
    await openDelete(page, PICKED_TITLE, "is deleted");
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Delete chat" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(
      page
        .getByRole("navigation", { name: "Primary" })
        .getByTitle(PICKED_TITLE, { exact: true }),
    ).toHaveCount(0);
    expect(writes).toEqual([`DELETE /api/chats/${HISTORY[5].id}`]);
  });

  for (const where of ["sidebar", "list page"] as const) {
    test(`the row menu trigger gets the focus after a rename in the ${where}`, async ({
      page,
    }) => {
      await page.clock.setFixedTime(now);
      await historyRoutes(page, HISTORY);
      await page.goto(`${seeded}/#/${where === "sidebar" ? "chat" : "chats"}`);
      const region =
        where === "sidebar"
          ? page.getByRole("navigation", { name: "Primary" })
          : page.locator(".scroll-stable-y");
      const input = region.getByRole("textbox", { name: "Chat title" });
      const rename = async (title: string) => {
        const trigger = region.getByRole("button", {
          name: `Actions for ${title}`,
        });
        await expect(trigger).toBeAttached();
        await tabTo(page, trigger);
        await page.keyboard.press("Enter");
        await expect(
          page.getByRole("menuitem", { name: "Rename" }),
        ).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(input).toBeFocused();
      };

      await rename(PICKED_TITLE);
      await page.keyboard.type(`${PICKED_TITLE} now`);
      await page.keyboard.press("Enter");
      await expect(input).toHaveCount(0);
      await expect(
        region.getByRole("button", { name: `Actions for ${PICKED_TITLE} now` }),
      ).toBeFocused();

      await rename(FLAKY_TITLE);
      await page.keyboard.type(" not saved");
      await page.keyboard.press("Escape");
      await expect(input).toHaveCount(0);
      await expect(
        region.getByRole("button", { name: `Actions for ${FLAKY_TITLE}` }),
      ).toBeFocused();
    });
  }

  test("Show all chats opens the chat list", async ({ page }) => {
    await page.clock.setFixedTime(now);
    await historyRoutes(page, MANY);
    await page.goto(`${seeded}/#/chat`);
    const showAll = page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("button", { name: "Show all chats" });
    await expect(showAll).toBeVisible();
    await tabTo(page, showAll);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#\/chats(\?.*)?$/);
  });

  for (const input of ["click", "keyboard"] as const) {
    test(`the collapsed Chats icon opens the chat list by ${input}`, async ({
      page,
    }) => {
      await page.clock.setFixedTime(now);
      await page.addInitScript(() =>
        localStorage.setItem("dsp.nav", "collapsed"),
      );
      await historyRoutes(page, HISTORY);
      await page.goto(`${seeded}/#/chat`);
      const chats = page
        .getByRole("navigation", { name: "Primary" })
        .getByRole("button", { name: "Chats", exact: true });
      await expect(chats).toBeVisible();
      await expect(chats).not.toHaveAttribute("aria-current", "page");
      if (input === "click") {
        await chats.click();
      } else {
        await tabTo(page, chats);
        await page.keyboard.press("Enter");
      }
      await expect(page).toHaveURL(/#\/chats(\?.*)?$/);
      await expect(chats).toHaveAttribute("aria-current", "page");
    });
  }
});

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} 1440 collapsed rail`, () => {
    test.use({ colorScheme: theme, viewport: { width: 1440, height: 900 } });

    for (const [name, url, ready] of [
      [
        "chat-rail-home",
        `${seeded}/#/chat`,
        (page: Page) =>
          expect(page.getByText("What do you want to work on?")).toBeVisible(),
      ],
      [
        "chat-rail-list",
        `${seeded}/#/chats`,
        (page: Page) =>
          expect(
            page.locator(".scroll-stable-y").getByTitle(PICKED_TITLE, {
              exact: true,
            }),
          ).toBeVisible(),
      ],
    ] as const) {
      test(name, async ({ page }) => {
        await page.clock.install({ time: now });
        await page.clock.setFixedTime(now);
        await page.addInitScript((value) => {
          localStorage.setItem("dsp.theme", value);
          localStorage.setItem("dsp.nav", "collapsed");
        }, theme);
        await historyRoutes(page, HISTORY);
        const accounts = page.waitForResponse("**/api/accounts");
        await page.goto(url);
        await accounts;
        await expect(page.locator("div.z-9999")).toHaveCount(0);
        await ready(page);
        await expect(
          page.locator('[role="status"][aria-live="polite"]:empty'),
        ).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expectNoSideScroll(page);
        await expect(page).toHaveScreenshot(`${name}-${theme}-1440.png`, {
          mask: [
            page.getByRole("button", { name: /^Claude account/ }),
            page.locator('[role="status"][aria-live="polite"]'),
          ],
        });
      });
    }
  });
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
]) {
  test.describe(`phone reach ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("the home composer and Send are in view, over the bottom bar", async ({
      page,
    }) => {
      await page.clock.setFixedTime(now);
      await historyRoutes(page, HISTORY);
      await page.goto(`${seeded}/#/chat`);
      await expect(
        page.getByText("What do you want to work on?"),
      ).toBeInViewport();
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("button", { name: "Send" })).toBeInViewport({
        ratio: 1,
      });
      await expect(page.locator('nav[aria-label="Primary"]')).toHaveCSS(
        "height",
        "64px",
      );
    });

    test("an open approval keeps Allow once, Deny and Stop in reach", async ({
      page,
    }) => {
      await page.clock.setFixedTime(now);
      await historyRoutes(page, CHATS);
      await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
      const composer = page.getByRole("textbox", { name: "Message Claude" });
      await expect(
        page.getByRole("button", { name: "Allow once" }),
      ).toBeVisible();
      const bar = page.locator('nav[aria-label="Primary"]');
      await expect(bar).toHaveJSProperty("inert", true);
      await expect(bar).toHaveCSS("height", "0px");
      const last = page.getByRole("button", { name: "Stop", exact: true });
      for (const target of [
        page.getByRole("button", { name: "Allow once" }),
        page.getByRole("button", { name: "Deny" }),
        last,
      ]) {
        await target.scrollIntoViewIfNeeded();
        await expect(target).toBeInViewport({ ratio: 1 });
        await expect(composer).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      const lastBox = await last.boundingBox();
      const statusBar = await page
        .getByTestId("session-status-bar")
        .boundingBox();
      if (!lastBox || !statusBar)
        throw new Error("Expected boxes for the last control and status bar");
      const bottom = lastBox.y + lastBox.height;
      expect(statusBar.y - bottom).toBeLessThan(32);
      expect(statusBar.height).toBeLessThan(28);
      expect(viewport.height - bottom - statusBar.height).toBeLessThan(32);
    });

    test("a bar hidden by a scroll on the home shows again after an open chat", async ({
      page,
    }) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.clock.setFixedTime(now);
      await historyRoutes(page, CHATS);
      await page.goto(`${seeded}/#/chat`);
      const heading = page.getByText("What do you want to work on?");
      await expect(heading).toBeVisible();
      const bar = page.locator('nav[aria-label="Primary"]');
      await expect(bar).toHaveJSProperty("inert", false);
      const scroller = heading.locator(
        "xpath=ancestor::*[contains(@class, 'overflow-y-auto')][1]",
      );
      await scroller.evaluate((el) => {
        el.style.justifyContent = "flex-start";
      });
      await heading.locator("..").evaluate((el) => {
        el.style.minHeight = "3000px";
      });
      await expect(async () => {
        for (const top of [80, 400]) {
          await scroller.evaluate(async (el, value) => {
            el.scrollTop = value;
            await new Promise((done) =>
              requestAnimationFrame(() => requestAnimationFrame(done)),
            );
          }, top);
        }
        expect(await bar.evaluate((el) => el.hasAttribute("inert"))).toBe(true);
      }).toPass();
      await expect(bar).toHaveCSS("height", "0px");
      await page.evaluate((id) => {
        location.hash = `#/chat/${id}`;
      }, CHAT_ID);
      await expect(
        page.getByText("Want me to open a pull request?"),
      ).toBeVisible();
      await page.evaluate(() => {
        location.hash = "#/chat";
      });
      await expect(heading).toBeVisible();
      await expect(bar).toHaveJSProperty("inert", false);
      await expect(bar).toHaveCSS("height", "64px");
    });
  });
}

const TODO_CARD = "v-todo";
const TODO_TITLE = "Todo ticket";
const REVIEW_CARD = "v-review";
const REVIEW_TITLE = "Ticket in review";

const DRAFT = {
  title: DETAIL.title,
  description: `Find why the share link expiry test fails on main.\n\nLast answer from Claude:\nThe test reads the server clock, so it fails after midnight UTC.\n\nFolder: ${FOLDER}`,
};

const LINKED: ChatDetail = {
  ...DETAIL,
  fromCardId: TODO_CARD,
  ticketIds: [REVIEW_CARD],
  links: [
    {
      cardId: TODO_CARD,
      board: DEFAULT_BOARD_KEY,
      title: TODO_TITLE,
      kind: "from",
    },
    {
      cardId: REVIEW_CARD,
      board: DEFAULT_BOARD_KEY,
      title: REVIEW_TITLE,
      kind: "ticket",
    },
  ],
};

const LINKED_CHATS: ChatSummary[] = [
  { ...CHATS[0], fromCardId: TODO_CARD },
  CHATS[1],
  { ...CHATS[2], ticketIds: [TODO_CARD] },
];

/** The event stream stays open, because an aborted stream shows "Disconnected, reconnecting" after a timer. The routes are registered after the catch-all, because the last registered route runs first. */
async function linkRoutes(page: Page, detail: ChatDetail = DETAIL) {
  const writes: { path: string; body: unknown }[] = [];
  await chatRoutes(page, LINKED_CHATS);
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route(
    (url) => url.pathname === `/api/chats/${CHAT_ID}`,
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: detail })
        : route.abort(),
  );
  await page.route(
    (url) => url.pathname === `/api/chats/${CHAT_ID}/ticket-draft`,
    (route) => route.fulfill({ json: DRAFT }),
  );
  await page.route(
    (url) =>
      url.pathname === `/api/chats/${CHAT_ID}/ticket` ||
      url.pathname === "/api/chats",
    (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.fallback();
      const path = new URL(request.url()).pathname;
      writes.push({ path, body: request.postDataJSON() as unknown });
      return path === "/api/chats"
        ? route.abort()
        : route.fulfill({
            status: 201,
            json: { cardId: REVIEW_CARD, board: "LOCAL" },
          });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith("/api/workspace-folders"),
    (route) =>
      route.fulfill({
        json: { folders: [FOLDER, "/Users/visual/code/api"], lastUsed: null },
      }),
  );
  await page.route(
    (url) => url.pathname === "/api/stream",
    () => undefined,
  );
  return writes;
}

async function openMakeTicket(page: Page) {
  await page.getByRole("button", { name: "Chat actions" }).click();
  await page.getByRole("menuitem", { name: "Make a ticket" }).click();
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await expect(dialog.getByLabel("Description")).toHaveValue(DRAFT.description);
  await expect(dialog.getByText("Reading the chat.")).toHaveCount(0);
  return dialog;
}

async function expectCardPanel(page: Page, title: string) {
  await expect(
    page.getByRole("heading", { level: 1, name: title, exact: true }),
  ).toBeVisible();
}

const linkScreens: {
  name: string;
  url: string;
  detail?: ChatDetail;
  ready: (page: Page) => Promise<void>;
}[] = [
  {
    name: "chat-make-ticket",
    url: `${seeded}/#/chat/${CHAT_ID}`,
    ready: async (page) => {
      const dialog = await openMakeTicket(page);
      await expect(dialog.getByLabel("Title")).toHaveValue(DRAFT.title);
      await expect(
        dialog.getByRole("checkbox", { name: "Add a link to this chat" }),
      ).toBeChecked();
      await expect(
        dialog.getByRole("button", { name: "Regenerate" }),
      ).toHaveCount(0);
      await expect(
        dialog.getByRole("button", { name: "Create ticket" }),
      ).toBeEnabled();
    },
  },
  {
    name: "chat-ticket-toast",
    url: `${seeded}/#/chat/${CHAT_ID}`,
    ready: async (page) => {
      const dialog = await openMakeTicket(page);
      await dialog.getByRole("button", { name: "Create ticket" }).click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText("Ticket created")).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Open ticket" }),
      ).toBeVisible();
    },
  },
  {
    name: "chat-header-links",
    url: `${seeded}/#/chat/${CHAT_ID}`,
    detail: LINKED,
    ready: async (page) => {
      await expect(
        page.getByRole("button", { name: `From ticket ${TODO_TITLE}` }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: `Ticket ${REVIEW_TITLE}` }),
      ).toBeVisible();
    },
  },
  {
    name: "chat-home-from-ticket",
    url: `${seeded}/#/chat?from=${TODO_CARD}`,
    ready: async (page) => {
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toHaveValue(`${TODO_TITLE}\n\nDescription for ${TODO_TITLE}.`);
      await expect(page.getByRole("button", { name: /^Folder/ })).toHaveText(
        /app/,
      );
    },
  },
  {
    name: "card-detail-chats",
    url: `${seeded}/?card=${TODO_CARD}#/boards/LOCAL`,
    ready: async (page) => {
      await expectCardPanel(page, TODO_TITLE);
      const chats = page.getByRole("list", { name: "Linked chats" });
      await expect(
        chats.getByRole("button", { name: CHATS[0].title }),
      ).toBeVisible();
      await expect(
        chats.getByRole("button", { name: CHATS[2].title }),
      ).toBeVisible();
      await expect(
        chats.getByRole("button", { name: CHATS[1].title }),
      ).toHaveCount(0);
    },
  },
  {
    name: "card-detail-open-chat-menu",
    url: `${seeded}/?card=${TODO_CARD}#/boards/LOCAL`,
    ready: async (page) => {
      await expectCardPanel(page, TODO_TITLE);
      await page.getByRole("button", { name: "More", exact: true }).click();
      await expect(
        page.getByRole("menuitem", { name: "Open a chat" }),
      ).toBeVisible();
    },
  },
];

for (const theme of ["dark", "light"] as const) {
  for (const width of [390, 1440]) {
    test.describe(`${theme} ${width} chat and ticket`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of linkScreens) {
        test(screen.name, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript((value) => {
            localStorage.setItem("dsp.theme", value);
          }, theme);
          await linkRoutes(page, screen.detail);
          await page.goto(screen.url);
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await screen.ready(page);
          await expect(
            page.getByText("Disconnected, reconnecting"),
          ).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          await expectNoSideScroll(page);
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

test.describe("chat and ticket flows", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("Create sends the edited ticket with the link, and Open ticket opens the card over the chat", async ({
    page,
  }) => {
    const writes = await linkRoutes(page);
    await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
    const dialog = await openMakeTicket(page);
    await dialog.getByLabel("Title").fill("Fix the share link expiry");
    await dialog
      .getByRole("checkbox", { name: "Add a link to this chat" })
      .click();
    await dialog.getByRole("button", { name: "Create ticket" }).click();
    await expect(dialog).toBeHidden();
    expect(writes).toEqual([
      {
        path: `/api/chats/${CHAT_ID}/ticket`,
        body: {
          board: "LOCAL",
          title: "Fix the share link expiry",
          description: DRAFT.description,
          link: false,
        },
      },
    ]);
    await page.getByRole("button", { name: "Open ticket" }).click();
    await expectCardPanel(page, REVIEW_TITLE);
    await expect(page).toHaveURL(new RegExp(`#/chat/${CHAT_ID}`));
    await expect(page.getByText("Disconnected, reconnecting")).toHaveCount(0);
  });

  test("the board select starts on the board of the page, and Create sends that board", async ({
    page,
  }) => {
    const multiBoard = `http://127.0.0.1:${Number(process.env.DISPATCH_VISUAL_PORT) + 3}`;
    const writes = await linkRoutes(page);
    await page.goto(`${multiBoard}/#/chat/${CHAT_ID}?board=ORC`);
    const dialog = await openMakeTicket(page);
    await expect(dialog.getByRole("combobox", { name: "Board" })).toHaveText(
      "Operations",
    );
    await dialog.getByRole("button", { name: "Create ticket" }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].body).toMatchObject({ board: "ORC" });
  });

  test("a chat header link opens the card panel", async ({ page }) => {
    await linkRoutes(page, LINKED);
    await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
    await page
      .getByRole("button", { name: `From ticket ${TODO_TITLE}` })
      .click();
    await expectCardPanel(page, TODO_TITLE);
  });

  test("a sidebar row opens Make a ticket for its chat", async ({ page }) => {
    await linkRoutes(page);
    await page.goto(`${seeded}/#/chat`);
    await openRowMenu(page, CHATS[0].title);
    await page.getByRole("menuitem", { name: "Make a ticket" }).click();
    await expect(
      page.getByRole("dialog", { name: "New ticket" }).getByLabel("Title"),
    ).toHaveValue(DRAFT.title);
  });

  test("Open a chat in the card menu opens the chat home with the ticket, and Send names the card", async ({
    page,
  }) => {
    const writes = await linkRoutes(page);
    await page.goto(`${seeded}/?card=${TODO_CARD}#/boards/LOCAL`);
    await expectCardPanel(page, TODO_TITLE);
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Open a chat" }).click();
    await expect(page).toHaveURL(new RegExp(`#/chat\\?from=${TODO_CARD}$`));
    const input = page.getByRole("textbox", { name: "Message Claude" });
    await expect(input).toHaveValue(
      `${TODO_TITLE}\n\nDescription for ${TODO_TITLE}.`,
    );
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].body).toMatchObject({
      fromCardId: TODO_CARD,
      folder: FOLDER,
      text: `${TODO_TITLE}\n\nDescription for ${TODO_TITLE}.`,
    });
  });

  test("a chat home link to an unknown card opens an empty home", async ({
    page,
  }) => {
    await linkRoutes(page);
    await page.goto(`${seeded}/#/chat?from=no-such-card`);
    await expect(
      page.getByRole("textbox", { name: "Message Claude" }),
    ).toHaveValue("");
    await expect(page.getByRole("button", { name: /^Folder/ })).toHaveText(
      /Scratch folder/,
    );
  });

  for (const width of [390, 1440]) {
    test(`a card menu page link at ${width} leaves the panel, and one Back returns to the board`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await linkRoutes(page);
      await page.goto(`${seeded}/?card=${TODO_CARD}#/boards/LOCAL`);
      await expectCardPanel(page, TODO_TITLE);
      await page.getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("menuitem", { name: "Open a chat" }).click();
      await expect(page).toHaveURL(new RegExp(`#/chat\\?from=${TODO_CARD}$`));
      await expect(
        page.getByRole("textbox", { name: "Message Claude" }),
      ).toHaveValue(`${TODO_TITLE}\n\nDescription for ${TODO_TITLE}.`);
      await page.goBack();
      await expect(page).toHaveURL(/#\/boards\/LOCAL/);

      await page.goto(`${seeded}/?card=${TODO_CARD}#/boards/LOCAL`);
      await expectCardPanel(page, TODO_TITLE);
      if (width === 390) {
        await page.getByRole("button", { name: "More", exact: true }).click();
        await page.getByRole("menuitem", { name: "Ask about this" }).click();
      } else {
        await page.getByRole("button", { name: "Ask about this" }).click();
      }
      await expect(page).toHaveURL(/#\/ask/);
    });
  }

  test("a chat row in the card detail opens the chat", async ({ page }) => {
    await linkRoutes(page);
    await page.goto(`${seeded}/?card=${TODO_CARD}#/boards/LOCAL`);
    await expectCardPanel(page, TODO_TITLE);
    await page
      .getByRole("list", { name: "Linked chats" })
      .getByRole("button", { name: CHATS[0].title })
      .click();
    await expect(page).toHaveURL(new RegExp(`#/chat/${CHAT_ID}`));
  });
});

const accountScreens: {
  name: string;
  url: string;
  text: RegExp | null;
  open: boolean;
}[] = [
  {
    name: "chat-home-account",
    url: `${seeded}/#/chat`,
    text: null,
    open: false,
  },
  {
    name: "chat-page-account",
    url: `${seeded}/#/chat/${CHAT_ID}`,
    text: /Want me to open a pull request\?/,
    open: true,
  },
];

for (const theme of ["dark", "light"] as const) {
  for (const width of [320, 390, 1440]) {
    test.describe(`${theme} ${width} account`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const screen of accountScreens) {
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
          await page.route(
            (url) => url.pathname === "/api/stream",
            () => undefined,
          );
          await page.route(`**/api/chats/${CHAT_ID}`, (route) =>
            route.fulfill({
              json: {
                ...DETAIL,
                claudeAccountId: "a1",
                accountPinned: true,
              } satisfies ChatDetail,
            }),
          );
          await mockAccounts(page, now);
          await page.goto(screen.url);
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await expect(
            page.getByRole("textbox", { name: "Message Claude" }),
          ).toBeVisible();
          if (screen.text !== null) {
            await expect(page.getByText(screen.text)).toBeVisible();
          }
          const trigger = page
            .getByRole("button", { name: "Account: Default" })
            .locator("visible=true");
          await expect(trigger).toBeVisible();
          if (screen.open) {
            await trigger.click();
            await expect(
              page.getByRole("option", { name: /^Team/ }),
            ).toBeVisible();
          }
          await expect(
            page.getByText("Disconnected, reconnecting…"),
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

async function openStatusChat(
  page: Page,
  theme: "dark" | "light",
  width: number,
  usage: SessionUsage,
) {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.addInitScript(
    (value) => localStorage.setItem("dsp.theme", value),
    theme,
  );
  const chat = { ...CHATS[0], state: "idle" } satisfies ChatSummary;
  await chatRoutes(page, [chat], usage);
  await page.route((url) => url.pathname === "/api/stream", holdOpen);
  const base = `/api/chats/${CHAT_ID}`;
  await page.route(
    (url) => url.pathname === base,
    (route) =>
      route.fulfill({ json: { ...DETAIL, ...chat } satisfies ChatDetail }),
  );
  await page.route(
    (url) => url.pathname === `${base}/stream`,
    (route) =>
      route.fulfill({
        json: {
          ...STATUS,
          turn: "idle",
          requests: [],
        } satisfies StreamStatus,
      }),
  );
  await mockAccounts(page, now);
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
  await accounts;
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Message Claude" }),
  ).toBeVisible();
  const log = page.getByRole("log", { name: "Session conversation" });
  await expect(log.getByText("Want me to open a pull request?")).toBeVisible();

  if (width > 390) {
    await expect(
      page.locator('[data-slot="sidebar-footer"] [role="status"]'),
    ).toBeEmpty();
    await expect(
      page.getByRole("button", { name: /^Claude account/ }),
    ).toBeVisible();
  }
  await page.evaluate(() => document.fonts.ready);
}

for (const [theme, width] of [
  ["light", 1440],
  ["dark", 390],
] as const) {
  test.describe(`${theme} ${width} status preferences`, () => {
    test.use({ colorScheme: theme, viewport: { width, height: 900 } });
    const usage = {
      ...emptySessionUsage(),
      contextUsed: 12000,
      contextMax: 100000,
      costUsd: 0.42,
      branch: "feature/links",
    };
    test("chat-status-customize", async ({ page }) => {
      await openStatusChat(page, theme, width, usage);
      const trigger = page.getByRole("button", {
        name: "Customize status bar",
      });
      await trigger.click();
      const panel = page.getByRole("dialog", { name: "Customize status bar" });
      await expect(panel.getByRole("button", { name: "Reset" })).toBeVisible();
      await expect(page).toHaveScreenshot(
        `chat-status-customize-${theme}-${width}.png`,
      );
      const branch = panel.getByRole("checkbox", { name: "Branch" });
      await expect(branch).toBeChecked();
      await panel.getByRole("button", { name: "Move Branch up" }).click();
      await branch.uncheck();
      await panel.getByRole("button", { name: "Reset" }).click();
      await expect(branch).toBeChecked();
      const up = panel.getByRole("button", { name: "Move Effort up" });
      await up.focus();
      await up.press("Enter");
      await expect(up).toBeFocused();
      await expect(up).toBeDisabled();
      await up.press("Enter");
      await expect(up).toBeFocused();
      await expect(up).toBeDisabled();
      if (width === 1440)
        await page
          .getByRole("textbox", { name: "Message Claude" })
          .click({ position: { x: 10, y: 10 } });
      else await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    });
    if (width === 1440)
      test("chat-status-selection", async ({ page }) => {
        await page.addInitScript(() =>
          localStorage.setItem(
            "dsp.chat.status-values",
            JSON.stringify(["branch", "window-5h", "cost"]),
          ),
        );
        await openStatusChat(page, theme, width, usage);
        const bar = page.getByTestId("session-status-bar");
        await expect(bar.getByText("feature/links")).toBeVisible();
        await expect(bar).toContainText("5h 31%");
        await expect(page).toHaveScreenshot(
          "chat-status-selection-light-1440.png",
        );
      });
  });
}

test.describe("dark 320 status bar", () => {
  test.use({ colorScheme: "dark", viewport: { width: 320, height: 900 } });

  test("chat-status-tokens", async ({ page }) => {
    await openStatusChat(page, "dark", 320, {
      ...emptySessionUsage(),
      contextUsed: 12000,
      contextMax: null,
    });
    const bar = page.getByTestId("session-status-bar");
    const context = bar.getByRole("group", {
      name: "Context window, 12k tokens",
      exact: true,
    });
    const more = bar.getByRole("button", { name: "More session values" });
    await expect(
      context.getByText("12k tokens", { exact: true }),
    ).toBeVisible();
    await expect(more).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    const barBox = await bar.boundingBox();
    const contextBox = await context.boundingBox();
    const moreBox = await more.boundingBox();
    if (!barBox || !contextBox || !moreBox)
      throw new Error("Missing status bar layout");
    for (const box of [contextBox, moreBox]) {
      expect(box.x).toBeGreaterThanOrEqual(barBox.x);
      expect(box.y).toBeGreaterThanOrEqual(barBox.y);
      expect(box.x + box.width).toBeLessThanOrEqual(barBox.x + barBox.width);
      expect(box.y + box.height).toBeLessThanOrEqual(barBox.y + barBox.height);
    }
    expect(contextBox.x + contextBox.width).toBeLessThanOrEqual(moreBox.x);
    await expect(page).toHaveScreenshot("chat-status-tokens-dark-320.png");
  });
});

const ACTIVITY_CASES: {
  name: string;
  state: ChatSummary["state"];
  turn: StreamStatus["turn"];
  activity: { minutesAgo: number; items: object[] };
  text: RegExp;
}[] = [
  {
    name: "chat-activity-working",
    state: "working",
    turn: "running",
    activity: {
      minutesAgo: 0,
      items: [
        {
          kind: "status",
          label: "Effecting",
          detail: "4.7k tokens",
          thinking: true,
        },
        {
          kind: "tool",
          label: "Bash · npm run build",
          detail: "compiling example.test",
        },
      ],
    },
    text: /Running Bash · npm run build/,
  },
  {
    name: "chat-activity-advising",
    state: "working",
    turn: "running",
    activity: {
      minutesAgo: 0,
      items: [
        {
          kind: "status",
          label: "Effecting",
          detail: "4.7k tokens",
          thinking: true,
        },
        { kind: "model", label: "Advising using Fable 5.2" },
      ],
    },
    text: /Advising using Fable 5\.2/,
  },
  {
    name: "chat-activity-quiet",
    state: "working",
    turn: "running",
    activity: {
      minutesAgo: 7,
      items: [{ kind: "status", label: "Effecting" }],
    },
    text: /no output for 7 min/,
  },
  {
    name: "chat-activity-stopped",
    state: "needs_input",
    turn: "idle",
    activity: { minutesAgo: 0, items: [] },
    text: /^Needs input$/,
  },
];

async function openActivityChat(
  page: Page,
  c: (typeof ACTIVITY_CASES)[number],
  theme: "dark" | "light",
) {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.addInitScript((value) => {
    localStorage.setItem("dsp.theme", value);
  }, theme);
  const chat = { ...CHATS[0], state: c.state };
  await chatRoutes(page, [chat]);
  const base = `/api/chats/${CHAT_ID}`;
  await page.route(
    (url) => url.pathname === "/api/stream",
    () => undefined,
  );
  await page.route(
    (url) => url.pathname === base,
    (route) =>
      route.fulfill({
        json: { ...DETAIL, ...chat } satisfies ChatDetail,
      }),
  );
  await page.route(
    (url) => url.pathname === `${base}/stream`,
    (route) =>
      route.request().method() === "GET"
        ? route.fulfill({
            json: { ...STATUS, turn: c.turn, requests: [] },
          })
        : route.abort(),
  );
  await page.route(
    (url) => url.pathname === `${base}/transcript/stream`,
    (route) =>
      route.fulfill({
        contentType: "text/event-stream",
        body: `retry: 60000\nevent: activity\ndata: ${JSON.stringify({
          at: at(c.activity.minutesAgo),
          items: c.activity.items,
        })}\n\n`,
      }),
  );
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
  await accounts;
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  const composer = page.getByRole("textbox", {
    name: "Message Claude",
  });
  await expect(composer).toBeVisible();
  await expect(composer).toBeEnabled();
  const log = page.getByRole("log", { name: "Session conversation" });
  await expect(log.getByText("Want me to open a pull request?")).toBeVisible();
  if (c.turn === "running") {
    await expect(log.getByText("Effecting…", { exact: true })).toBeVisible();
  }
  await expect(log.getByText(c.text)).toBeVisible();
  await expect(page.getByText("Disconnected, reconnecting…")).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  return { composer, log };
}

test("only the commands popup may cover live activity in phone chat", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { composer, log } = await openActivityChat(
    page,
    ACTIVITY_CASES[0],
    "light",
  );
  await composer.fill("/");
  const menu = page.getByRole("listbox", { name: "Commands" });
  await expect(menu).toBeVisible();
  const boxes = [];
  for (const [name, target] of [
    ["status bar", page.getByTestId("session-status-bar")],
    [
      "live activity",
      log.getByText("Effecting…", { exact: true }).locator("../.."),
    ],
    ["commands", menu],
    ["Stop", page.getByRole("button", { name: "Stop", exact: true })],
  ] as const) {
    const box = await target.boundingBox();
    if (!box) throw new Error(`Missing box for ${name}`);
    for (const other of boxes) {
      if (name === "commands" && other.name === "live activity") continue;
      const a = other.box;
      expect
        .soft(
          a.x + a.width <= box.x ||
            box.x + box.width <= a.x ||
            a.y + a.height <= box.y ||
            box.y + box.height <= a.y,
          `${other.name} overlaps ${name}`,
        )
        .toBe(true);
    }
    boxes.push({ name, box });
  }
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [390, 1440]) {
    test.describe(`${theme} ${width} activity line`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      for (const c of ACTIVITY_CASES) {
        test(c.name, async ({ page }) => {
          await openActivityChat(page, c, theme);
          await expect(page).toHaveScreenshot(
            `${c.name}-${theme}-${width}.png`,
            { mask: [page.getByRole("button", { name: /^Claude account/ })] },
          );
        });
      }
    });
  }
}

test("a permission answer leaves the next request without a focused option", async ({
  page,
}) => {
  await historyRoutes(page, CHATS);
  const base = `/api/chats/${CHAT_ID}/stream`;
  const first = STATUS.requests[0];
  const requests = [
    first,
    { ...first, id: "req-2", summary: "Second command" },
  ];
  const answers: unknown[] = [];
  await page.route(
    (url) => url.pathname === base,
    (route) => route.fulfill({ json: { ...STATUS, requests } }),
  );
  await page.route(
    (url) => url.pathname.startsWith(base + "/requests/"),
    async (route) => {
      answers.push(route.request().postDataJSON());
      requests.shift();
      await route.fulfill({ status: 204 });
    },
  );
  await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
  const panel = page.locator("[data-request-panel]");
  await expect(panel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel).toContainText(first.summary);
  await panel.getByRole("button", { name: "Allow once" }).click();
  await expect(panel).toContainText("Second command");
  await expect(panel).toBeFocused();
  for (const key of ["Enter", "Space"]) {
    await page.keyboard.press(key);
    await expect(panel).toBeFocused();
  }
  const reason = panel.getByRole("textbox");
  await reason.fill("Leave the file alone");
  await reason.press("End");
  await reason.press("Enter");
  await expect(reason).toHaveValue("Leave the file alone\n");
  await expect(reason).toBeFocused();
  expect(answers).toEqual([{ choice: "allow_once" }]);
  await reason.pressSequentially("Read only");
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: "Allow once" })).toBeFocused();
  await panel.getByRole("button", { name: "Deny" }).press("Enter");
  await expect(panel).toHaveCount(0);
  expect(answers).toEqual([
    { choice: "allow_once" },
    { choice: "deny", message: "Leave the file alone\nRead only" },
  ]);
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`${theme} ${width} permission mode`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const state of [
        "idle",
        "new chat",
        "permission line",
        "unknown mode",
        "menu",
        "running",
        "request",
        "saving",
        "failed",
        "codex",
        "long",
      ] as const) {
        test(state, async ({ page }) => {
          await page.clock.install({ time: now });
          await page.clock.setFixedTime(now);
          await page.addInitScript(
            (value) => localStorage.setItem("dsp.theme", value),
            theme,
          );
          const base = `/api/chats/${CHAT_ID}`;
          const codex = state === "codex";
          const running = state === "running" || state === "request";
          const detail: ChatDetail = {
            ...DETAIL,
            state:
              state === "request"
                ? "permission_prompt"
                : running
                  ? "working"
                  : "idle",
            permissionMode: "ask",
            provider: codex ? "codex" : undefined,
          };
          if (state === "permission line") {
            detail.permissionMode = "auto";
            detail.permissionChanges = [{ from: "ask", to: "auto", at: at(0) }];
          }
          if (state === "unknown mode")
            Reflect.set(detail, "permissionMode", "unexpected");
          await chatRoutes(page, [detail]);
          await page.route((url) => url.pathname === "/api/stream", holdOpen);
          await mockAccounts(page, now);
          await page.route("**/api/**", (route) =>
            route.request().method() === "GET"
              ? route.fallback()
              : route.abort(),
          );
          await page.route("**" + base, (route) =>
            route.fulfill({ json: detail }),
          );
          await page.route("**" + base + "/stream", (route) =>
            route.fulfill({
              json: {
                ...STATUS,
                turn: running ? "running" : "idle",
                requests: state === "request" ? STATUS.requests : [],
                ...(codex && { provider: "codex", agentLabel: "Codex" }),
              },
            }),
          );
          if (codex) {
            await page.route("**/api/providers/models", (route) =>
              route.fulfill({
                json: [
                  {
                    id: "codex",
                    label: "Codex",
                    state: "ready",
                    models: [
                      { value: "gpt-5", label: "GPT-5", efforts: ["high"] },
                    ],
                  },
                ],
              }),
            );
            await page.route("**" + base + "/model", (route) =>
              route.fulfill({
                json: { ...MODEL, model: "gpt-5", options: [] },
              }),
            );
            await page.route("**" + base + "/transcript*", (route) =>
              route.fulfill({
                json: {
                  found: true,
                  sessionId: CHAT_ID,
                  format: { unknownCount: 0 },
                  events: [],
                  hasOlder: false,
                  generation: "chat",
                  rev: 1,
                },
              }),
            );
          }
          await page.route("**" + base + "/permission-mode", (route) => {
            expect(route.request().method()).toBe("PUT");
            expect(route.request().postDataJSON()).toEqual({
              permissionMode: state === "long" ? "acceptEdits" : "auto",
            });
            if (state === "long") {
              detail.permissionMode = "acceptEdits";
              return route.fulfill({ json: detail });
            }
            if (state === "saving") return;
            return route.fulfill({
              status: 500,
              json: { error: "chat-permission-save-failed" },
            });
          });
          const accounts = page.waitForResponse("**/api/accounts");
          await page.goto(
            state === "new chat"
              ? `${seeded}/#/chat`
              : `${seeded}/#/chat/${CHAT_ID}`,
          );
          await accounts;
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          const button = page.getByRole("button", { name: /^Permissions:/ });
          const expectMode = async (label: string) => {
            await expect(button).toHaveAccessibleName("Permissions: " + label);
            if (width === 1440) await expect(button).toHaveText(label);
          };
          await expect(button).toBeVisible();
          if (width > 390)
            await expect(
              page.locator('[data-slot="sidebar-footer"] [role="status"]'),
            ).toBeEmpty();
          if (!codex && state !== "new chat")
            await expect(
              page.getByText("Want me to open a pull request?"),
            ).toBeVisible();
          if (state === "permission line")
            await expect(
              page.getByText("Permissions changed from Supervised to Auto.", {
                exact: true,
              }),
            ).toBeVisible();
          if (state === "unknown mode") {
            await expectMode("Supervised");
            await expect(
              page.locator("p").getByText("Supervised", { exact: true }),
            ).toBeVisible();
          }
          if (running || codex) await expect(button).toBeDisabled();
          else await expect(button).toBeEnabled();
          if (codex) {
            await expectMode("Supervised");
            await expect(
              page.getByRole("textbox", { name: "Message Codex" }),
            ).toBeVisible();
          }
          if (state === "long") {
            await button.click();
            await page
              .getByRole("menuitemradio", { name: /Auto-accept edits/ })
              .click();
            await expectMode("Auto-accept edits");
            await expect(
              page.locator("p").getByText("Auto-accept edits", { exact: true }),
            ).toBeVisible();
          }
          if (running)
            await expect(
              page.getByText(
                "Stop the current turn to change the permission mode.",
              ),
            ).toBeVisible();
          if (state === "request")
            await expect(
              page.locator("[data-request-panel]").first(),
            ).toBeVisible();
          if (
            state === "menu" ||
            state === "new chat" ||
            state === "saving" ||
            state === "failed"
          ) {
            await button.click();
            const items = page.getByRole("menuitemradio");
            await expect(items).toHaveCount(4);
            if (state === "failed" || state === "saving") {
              await items.filter({ hasText: "routine actions" }).click();
              await expect(
                page.getByText(
                  state === "saving"
                    ? "Saving permissions…"
                    : "Could not save permissions. Try again.",
                ),
              ).toBeVisible();
            }
          }
          await expectNoSideScroll(page);
          await page.evaluate(() => document.fonts.ready);
          await expect(
            page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
          ).toHaveCount(0);
          await expect(page).toHaveScreenshot(
            `chat-permissions-${state.replace(" ", "-")}-${theme}-${width}.png`,
          );
        });
      }
    });
  }
}

test("the permission menu refreshes on open and refusal and clears stale errors after a queue change", async ({
  page,
}) => {
  const base = "/api/chats/" + CHAT_ID;
  const detail: ChatDetail = {
    ...DETAIL,
    state: "idle",
    permissionMode: "ask",
  };
  const status: StreamStatus = { ...STATUS, turn: "idle", requests: [] };
  await chatRoutes(page, [detail]);
  await page.route("**" + base, (route) => route.fulfill({ json: detail }));
  await page.route("**" + base + "/stream", (route) =>
    route.fulfill({ json: status }),
  );
  await page.route("**" + base + "/permission-mode", (route) => {
    detail.permissionMode = "acceptEdits";
    return route.fulfill({ status: 409, json: { error: "messages-waiting" } });
  });
  await page.goto(seeded + "/#/chat/" + CHAT_ID);
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  const button = page.getByRole("button", {
    name: /^Permissions:/,
    includeHidden: true,
  });
  await expect(button).toHaveText("Supervised");
  detail.permissionMode = "auto";
  await button.click();
  await expect(button).toHaveText("Auto");
  const fullAccess = page.getByRole("menuitemradio", { name: /Full access/ });
  await fullAccess.click();
  await expect(fullAccess).toBeHidden();
  await expect(button).toHaveText("Auto-accept edits");
  const message = page.getByText(/Wait for the messages to finish/);
  await expect(message).toBeVisible();
  status.queued = 1;
  await expect(button).toBeDisabled();
  status.queued = 0;
  await expect(button).toBeEnabled();
  await expect(message).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`Codex fallback ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      test("the opening notice fits the conversation", async ({ page }) => {
        await page.clock.install({ time: now });
        await page.clock.setFixedTime(now);
        await page.addInitScript(
          (value) => localStorage.setItem("dsp.theme", value),
          theme,
        );
        const text =
          "Claude is at its usage limit. This chat started on Codex. To use Claude, pick it in a new chat when the limit resets.";
        const chat = {
          ...DETAIL,
          state: "idle",
          provider: "codex",
        } satisfies ChatDetail;
        await chatRoutes(page, [chat]);
        await mockAccounts(page, now);
        const base = `/api/chats/${CHAT_ID}`;
        const data: Record<string, unknown> = {
          [base]: chat,
          [`${base}/stream`]: { ...STATUS, requests: [], turn: "idle" },
          [`${base}/model`]: { ...MODEL, model: null, options: [] },
          [`${base}/transcript`]: {
            found: true,
            sessionId: CHAT_ID,
            generation: "codex",
            rev: 2,
            hasOlder: false,
            format: { unknownCount: 0 },
            events: [
              { type: "notice", id: "intro", seq: 0, text },
              { type: "user", id: "first", seq: 1, text: chat.title },
            ],
          },
        };
        await page.route(
          (url) => url.pathname in data,
          (route) =>
            route.fulfill({
              json: data[new URL(route.request().url()).pathname],
            }),
        );
        await page.goto(`${seeded}/#/chat/${CHAT_ID}`);
        const log = page.getByRole("log", { name: "Session conversation" });
        await expect(log.getByText(text, { exact: true })).toBeInViewport();
        await expectNoSideScroll(page);
        await expect(
          page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
        ).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expect(log).toHaveScreenshot(
          `codex-notice-${theme}-${width}.png`,
        );
      });
    });
  }
}
