import { expect, test, type Page } from "@playwright/test";
import type { Item } from "../../src/shared/types.js";
import type { PrReviewSession } from "../../src/shared/pr-review.js";
import {
  DETAIL,
  DETAIL_URL,
  FINISHED,
  ITEMS,
  LIST_URL,
  RUNNING,
  THIRTY,
  openStartDialog,
  seeded,
  stubPullRequests,
  visible,
} from "./pull-requests-fixture.js";

const BACK = "Back to pull requests";
const ON_LIST = /#\/pull-requests(\?|$)/;
const ON_DETAIL = /#\/pull-requests\/github/;

const backControl = (page: Page) =>
  page.getByRole("button", { name: BACK }).locator("visible=true");
const rows = (page: Page) => page.locator('[id^="pr-row-"]');
const row12 = (page: Page) =>
  page.locator('[id="pr-row-github:visual/app#12"]');
const highlighted = (page: Page) =>
  page.locator('[id^="pr-row-"][aria-current="true"]');
const scroller = (page: Page) => page.locator("#pr-list > div").last();
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Search title or number" });

/**
 * Stub the detail and the review of each generated row.
 *
 * @remarks The shared fixture stubs only visual/app#12, and a row of the generated list must not
 * reach the seed server for its detail.
 */
async function stubRowDetails(page: Page) {
  await page.route(
    (url) => /^\/api\/github\/pr\/visual\/(app|web)\/1\d\d$/.test(url.pathname),
    (route) => {
      const number = Number(route.request().url().split("/").pop());
      return route.fulfill({
        json: { ...DETAIL, title: `Visual pull request ${number - 99}` },
      });
    },
  );
  await page.route(
    (url) => /^\/api\/pr-reviews\/visual__(app|web)__1\d\d/.test(url.pathname),
    (route) => route.fulfill({ status: 404, json: { error: "not-found" } }),
  );
}

/**
 * Enter the list from the board, so a browser Back has a page to land on.
 */
async function enterList(page: Page, items: Item[]) {
  await page.goto(`${seeded}/`);
  await expect(page).not.toHaveURL(/pull-requests/);
  await page.goto(LIST_URL);
  await expect(rows(page)).toHaveCount(items.length);
}

/**
 * Search, filter and scroll the 30 row list, then open the lowest row in view.
 *
 * @remarks No filter keeps 10 of the 12 rows that match "2", so the repository filter leaves 9 and
 * the test opens the last row that shows in full after the scroll.
 */
async function openFromList(page: Page) {
  await stubPullRequests(page, null, THIRTY);
  await stubRowDetails(page);
  await enterList(page, THIRTY);
  await search(page).fill("2");
  await expect(rows(page)).toHaveCount(12);
  await page.getByRole("combobox", { name: "Repository" }).click();
  await page.getByRole("option", { name: "visual/app" }).click();
  await expect(rows(page)).toHaveCount(9);
  const top = await scroller(page).evaluate((el) => {
    el.scrollTop = Math.floor((el.scrollHeight - el.clientHeight) / 2);
    return el.scrollTop;
  });
  expect(top).toBeGreaterThan(0);
  const id = await scroller(page).evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll('[id^="pr-row-"]')]
      .filter((row) => {
        const b = row.getBoundingClientRect();
        return b.top >= box.top + 40 && b.bottom <= box.bottom;
      })
      .map((row) => row.id)
      .at(-1);
  });
  expect(id).toBeDefined();
  await page.locator(`[id="${id}"]`).click();
  await expect(page).toHaveURL(ON_DETAIL);
  await expect(backControl(page)).toHaveCount(1);
  return { id: id!, top };
}

async function expectListRestored(
  page: Page,
  { id, top }: { id: string; top: number },
) {
  await expect(page).toHaveURL(ON_LIST);
  await expect(backControl(page)).toHaveCount(0);
  await expect(search(page)).toHaveValue("2");
  await expect(page.getByRole("combobox", { name: "Repository" })).toHaveText(
    "visual/app",
  );
  await expect(rows(page)).toHaveCount(9);
  const row = page.locator(`[id="${id}"]`);
  await expect(row).toBeFocused();
  await expect(row).toHaveAttribute("aria-current", "true");
  await expect
    .poll(() =>
      scroller(page).evaluate((el, at) => Math.abs(el.scrollTop - at), top),
    )
    .toBeLessThanOrEqual(3);
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    await expect(page.getByText("Grouped by your next step")).toBeVisible();
  }
}

for (const width of [1440, 390]) {
  test.describe(`back to the list at ${width}`, () => {
    test.use({ viewport: { width, height: 520 } });

    test("the back control restores the list and adds no history entry", async ({
      page,
    }) => {
      const opened = await openFromList(page);
      await backControl(page).click();
      await expectListRestored(page, opened);
      await page.goBack();
      await expect(page).not.toHaveURL(/pull-requests/);
    });

    test("Escape restores the list and adds no history entry", async ({
      page,
    }) => {
      const opened = await openFromList(page);
      await page.keyboard.press("Escape");
      await expectListRestored(page, opened);
      await page.goBack();
      await expect(page).not.toHaveURL(/pull-requests/);
    });

    test("the browser Back restores the list", async ({ page }) => {
      const opened = await openFromList(page);
      await page.goBack();
      await expectListRestored(page, opened);
    });

    test("a deep link goes back to the list in place", async ({ page }) => {
      await stubPullRequests(page, null, ITEMS);
      await page.goto(`${seeded}/`);
      await expect(page).not.toHaveURL(/pull-requests/);
      await page.goto(DETAIL_URL);
      await backControl(page).click();
      await expect(page).toHaveURL(ON_LIST);
      await expect(rows(page)).toHaveCount(ITEMS.length);
      await page.goBack();
      await expect(page).not.toHaveURL(/pull-requests/);
    });
  });
}

