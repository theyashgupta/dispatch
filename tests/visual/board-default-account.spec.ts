import { expect, test, type Page } from "@playwright/test";
import type { Board, ClaudeAccountSummary } from "../../src/shared/types.js";
import { accountsBody, okUsage } from "./accounts-fixture.js";

const multiBoard = `http://127.0.0.1:${Number(process.env.DISPATCH_VISUAL_PORT) + 3}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const IN_USE_ID = "3f8c2a91-6b4e-4d2a-9c1f-7e5b8a0d4c62";

/**
 * Build a GET /api/accounts body where `default` is idle, a UUID account is in use and one is signed out.
 */
function boardAccountsBody() {
  const base = {
    orgName: "",
    subscriptionType: "",
    isDefault: false,
    buckets: [],
    limitedUntil: null,
  };
  const accounts: ClaudeAccountSummary[] = [
    {
      ...base,
      id: "default",
      displayName: "Default",
      isDefault: true,
      usage: okUsage(now, 12, 20),
      position: 0,
      state: "available",
      inUse: false,
    },
    {
      ...base,
      id: IN_USE_ID,
      displayName: "ex***@example.com",
      usage: okUsage(now, 31, 48),
      position: 1,
      state: "available",
      inUse: true,
    },
    {
      ...base,
      id: "b7d1e6f0-2c3a-4f5b-8e9d-1a2b3c4d5e6f",
      displayName: "wo***@example.com",
      usage: { status: "unavailable", windows: [], fetchedAt: null },
      position: 2,
      state: "login-expired",
      inUse: false,
    },
  ];
  return { ...accountsBody(now), activeId: IN_USE_ID, accounts };
}

/**
 * Open the ORC board settings with the mocked accounts and wait until the splash is gone.
 */
async function openSettings(page: Page, body: object = boardAccountsBody()) {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.route("**/api/accounts", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: body })
      : route.fallback(),
  );
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(`${multiBoard}/#/boards/ORC/settings`);
  await accounts;
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Board settings", level: 1 }),
  ).toBeVisible();
}

test.afterEach(async ({ request }) => {
  const url = `${multiBoard}/api/boards/ORC`;
  const { board } = (await (await request.get(url)).json()) as {
    board: Board;
  };
  if (board.policy.defaultAccountId === null) return;
  const reset = await request.put(`${url}/policy`, {
    data: { ...board.policy, defaultAccountId: null },
  });
  expect(reset.ok()).toBe(true);
});

test.describe("1440", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a saved board default account applies in the start dialog", async ({
    page,
  }) => {
    await openSettings(page);
    const trigger = page.locator("#policy-default-account");
    await expect(trigger).toHaveAccessibleName(
      "Default account: Use the active account",
    );

    await trigger.click();
    const signedOut = page.getByRole("option", { name: /^wo\*\*\*@example/ });
    await expect(signedOut).toBeDisabled();
    await expect(signedOut).toContainText("Signed out");
    await page.getByRole("option", { name: /^Default/ }).click();
    await expect(trigger).toHaveAccessibleName("Default account: Default");

    await page.getByRole("button", { name: "Save policy" }).click();
    await expect(page.getByText("Policy saved.")).toBeVisible();

    await page.goto(`${multiBoard}/#/boards/ORC`);
    await page.getByText("Plain todo ticket").first().click();
    await page.keyboard.press("Meta+k");
    await page.getByRole("option", { name: "Start", exact: true }).click();
    await expect(
      page.getByRole("button", {
        name: "Account: Default, Board default",
        exact: true,
      }),
    ).toBeVisible();
  });
});

test.describe("removed default", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("a default account that is gone shows the active account, and Save clears it", async ({
    page,
    request,
  }) => {
    const url = `${multiBoard}/api/boards/ORC`;
    const { board } = (await (await request.get(url)).json()) as {
      board: Board;
    };
    const stored = await request.put(`${url}/policy`, {
      data: { ...board.policy, defaultAccountId: "default" },
    });
    expect(stored.ok()).toBe(true);

    await openSettings(page, accountsBody(now));
    await expect(page.locator("#policy-default-account")).toHaveAccessibleName(
      "Default account: Use the active account",
    );
    await expect(
      page.getByText(
        "The old default account is gone. Save the policy to clear it.",
      ),
    ).toBeVisible();
    const save = page.getByRole("button", { name: "Save policy" });
    await expect(save).toBeEnabled();

    await save.click();
    await expect(page.getByText("Policy saved.")).toBeVisible();
    const after = (await (await request.get(url)).json()) as { board: Board };
    expect(after.board.policy.defaultAccountId).toBeNull();
  });
});

for (const theme of ["dark", "light"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });

      test("board settings show the default account field", async ({
        page,
      }) => {
        await page.addInitScript((value) => {
          localStorage.setItem("dsp.theme", value);
        }, theme);
        await openSettings(page);
        const trigger = page.locator("#policy-default-account");
        await trigger.scrollIntoViewIfNeeded();
        await expect(trigger).toBeInViewport();
        await page.evaluate(() => document.fonts.ready);
        await expect(page).toHaveScreenshot(
          `board-default-account-${theme}-${width}.png`,
          {
            mask: [
              page.locator("iframe"),
              page.getByRole("button", { name: /^Claude account/ }),
            ],
          },
        );
      });
    });
  }
}
