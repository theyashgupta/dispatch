import { permissionOptions } from "../../src/server/modules/providers/index.js";
import { expect, test, type Page } from "@playwright/test";
import type { Item } from "../../src/shared/types.js";
import type { PrReviewSession } from "../../src/shared/pr-review.js";
import {
  at,
  DETAIL,
  DETAIL_URL,
  FINISHED,
  ITEMS,
  LIST_URL,
  RUNNING,
  THIRTY,
  openStartDialog,
  seeded,
  startButton,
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
  page.getByRole("searchbox", { name: "Search or paste a PR URL" });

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
 * Wait out the start dialog exit.
 *
 * @remarks The dialog reports its close 120 ms after it hides, and a click on Start review before
 * that does not open it again.
 */
async function waitForDialogExit(page: Page) {
  await page.waitForTimeout(300);
}

/**
 * Wait until the page painted twice.
 *
 * @remarks The browser fires the scroll event of a scroll the test sets on the next frame, and a
 * user never presses Forward in the same frame as a scroll.
 */
async function nextFrame(page: Page) {
  await page.evaluate(
    () =>
      new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      ),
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
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("checkbox", { name: "visual/app" }).click();
  await page.keyboard.press("Escape");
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
  await expect(
    page.getByRole("button", { name: "Clear Repository" }),
  ).toHaveText("Repository: 1");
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

test.describe("history entries at 1440", () => {
  test.use({ viewport: { width: 1440, height: 520 } });

  const sidebarLink = (page: Page) =>
    page.locator('[data-sidebar="menu-button"]', { hasText: "Pull requests" });
  const otherRow = (page: Page) =>
    page.locator('[id^="pr-row-"]:not([id="pr-row-github:visual/app#12"])');

  test("after a reload the back control still adds no history entry", async ({
    page,
  }) => {
    await openFromList(page);
    await page.reload();
    await expect(backControl(page)).toHaveCount(1);
    await backControl(page).click();
    await expect(page).toHaveURL(ON_LIST);
    await page.goBack();
    await expect(page).not.toHaveURL(/pull-requests/);
  });

  test("a row opened again by the browser Forward goes back over its own entry", async ({
    page,
  }) => {
    await stubPullRequests(page, null, ITEMS);
    await enterList(page, ITEMS);
    await row12(page).click();
    await expect(page).toHaveURL(ON_DETAIL);
    await sidebarLink(page).click();
    await expect(page).toHaveURL(ON_LIST);
    await otherRow(page).first().click();
    await expect(page).toHaveURL(ON_DETAIL);
    await expect(page).not.toHaveURL(/visual%2Fapp%2312$/);
    await page.goBack();
    await expect(page).toHaveURL(ON_LIST);
    await page.goBack();
    await expect(page).toHaveURL(/visual%2Fapp%2312$/);
    await backControl(page).click();
    await expect(page).toHaveURL(ON_LIST);
    await page.goBack();
    await expect(page).not.toHaveURL(/pull-requests/);
  });

  test("the back control shows the list when the history step does not land", async ({
    page,
  }) => {
    await page.clock.install();
    await stubPullRequests(page, null, ITEMS);
    await enterList(page, ITEMS);
    await row12(page).click();
    await expect(page).toHaveURL(ON_DETAIL);
    await page.evaluate(() => {
      const calls = { go: 0 };
      Object.assign(window, { goCalls: calls });
      window.history.go = () => {
        calls.go++;
      };
    });
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    await backControl(page).click();
    await expect(page).toHaveURL(ON_DETAIL);
    await page.clock.runFor(1_000);
    await page.clock.resume();
    await expect(page).toHaveURL(ON_LIST);
    expect(
      await page.evaluate(
        () => (window as unknown as { goCalls: { go: number } }).goCalls.go,
      ),
    ).toBeGreaterThan(0);
    await expect(rows(page)).toHaveCount(ITEMS.length);
    await expect(backControl(page)).toHaveCount(0);
  });

  test("a second row opened in the pane goes back to the list in one step", async ({
    page,
  }) => {
    await stubPullRequests(page, null, ITEMS);
    await enterList(page, ITEMS);
    await row12(page).click();
    await visible(page, "button", "Start review");
    await otherRow(page).first().click();
    await expect(page).not.toHaveURL(/visual%2Fapp%2312$/);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(ON_LIST);
    await page.goBack();
    await expect(page).not.toHaveURL(/pull-requests/);
  });

  test("the list keeps the scroll it had before the browser Forward", async ({
    page,
  }) => {
    const opened = await openFromList(page);
    await backControl(page).click();
    await expectListRestored(page, opened);
    const moved = await scroller(page).evaluate((el, id) => {
      const box = el.getBoundingClientRect();
      const row = document.getElementById(id)!.getBoundingClientRect();
      const down = Math.min(20, Math.floor(row.top - (box.top + 40)));
      const up = Math.min(20, Math.floor(box.bottom - row.bottom));
      el.scrollTop += down >= up ? down : -up;
      return el.scrollTop;
    }, opened.id);
    expect(Math.abs(moved - opened.top)).toBeGreaterThanOrEqual(5);
    await nextFrame(page);
    await page.goForward();
    await expect(page).toHaveURL(ON_DETAIL);
    await backControl(page).click();
    await expectListRestored(page, { ...opened, top: moved });
  });
});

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

const REQUEST = {
  id: "r1",
  kind: "permission",
  options: permissionOptions({
    source: "stream",
    canAllowSession: false,
    tooLong: false,
  }),
  toolName: "Bash",
  summary: "Run tests",
  input: "{}",
  canAllowSession: false,
  at: at(1),
};

const POSTED: PrReviewSession = {
  ...FINISHED,
  posts: [
    {
      id: "post-1",
      runId: "run-1",
      headSha: DETAIL.headSha,
      postedAt: at(1),
      reviewUrl: "https://github.com/visual/app/pull/12#pullrequestreview-777",
      inlineFindingIds: ["f2", "f3"],
      bodyFindingIds: [],
      body: "",
    },
  ],
};

const STATES: {
  name: string;
  session: PrReviewSession | null;
  merged?: boolean;
  rowAfterBack?: string;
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
    rowAfterBack: "Reviewing",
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
    name: "after a post",
    session: POSTED,
    ready: async (page) => {
      await expect(
        page.getByText("Posted 2 comments to GitHub", { exact: true }),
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
        await page
          .locator(
            '[data-testid="pr-detail"] [data-slot="scroll-area-viewport"]',
          )
          .locator("visible=true")
          .evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
        await expect(backControl(page)).toBeInViewport();
        await backControl(page).click();
        await expect(page).toHaveURL(ON_LIST);
        if (state.rowAfterBack) {
          await expect(row12(page)).toContainText(state.rowAfterBack);
        }
        expect(writes.filter((url) => url.includes("/api/pr-reviews"))).toEqual(
          [],
        );
      });
    }
  });
}

