import { expect, test, type Page } from "@playwright/test";

const port = Number(process.env.DISPATCH_VISUAL_PORT);
const multiBoard = `http://127.0.0.1:${port + 3}`;

/**
 * Stub the draft and create calls and return the boards that the create calls named.
 *
 * @remarks The draft stub keeps the real Claude CLI out of the run, and every other write aborts so the seeded boards stay unchanged.
 */
const stubTicketWrites = async (page: Page) => {
  const created: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") return route.fallback();
    const url = new URL(request.url());
    if (url.pathname === "/api/cards/draft")
      return route.fulfill({
        json: { title: "Stub title", description: "Stub description" },
      });
    if (url.pathname === "/api/cards") {
      created.push(url.searchParams.get("board") ?? "LOCAL");
      return route.fulfill({ status: 201, json: { id: "stub-card" } });
    }
    return route.abort();
  });
  return created;
};

const open = async (page: Page, hash: string) => {
  await page.goto(`${multiBoard}/#${hash}`);
  await expect(page.locator("div.z-9999")).toHaveCount(0);
};

const draftAndAccept = async (page: Page) => {
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await dialog
    .getByLabel("What do you want to build or fix?")
    .fill("A ticket from the spec");
  await dialog.getByRole("button", { name: "Generate ticket" }).click();
  await dialog.getByRole("button", { name: "Accept ticket" }).click();
  await expect(dialog).toBeHidden();
};

for (const width of [1440, 390, 320]) {
  test.describe(`width ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    test("the board header button makes the ticket on that board without a board select", async ({
      page,
    }) => {
      const created = await stubTicketWrites(page);
      await open(page, "/boards/ORC");
      const buttons = page.getByRole("button", { name: "New ticket" });
      await expect(buttons).toHaveCount(1);
      await expect(page.locator("header").getByRole("button")).toHaveText(
        "New ticket",
      );
      await buttons.click();
      const dialog = page.getByRole("dialog", { name: "New ticket" });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("combobox", { name: "Board" })).toHaveCount(
        0,
      );
      await draftAndAccept(page);
      expect(created).toEqual(["ORC"]);
    });
  });
}

test("the sidebar and the phone bars have no New ticket button off a board", async ({
  page,
}) => {
  await stubTicketWrites(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/boards/ORC/inbox");
  await expect(page.getByRole("button", { name: "New ticket" })).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 900 });
  const bar = page.locator('nav[aria-label="Primary"]');
  await expect(bar.getByRole("button")).toHaveText(["Today", "Inbox", "Board"]);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.getByRole("button", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New ticket" })).toHaveCount(0);
});

test("the shortcut on a board makes the ticket on that board", async ({
  page,
}) => {
  const created = await stubTicketWrites(page);
  await open(page, "/boards/ORC");
  await expect(page.getByText("Plain todo ticket").first()).toBeVisible();
  await page.keyboard.press("n");
  const dialog = page.getByRole("dialog", { name: "New ticket" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Board" })).toHaveCount(0);
  await draftAndAccept(page);
  expect(created).toEqual(["ORC"]);
});

for (const pick of [null, "Operations"] as const) {
  test(`the shortcut off a board asks for the board, starts at the default board and makes the ticket on ${pick ?? "the default"}`, async ({
    page,
  }) => {
    const created = await stubTicketWrites(page);
    await open(page, "/boards/ORC/inbox");
    await page.keyboard.press("n");
    const dialog = page.getByRole("dialog", { name: "New ticket" });
    const select = dialog.getByRole("combobox", { name: "Board" });
    await expect(select).toHaveText("Local");
    if (pick !== null) {
      await select.click();
      await page.getByRole("option", { name: pick }).click();
      await expect(select).toHaveText(pick);
    }
    await draftAndAccept(page);
    expect(created).toEqual([pick === null ? "LOCAL" : "ORC"]);
  });
}
