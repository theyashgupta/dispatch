import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const multiBoard = `http://127.0.0.1:${Number(process.env.DISPATCH_VISUAL_PORT) + 3}`;
const CARD_TITLE = "In progress ticket with a session";
const routes = [
  ...new Set(
    [
      ...readFileSync("src/web/routeTree.gen.ts", "utf8").matchAll(
        /fullPath: '\/([a-z-]+)\/\{-\$id\}'/g,
      ),
    ].map((m) => m[1]),
  ),
];

test("the route tree lists 17 page routes", () => {
  expect(routes).toHaveLength(17);
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test(`every route is clean in ${theme} at ${width}`, async ({ page }) => {
      test.setTimeout(180_000);
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme: theme });
      await page.addInitScript((value) => {
        localStorage.setItem("dsp.theme", value);
      }, theme);
      await page.route("**/api/**", (route) =>
        route.request().method() === "GET" ? route.fallback() : route.abort(),
      );
      const errors: string[] = [];
      let current = "";
      page.on("console", (msg) => {
        if (msg.type() === "error")
          errors.push(`${current} console: ${msg.text()}`);
      });
      page.on("pageerror", (err) =>
        errors.push(`${current} pageerror: ${err.message}`),
      );
      for (const route of routes) {
        current = route;
        await page.goto(`${seeded}/?sweep=${route}#/${route}`);
        await expect(page.locator("div.z-9999")).toHaveCount(0);
        await expect(
          page.getByRole("heading", { level: 1 }).first(),
        ).toBeVisible();
        await page.waitForTimeout(500);
      }
      expect(errors).toEqual([]);
    });
  }
}

test("the theme control flips the live theme and stores it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem("dsp.theme", "dark");
  });
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console: ${msg.text()}`);
  });
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));

  await page.goto(`${seeded}/#/boards/LOCAL`);
  const html = page.locator("html");
  await expect(page.getByText("Todo ticket").first()).toBeVisible();
  await expect(html).toHaveAttribute("data-theme", "dark");

  await page.getByRole("button", { name: "Settings" }).first().click();
  await page.getByRole("tab", { name: "Appearance" }).click();
  await page
    .getByRole("group", { name: "Theme" })
    .getByRole("button", { name: "Light" })
    .click();

  await expect(html).toHaveAttribute("data-theme", "light");
  expect(await page.evaluate(() => localStorage.getItem("dsp.theme"))).toBe(
    "light",
  );
  expect(errors).toEqual([]);
});

/**
 * Keep the seeded server unchanged: reads pass, every write aborts.
 */
const readOnly = (page: Page) =>
  page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );

/**
 * Wait until the boot splash is gone and a page heading shows, so every redirect has run.
 */
const settled = async (page: Page) => {
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  await expect(page.getByRole("heading").first()).toBeVisible();
};

const hashOf = (page: Page) => new URL(page.url()).hash;

const home = (page: Page) =>
  page.getByRole("heading", { name: "What do you want to work on?" });