test.describe("the back control position at 1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the back control has the same top before a review, in a review and with the merge button", async ({
    page,
  }) => {
    const cases = [
      { session: null, detail: DETAIL, ready: startButton },
      {
        session: FINISHED,
        detail: DETAIL,
        ready: (p: Page) => p.getByLabel("Finding 1 of 5"),
      },
      {
        session: null,
        detail: {
          ...DETAIL,
          merge: {
            mergeableState: "blocked",
            canMerge: true,
            squashAllowed: true,
          },
        },
        ready: (p: Page) => p.getByTestId("pr-merge-reason"),
      },
    ];
    const tops: number[] = [];
    for (const { session, detail, ready } of cases) {
      await page.goto("about:blank");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await stubPullRequests(page, session, ITEMS, detail);
      await page.goto(LIST_URL);
      await row12(page).click();
      await expect(ready(page).locator("visible=true")).toBeVisible();
      const box = await backControl(page).boundingBox();
      tops.push(box!.y);
    }
    expect(tops).toEqual([tops[0], tops[0], tops[0]]);
  });
});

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

    test("Escape while the start dialog loads closes only the dialog", async ({
      page,
    }) => {
      await openDetail(page, null);
      for (let attempt = 0; attempt < 3; attempt++) {
        await startButton(page).click();
        const dialog = page.getByRole("dialog", { name: "Start review" });
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await waitForDialogExit(page);
        await expect(page).toHaveURL(ON_DETAIL);
        await expect(dialog).toHaveCount(0);
        await expect(page).toHaveURL(ON_DETAIL);
        await expect(backControl(page)).toHaveCount(1);
        await waitForDialogExit(page);
      }
    });

    test("Escape from the open chat keeps the comment edit", async ({
      page,
    }) => {
      await openDetail(page, FINISHED);
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("e");
      const editor = page.getByRole("textbox", { name: "Comment text" });
      await expect(editor).toBeFocused();
      await page
        .getByRole("button", { name: /^Chat,/ })
        .locator("visible=true")
        .click();
      const closeChat = page
        .getByRole("button", { name: "Close the chat" })
        .locator("visible=true");
      await closeChat.focus();
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(ON_DETAIL);
      await expect(closeChat).toHaveCount(0);
      await expect(editor).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(editor).toHaveCount(0);
      await expect(page).toHaveURL(ON_DETAIL);
    });

    test("Escape in the chat request panel leaves the panel, then closes the chat, then goes back", async ({
      page,
    }) => {
      await stubPullRequests(page, RUNNING, ITEMS);
      await page.route("**/api/pr-reviews/visual__app__12/stream", (route) =>
        route.fulfill({
          json: {
            alive: true,
            turn: "running",
            queued: 0,
            requests: [REQUEST],
            terminal: false,
            notice: null,
          },
        }),
      );
      await enterList(page, ITEMS);
      await row12(page).click();
      const toggle = page
        .getByRole("button", { name: /^Chat,/ })
        .locator("visible=true");
      await expect(toggle).toBeVisible();
      if ((await toggle.getAttribute("aria-expanded")) !== "true") {
        await toggle.click();
      }
      const closeChat = page
        .getByRole("button", { name: "Close the chat" })
        .locator("visible=true");
      const panel = page
        .locator("[data-request-panel]")
        .locator("visible=true");
      await panel.focus();
      await expect(panel).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(
        page
          .getByRole("log", { name: "Session conversation" })
          .locator("visible=true"),
      ).toBeFocused();
      await expect(page.locator("[data-request-open]")).toHaveCount(1);
      await expect(closeChat).toHaveCount(1);
      await expect(page).toHaveURL(ON_DETAIL);
      await page.keyboard.press("Escape");
      await expect(closeChat).toHaveCount(0);
      await expect(page).toHaveURL(ON_DETAIL);
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(ON_LIST);
    });

    test("Escape closes only the merge dialog", async ({ page }) => {
      await stubPullRequests(page, null, ITEMS, {
        ...DETAIL,
        merge: {
          mergeableState: "unstable",
          canMerge: true,
          squashAllowed: true,
        },
      });
      await enterList(page, ITEMS);
      await row12(page).click();
      await page
        .getByRole("button", { name: "Squash and merge" })
        .locator("visible=true")
        .click();
      const dialog = page.getByRole("alertdialog");
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(page).toHaveURL(ON_DETAIL);
      await expect(backControl(page)).toHaveCount(1);
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(ON_LIST);
    });

    test("Escape closes a chat menu before the comment edit", async ({
      page,
    }) => {
      test.skip(width < 1024, "the chat covers the edit at this width");
      await openDetail(page, FINISHED);
      await expect(
        page.getByLabel("Finding 1 of 5").locator("visible=true"),
      ).toBeVisible();
      await page.keyboard.press("e");
      const editor = page.getByRole("textbox", { name: "Comment text" });
      await expect(editor).toBeFocused();
      await page
        .getByRole("button", { name: /^Chat,/ })
        .locator("visible=true")
        .click();
      await page.getByRole("button", { name: /^Model:/ }).click();
      const search = page.getByRole("combobox", { name: "Search models" });
      await expect(search).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(search).toHaveCount(0);
      await expect(editor).toHaveCount(1);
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
