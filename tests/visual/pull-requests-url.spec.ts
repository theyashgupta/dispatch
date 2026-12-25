import { expect } from "@playwright/test";
import {
  DETAIL,
  LIST_URL,
  NO_CLONE,
  openStartDialog,
} from "./pull-requests-fixture.js";
import {
  expectDetail,
  field,
  link,
  recent,
  result,
  test,
  title,
} from "./pull-requests-url-fixture.js";
import { expectShot } from "./shot.js";

const screens = [
  "url-result",
  "loading",
  "not-found",
  "not-connected",
  "not-pr",
  "other-host",
  "closed",
  "merged",
  "listed",
  "recent",
  "detail",
] as const;

for (const scheme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test.describe(`pull request search ${scheme} ${width}`, () => {
      test.use({ colorScheme: scheme, viewport: { width, height: 900 } });
      for (const screen of screens) {
        test(screen, async ({ page, lookup }) => {
          await lookup.show(screen);
          await expectShot(
            page,
            `pull-requests-search-${screen}-${scheme}-${width}.png`,
            {
              mask: [
                page.locator("iframe"),
                page.getByRole("button", { name: /^Claude account/ }),
                page.locator("#usage-chip"),
                page.locator('[role="status"][aria-live="polite"]'),
              ],
            },
          );
          if (
            ["not-connected", "not-pr", "other-host", "listed"].includes(screen)
          ) {
            expect(lookup.reads).toEqual([]);
          }
        });
      }
    });
  }
}

test.describe("pull request URL interactions", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("page paste fills search, Enter opens, Escape clears without leaving detail", async ({
    page,
    lookup,
  }) => {
    await lookup.show("list");
    await page.evaluate((text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      document.body.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData,
          bubbles: true,
          cancelable: true,
        }),
      );
    }, link);
    const input = field(page);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(link);
    await input.press("Enter");
    await expectDetail(page);
    await expect(page).toHaveURL(/github%3Avisual%2Ftools%2342/);
    await input.fill("visual/tools#");
    await input.press("Escape");
    await expect(input).toHaveValue("");
    await expectDetail(page);
    expect(lookup.reads).toEqual(["/api/github/pr/visual/tools/42"]);
  });

  test("a URL result needs a matching local folder to start a review", async ({
    page,
    lookup,
  }) => {
    await page.route(
      (url) => url.pathname === "/api/pr-review-clones",
      (route) => route.fulfill({ json: NO_CLONE }),
    );
    await lookup.show("url-result");
    await result(page).getByText(title).click();
    await expectDetail(page);
    const dialog = await openStartDialog(page);
    await expect(
      dialog.getByText(
        "No repository in this folder has visual/tools as its origin. Select or add the folder that holds it.",
      ),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: "Start", exact: true }),
    ).toBeDisabled();
  });

  test("a filtered listed match opens the original key and never enters Recent", async ({
    page,
    lookup,
  }) => {
    await lookup.show("listed");
    expect(lookup.reads).toEqual([]);
    await result(page).getByText(DETAIL.title).click();
    await expect(page).toHaveURL(/github%3Avisual%2Fapp%2312/);
    await expect(page.getByTestId("pr-detail")).toContainText(DETAIL.title);
    await page.goBack();
    await expect(page).toHaveURL(LIST_URL);
    await expect(recent(page)).toHaveCount(0);
    const stored = await page.evaluate(() =>
      localStorage.getItem("dsp.pr.recent"),
    );
    expect(stored).toBeNull();
  });

  test("Recent survives reload, removal does not open it and persists", async ({
    page,
    lookup,
  }) => {
    await lookup.show("recent");
    const group = recent(page);
    await expect(group).toContainText("mona");
    await group
      .getByRole("button", { name: "Remove visual/tools#42 from Recent" })
      .click();
    await expect(group).toHaveCount(0);
    await expect(page).toHaveURL(LIST_URL);
    await page.reload();
    await expect(field(page)).toBeVisible();
    await expect(group).toHaveCount(0);
    expect(lookup.reads).toEqual(["/api/github/pr/visual/tools/42"]);
  });

  for (const state of ["closed", "merged"] as const) {
    test(`a listed PR that GitHub reports as ${state} returns in Recent`, async ({
      page,
      lookup,
    }) => {
      await lookup.show("list");
      const label = state === "closed" ? "Closed" : "Merged";
      const updated = "Token refresh follow-up";
      await page.route("**/api/github/pr/visual/app/12", (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ json: { ...DETAIL, state, title: updated } })
          : route.fallback(),
      );
      await page.locator('[id="pr-row-github:visual/app#12"]').click();
      await expect(page.getByTestId("pr-gone")).toContainText(label);
      await page.goBack();
      await expect(page).toHaveURL(LIST_URL);
      await expect(page.locator("#pr-list")).not.toContainText(DETAIL.title);
      await field(page).fill("GitHub.com/visual/app/pull/12");
      await expect(result(page)).toContainText(updated);
      await expect(result(page)).toContainText(label);
      await result(page).getByRole("button", { name: "Open" }).click();
      await expect(recent(page)).toContainText(updated);
      await expect(recent(page)).toContainText(label);
      await expect(page.getByTestId("pr-gone")).toContainText(label);
    });

    test(`${state} opens and retains its state after reload`, async ({
      page,
      lookup,
    }) => {
      await lookup.show(state);
      await result(page).getByText(title).click();
      const label = state === "closed" ? "Closed" : "Merged";
      const alert = page.getByTestId("pr-gone");
      await expect(alert).toContainText(`${label} on GitHub`);
      await page.goBack();
      await expect(page).toHaveURL(LIST_URL);
      await page.reload();
      await expect(recent(page)).toContainText(title);
      await expect(recent(page)).toContainText(label);
    });
  }

  test("incomplete and refused input never starts a lookup", async ({
    page,
    lookup,
  }) => {
    await lookup.show("list");
    for (const value of [
      "visual/tools#",
      "https://github.com/visual/tools/pull/",
      "https://github.com/visual/tools/issues/42",
      "https://github.com@evil.tld/visual/tools/pull/42",
    ]) {
      await field(page).fill(value);
      await page.clock.runFor(500);
    }
    expect(lookup.reads).toEqual([]);
  });
});
