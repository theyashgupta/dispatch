import { expect, test as base, type Page } from "@playwright/test";
import {
  DETAIL,
  ITEMS,
  LIST_URL,
  holdOpen,
  now,
  stubPullRequests,
} from "./pull-requests-fixture.js";

export const link = "https://github.com/visual/tools/pull/42";
export const title = "Serialize concurrent token refreshes";
export const field = (page: Page) =>
  page.getByRole("searchbox", { name: "Search or paste a PR URL" });
export const result = (page: Page) =>
  page.locator('#pr-step-url + [data-slot="item-group"] [id^="pr-row-"]');
export const recent = (page: Page) =>
  page.getByTestId("pr-group").filter({ has: page.locator("#pr-step-recent") });

const messages = {
  loading: ["visual/tools#46", "Loading pull request…"],
  "not-found": [
    "https://github.com/visual/tools/pull/45",
    "Pull request not found, or @octo does not have access.",
  ],
  "not-connected": [link, "GitHub is not connected. Connect it in Settings."],
  "not-pr": [
    "https://github.com/visual/tools/issues/42",
    "This is not a pull request link.",
  ],
  "other-host": [
    "https://github.com.evil.tld/visual/tools/pull/42",
    "Only links from github.com are supported.",
  ],
} as const;

type Screen =
  | keyof typeof messages
  | "list"
  | "url-result"
  | "listed"
  | "closed"
  | "merged"
  | "recent"
  | "detail";

interface Lookup {
  reads: string[];
  show: (screen: Screen) => Promise<void>;
}

const tools = "/api/github/pr/visual/tools/";

/** Keep the loading response pending and reject unexpected requests before they leave the browser. */
export const test = base.extend<{ lookup: Lookup }>({
  lookup: async ({ page, colorScheme }, use) => {
    const reads: string[] = [];
    const unexpected: string[] = [];
    await page.clock.install({ time: now });
    await page.clock.setFixedTime(now);
    await page.addInitScript((theme) => {
      localStorage.setItem("dsp.theme", theme);
    }, colorScheme ?? "dark");
    await stubPullRequests(page, null, ITEMS);
    await page.route("**/api/pr-reviews/visual__tools__*", (route) =>
      route.fulfill({ status: 404, json: { error: "not-found" } }),
    );
    await page.route(
      (url) =>
        /^\/api\/github(?:\/|$)/.test(url.pathname) ||
        /(^|\.)github\.com$|\.evil\.tld$/.test(url.hostname),
      (route) => {
        const request = route.request();
        const url = new URL(request.url());
        const path = url.pathname;
        if (request.method() === "GET" && url.hostname === "127.0.0.1") {
          if (path === "/api/github/repos") return route.fallback();
          reads.push(path);
          if (path === "/api/github/pr/visual/app/12") return route.fallback();
          if (path === tools + "46") return holdOpen();
          if (path === tools + "45") {
            return route.fulfill({ status: 404, json: { error: "not-found" } });
          }
          if (/^\/api\/github\/pr\/visual\/tools\/4[234]$/.test(path)) {
            const number = path.split("/").pop();
            const state =
              number === "43" ? "closed" : number === "44" ? "merged" : "open";
            return route.fulfill({
              json: {
                ...DETAIL,
                title,
                author: "mona",
                state,
                url: `https://github.com/visual/tools/pull/${number}`,
              },
            });
          }
        }
        unexpected.push(`${request.method()} ${url.href}`);
        return route.abort();
      },
    );
    await use({
      reads,
      show: async (screen) => {
        if (screen === "not-connected") {
          await page.route("**/api/sources/github/connection", (route) =>
            route.fulfill({ json: { configured: false, connected: false } }),
          );
        }
        const accounts = page.waitForResponse("**/api/accounts");
        const connection = page.waitForResponse(
          "**/api/sources/github/connection",
        );
        await page.goto(LIST_URL);
        await Promise.all([accounts, connection]);
        await expect(page.locator("div.z-9999")).toHaveCount(0);
        await expect(page.locator('[id^="pr-row-"]')).toHaveCount(ITEMS.length);
        await expect(field(page)).toHaveAttribute(
          "placeholder",
          "Search or paste a PR URL",
        );
        await showScreen(page, screen);
        await page.evaluate(() => document.fonts.ready);
      },
    });
    expect(unexpected, "Unexpected GitHub requests").toEqual([]);
  },
});

async function showScreen(page: Page, screen: Screen) {
  const input = field(page);
  if (screen === "list") return;
  if (screen in messages) {
    const [value, message] = messages[screen as keyof typeof messages];
    const started =
      screen === "loading"
        ? page.waitForRequest("**/api/github/pr/visual/tools/46")
        : null;
    await input.fill(value);
    await started;
    await expect(page.locator("#pr-list p[role=status]")).toHaveText(message);
    await expect(page.locator('[id^="pr-row-"]')).toHaveCount(0);
    return;
  }
  if (screen === "listed") {
    const filter = page.getByRole("button", { name: "Filter", exact: true });
    await filter.click();
    await page.getByRole("checkbox", { name: "visual/web" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Filter" })).toBeHidden();
    await expect(filter).toBeFocused();
    await expect(page.getByText(DETAIL.title)).toHaveCount(0);
    await input.fill("https://github.com/VISUAL/App/pull/12/files");
    await expect(result(page)).toHaveAttribute(
      "id",
      "pr-row-github:visual/app#12",
    );
    await expect(result(page)).toContainText(DETAIL.title);
    await expect(page.locator('[id^="pr-row-"]')).toHaveCount(1);
    await expect(input).toBeFocused();
    return;
  }
  const number = screen === "closed" ? 43 : screen === "merged" ? 44 : 42;
  await input.fill(`https://github.com/visual/tools/pull/${number}`);
  await expect(page.locator("#pr-step-url")).toContainText("From URL");
  await expect(result(page)).toContainText(title);
  if (screen === "closed" || screen === "merged") {
    const label = screen === "closed" ? "Closed" : "Merged";
    await expect(result(page)).toContainText(label);
    return;
  }
  if (screen === "url-result") return;
  await input.press("Enter");
  await expectDetail(page);
  if (screen === "recent") {
    await page.goBack();
    await expect(page).toHaveURL(LIST_URL);
    await expect(recent(page)).toContainText(title);
    await page.reload();
    await expect(page.locator("div.z-9999")).toHaveCount(0);
    await expect(recent(page)).toContainText(title);
    const remove = recent(page).getByRole("button", { name: /Remove/ });
    await expect(remove).toBeVisible();
  }
}

/** The sheet replaces the compact list at widths below 1024 px. */
export async function expectDetail(page: Page) {
  const detail = page.getByTestId("pr-detail");
  await expect(detail.getByRole("heading", { name: title })).toBeVisible();
  const start = detail.getByRole("button", { name: /^Start review/ });
  await expect(start).toBeEnabled();
  if ((page.viewportSize()?.width ?? 0) >= 1024) {
    await expect(field(page)).toBeVisible();
    const filter = page.getByRole("button", { name: "Filter", exact: true });
    await expect(filter).toHaveCount(0);
  } else {
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
  }
}