test.describe("entry URLs", () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test.beforeEach(({ page }) => readOnly(page));

  test("a bare URL opens the chat home", async ({ page }) => {
    await page.goto(`${seeded}/`);
    await settled(page);
    await expect(home(page)).toBeVisible();
    expect(hashOf(page)).toBe("#/chat");
  });

  test("a stale stored route does not override the chat home", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("dsp.route", "#/archive");
    });
    await page.goto(`${seeded}/`);
    await settled(page);
    await expect(home(page)).toBeVisible();
    expect(hashOf(page)).toBe("#/chat");
    expect(
      await page.evaluate(() => localStorage.getItem("dsp.route")),
    ).toBeNull();
  });

  test("a board search typed on the root hash in a live tab keeps the board on the chat home", async ({
    page,
  }) => {
    await page.goto(`${multiBoard}/#/chat`);
    await settled(page);
    await expect(home(page)).toBeVisible();
    expect(hashOf(page)).toBe("#/chat");
    await page.evaluate(() => {
      location.hash = "#/?board=ORC&from=push";
    });
    await expect.poll(() => hashOf(page).split("?")[0]).toBe("#/chat");
    await expect(home(page)).toBeVisible();
    const query = new URLSearchParams(hashOf(page).split("?")[1]);
    expect(query.get("board")).toBe("ORC");
    expect(query.get("from")).toBe("push");
  });

  test("a remembered non-default board settles on the chat home", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem("dsp.board", "ORC");
    });
    const hashes: string[] = [];
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) hashes.push(new URL(frame.url()).hash);
    });
    await page.goto(`${multiBoard}/`);
    await settled(page);
    await expect(home(page)).toBeVisible();
    await expect.poll(() => hashOf(page)).toBe("#/chat?board=ORC");
    const seen = hashes.length;
    await page.waitForTimeout(1500);
    expect(hashOf(page)).toBe("#/chat?board=ORC");
    expect(hashes).toHaveLength(seen);
  });

  test("a push link on a bare URL opens the card on the board", async ({
    page,
  }) => {
    await page.goto(`${seeded}/?card=v-prog`);
    await settled(page);
    await expect(page.locator(`h1[title="${CARD_TITLE}"]`)).toBeVisible();
    const url = new URL(page.url());
    expect(url.searchParams.has("card")).toBe(false);
    expect(url.hash).toBe("#/boards/LOCAL");
  });

  test("a push message while the chat home is open opens the card", async ({
    page,
  }) => {
    await page.goto(`${seeded}/`);
    await settled(page);
    await expect(home(page)).toBeVisible();
    await page.evaluate(() => {
      navigator.serviceWorker.dispatchEvent(
        new MessageEvent("message", {
          data: { type: "dsp-open-card", cardId: "v-prog" },
        }),
      );
    });
    await expect(page.locator(`h1[title="${CARD_TITLE}"]`)).toBeVisible();
    expect(hashOf(page)).toBe("#/chat");
  });

  test("a root hash typed in a live tab opens the chat home", async ({
    page,
  }) => {
    await page.goto(`${seeded}/#/boards/LOCAL`);
    await settled(page);
    await expect(page.getByText("Todo ticket").first()).toBeVisible();
    await page.evaluate(() => {
      location.hash = "#/";
    });
    await expect(home(page)).toBeVisible();
    await expect.poll(() => hashOf(page)).toBe("#/chat");
  });

  test("every old URL keeps its final hash", async ({ page }) => {
    test.setTimeout(180_000);
    const cases: [string, string][] = [
      ...routes.map((route): [string, string] => [
        `#/${route}`,
        route === "board"
          ? "#/boards/LOCAL"
          : route === "inbox"
            ? "#/boards/LOCAL/inbox"
            : `#/${route}`,
      ]),
      ["#/boards", "#/boards"],
      ["#/boards/LOCAL", "#/boards/LOCAL"],
      ["#/boards/LOCAL/inbox", "#/boards/LOCAL/inbox"],
      ["#/boards/LOCAL/settings", "#/boards/LOCAL/settings"],
      ["#/sessions", "#/boards"],
      ["#/workspace", "#/boards/LOCAL"],
      ["#/nope", "#/boards/LOCAL"],
    ];
    const headings: Record<string, RegExp> = {
      "#/nope": /^Board( ·|$)/,
      "#/workspace": /^Board( ·|$)/,
      "#/sessions": /^Boards$/,
      "#/inbox": /^Inbox( ·|$)/,
    };
    for (const [entry, final] of cases) {
      await page.goto("about:blank");
      await page.goto(`${seeded}/${entry}`);
      await settled(page);
      await expect.poll(() => hashOf(page), { message: entry }).toBe(final);
      if (entry in headings) {
        await expect(
          page.getByRole("heading", { level: 1 }).first(),
          entry,
        ).toHaveText(headings[entry]);
      }
      if (entry === "#/nope" || entry === "#/workspace") {
        await expect(
          page.getByText("Todo ticket").first(),
          entry,
        ).toBeVisible();
      }
    }
  });

  test("a push link with a page hash keeps the page and drops the card", async ({
    page,
  }) => {
    await page.goto(`${seeded}/?card=v-prog#/chat`);
    await settled(page);
    await expect(home(page)).toBeVisible();
    const url = new URL(page.url());
    expect(url.searchParams.has("card")).toBe(false);
    expect(url.hash).toBe("#/chat");
    await page.waitForTimeout(1000);
    await expect(page.locator(`h1[title="${CARD_TITLE}"]`)).toHaveCount(0);
  });
});
