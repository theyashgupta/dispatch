import { expect, test, type Page } from "@playwright/test";

const base = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const cardId = "v-prog";
const longKey = "PLATFORM-12345";

/**
 * Open the seeded card with a long key and a long state name, at the given panel width.
 *
 * @remarks The catch-all aborts every write, so nothing reaches the seeded server.
 */
const boot = async (page: Page, panelWidth?: number) => {
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route(
    (u) => u.pathname === "/api/stream",
    (route) => route.abort(),
  );
  await page.route(
    (u) => u.pathname === "/api/board",
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { cards: { id: string }[] };
      await route.fulfill({
        response,
        json: {
          ...body,
          cards: body.cards.map((card) =>
            card.id === cardId
              ? {
                  ...card,
                  identifier: longKey,
                  linearState: {
                    id: "st-x",
                    name: "In Progress Review",
                    type: "started",
                    color: "#f2c94c",
                  },
                }
              : card,
          ),
        },
      });
    },
  );
  if (panelWidth !== undefined)
    await page.addInitScript(
      (w) => localStorage.setItem("dsp.panel.width", w),
      String(panelWidth),
    );
  await page.goto(`${base}/?card=${cardId}#/boards/LOCAL`);
  await expect(page.locator("h1[title]").last()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
};

/** Measure the identity row: the key, the state chip, the title and the first control after it. */
const identityRow = (page: Page) =>
  page
    .locator("h1[title]")
    .last()
    .evaluate((h1, key) => {
      const row = h1.closest(".border-b")?.firstElementChild;
      const keyEl = [...(row?.querySelectorAll(".font-mono") ?? [])].find((e) =>
        e.textContent?.includes(key),
      );
      const chip = row?.querySelector("[data-slot=badge]");
      const name = chip?.querySelector("span");
      if (!row || !keyEl || !chip || !name)
        throw new Error("row parts missing");
      const title = h1.getBoundingClientRect();
      const next = [...row.querySelectorAll("button")]
        .map((b) => b.getBoundingClientRect())
        .find((b) => b.left >= title.left);
      return {
        keyWhole:
          keyEl.scrollWidth <= keyEl.clientWidth &&
          keyEl.getBoundingClientRect().height < 24,
        chipText: getComputedStyle(name).position !== "absolute",
        chipName: name.textContent,
        chipTooltip: chip.getAttribute("title"),
        chipWidth: chip.getBoundingClientRect().width,
        titleWidth: title.width,
        titleClear: next === undefined || title.right <= next.left + 1,
        rowFits: row.scrollWidth <= row.clientWidth + 1,
      };
    }, longKey);

for (const [label, viewport, panelWidth] of [
  ["a 360 px side panel", { width: 1440, height: 900 }, 360],
  ["a 390 px phone", { width: 390, height: 844 }, undefined],
] as const) {
  test.describe(`identity row in ${label}`, () => {
    test.use({ viewport });

    test("keeps the whole key, shows the state as its dot and truncates only the title", async ({
      page,
    }) => {
      await boot(page, panelWidth);
      await expect(
        page.getByRole("button", { name: "Ask about this" }),
      ).toHaveCount(0);
      const row = await identityRow(page);
      expect(row.keyWhole).toBe(true);
      expect(row.chipText).toBe(false);
      expect(row.chipName).toBe("In Progress Review");
      expect(row.chipTooltip).toContain("In Progress Review");
      expect(row.chipWidth).toBeGreaterThanOrEqual(6);
      expect(row.titleWidth).toBeGreaterThanOrEqual(24);
      expect(row.titleClear).toBe(true);
      expect(row.rowFits).toBe(true);
    });
  });
}

test.describe("identity row in a 760 px side panel", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("shows the state name next to the whole key", async ({ page }) => {
    await boot(page, 760);
    const row = await identityRow(page);
    expect(row.keyWhole).toBe(true);
    expect(row.chipText).toBe(true);
    expect(row.titleClear).toBe(true);
    await expect(
      page.getByRole("button", { name: "Ask about this" }),
    ).toBeVisible();
  });
});