test.describe("the highlight at 1440", () => {
  test.use({ viewport: { width: 1440, height: 520 } });

  test("j moves only the focus on a fresh list", async ({ page }) => {
    await stubPullRequests(page, null, THIRTY);
    await enterList(page, THIRTY);
    await page.keyboard.press("j");
    await expect(rows(page).first()).toBeFocused();
    await expect(highlighted(page)).toHaveCount(0);
  });

  test("the returned row loses the highlight when the cursor moves", async ({
    page,
  }) => {
    const opened = await openFromList(page);
    await page.keyboard.press("Escape");
    await expectListRestored(page, opened);
    await page.keyboard.press("k");
    await expect(page.locator(`[id="${opened.id}"]`)).not.toBeFocused();
    await expect(highlighted(page)).toHaveCount(0);
  });

  test("the collapsed list comes back as it was", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("dsp.pr.list.collapsed", "true");
    });
    const opened = await openFromList(page);
    await expect(search(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expectListRestored(page, opened);
  });
});

const STATES: {
  name: string;
  session: PrReviewSession | null;
  merged?: boolean;
  ready: (page: Page) => Promise<void>;
}[] = [
  {
    name: "before a review",
    session: null,
    ready: (page) => visible(page, "button", "Start review"),
  },
  {
    name: "while the review runs",
    session: RUNNING,
    ready: async (page) => {
      await expect(page.getByText("Findings · 2 so far")).toBeVisible();
    },
  },
  {
    name: "on the findings",
    session: FINISHED,
    ready: async (page) => {
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
    },
  },
  {
    name: "on a merged pull request",
    session: null,
    merged: true,
    ready: async (page) => {
      await expect(
        page.getByText("Merged on GitHub", { exact: true }),
      ).toBeVisible();
    },
  },
];

for (const width of [1440, 1024, 390, 320]) {
  test.describe(`one back control at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const state of STATES) {
      test(state.name, async ({ page }) => {
        const writes: string[] = [];
        page.on("request", (request) => {
          if (request.method() !== "GET") writes.push(request.url());
        });
        await stubPullRequests(
          page,
          state.session,
          ITEMS,
          state.merged ? { ...DETAIL, state: "merged" } : DETAIL,
        );
        await enterList(page, ITEMS);
        await row12(page).click();
        await state.ready(page);
        await expect(backControl(page)).toHaveCount(1);
        await expect(backControl(page)).toHaveAttribute(
          "aria-keyshortcuts",
          "Escape",
        );
        await expect(
          page.getByRole("button", { name: /^Back$|^Back to the list$/ }),
        ).toHaveCount(0);
        await backControl(page).click();
        await expect(page).toHaveURL(ON_LIST);
        expect(writes.filter((url) => url.includes("/api/pr-reviews"))).toEqual(
          [],
        );
      });
    }
  });
}

for (const width of [1440, 390]) {
  test.describe(`Escape order at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } });

    async function openDetail(page: Page, session: PrReviewSession | null) {
      await stubPullRequests(page, session, ITEMS);
      await enterList(page, ITEMS);
      await row12(page).click();
      await expect(page).toHaveURL(ON_DETAIL);
    }

    test("Escape closes only the start dialog", async ({ page }) => {
      await openDetail(page, null);
      const dialog = await openStartDialog(page);
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(page).toHaveURL(ON_DETAIL);
      await expect(backControl(page)).toHaveCount(1);
    });

    test("Escape cancels only the comment edit", async ({ page }) => {
      await openDetail(page, FINISHED);
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("e");
      const editor = page.getByRole("textbox", { name: "Comment text" });
      await expect(editor).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
      await expect(page).toHaveURL(ON_DETAIL);
      await expect(backControl(page)).toHaveCount(1);
    });

    test("Escape cancels the edit when focus left the comment box", async ({
      page,
    }) => {
      await openDetail(page, FINISHED);
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("e");
      const editor = page.getByRole("textbox", { name: "Comment text" });
      await expect(editor).toBeFocused();
      await editor.evaluate((node) => node.blur());
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
      await expect(page).toHaveURL(ON_DETAIL);
    });

    test("Escape in a text field does not go back", async ({ page }) => {
      await openDetail(page, null);
      const cap = page
        .getByRole("textbox", { name: "Spend cap" })
        .locator("visible=true");
      await cap.focus();
      await page.keyboard.press("Escape");
      await expect(cap).toBeFocused();
      await expect(page).toHaveURL(ON_DETAIL);
      await expect(backControl(page)).toHaveCount(1);
    });

    test("Escape with nothing open goes back to the list", async ({ page }) => {
      await openDetail(page, null);
      await visible(page, "button", "Start review");
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(ON_LIST);
      await expect(backControl(page)).toHaveCount(0);
    });
  });
}
