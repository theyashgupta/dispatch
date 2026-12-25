import { permissionOptions } from "../../src/server/modules/providers/index.js";
import { patchBoardRoute } from "./board-route.js";
import { expect, test, type Page } from "@playwright/test";
import type { SessionModelState } from "../../src/shared/session-model.js";
import type { TranscriptPage } from "../../src/shared/transcript-events.js";
import { accountsBody } from "./accounts-fixture.js";

const base = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const cardId = "v-prog";

test.use({ viewport: { width: 1440, height: 900 } });

const page0: TranscriptPage = {
  found: true,
  sessionId: "00000000-0000-4000-8000-000000000000",
  generation: "gen-menu",
  rev: 1,
  events: [
    { id: "u1", seq: 1, type: "user", text: "Fix the login test." },
    { id: "a1", seq: 2, type: "assistant", text: "Fixed and pushed." },
  ],
  hasOlder: false,
  format: { unknownCount: 0 },
};

const model: SessionModelState = {
  model: "claude-opus-5-5",
  effort: "high",
  options: [
    { value: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low", "high"] },
    {
      value: "claude-sonnet-5-5",
      label: "Sonnet 5.5",
      efforts: ["low", "high"],
    },
  ],
  source: "settings",
  busy: false,
};

/**
 * Open the seeded card as an idle stream session and record every model change it posts.
 *
 * @remarks The catch-all aborts every other write, so nothing reaches the seeded server.
 */
const boot = async (
  page: Page,
  state: SessionModelState = model,
  extra: object = {},
  requests: object[] = [],
  transcript = page0,
  running = false,
  canSteer = false,
) => {
  const posts: unknown[] = [];
  await page.clock.install({ time: now });
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route(
    (u) => u.pathname === "/api/stream",
    (route) => route.abort(),
  );
  await page.route(
    (u) => u.pathname === "/api/board",
    (route) =>
      patchBoardRoute(route, (body: { cards: { id: string }[] }) => ({
        ...body,
        cards: body.cards.map((card) =>
          card.id === cardId
            ? { ...card, sessionRuntime: "stream", state: "idle", ...extra }
            : card,
        ),
      })),
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/transcript`,
    (route) => route.fulfill({ json: transcript }),
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/transcript/stream`,
    () => undefined,
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream`,
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: running ? "running" : "idle",
          runId: running ? "active" : undefined,
          canSteer,
          queued: 0,
          terminal: false,
          notice: null,
          requests,
        },
      }),
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/model`,
    (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: state });
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: { ok: true, result: "applied" } });
    },
  );
  await page.goto(`${base}/?card=${cardId}#/boards/LOCAL`);
  await expect(page.getByText("Fixed and pushed.")).toBeVisible();
  return posts;
};

const picker = (page: Page) => page.getByPlaceholder("Search models...");

const openMenu = async (page: Page) => {
  await page.getByRole("button", { name: /^Model:/ }).click();
  await expect(picker(page)).toBeVisible();
};

test("Esc closes the model picker and returns focus to its button", async ({
  page,
}) => {
  const posts = await boot(page);
  await openMenu(page);
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden();
  await expect(page.getByRole("button", { name: /^Model:/ })).toBeFocused();
  expect(posts).toEqual([]);
});

test("a click outside closes the model picker without a change", async ({
  page,
}) => {
  const posts = await boot(page);
  await openMenu(page);
  const target = await page.getByText("Fixed and pushed.").boundingBox();
  if (!target) throw new Error("no bounding box for the message");
  await page.mouse.click(target.x + 4, target.y + target.height / 2);
  await expect(picker(page)).toBeHidden();
  await page.waitForTimeout(600);
  await expect(page.getByRole("button", { name: "Close panel" })).toBeVisible();
  await expect(page.getByText("Fixed and pushed.")).toBeVisible();
  expect(posts).toEqual([]);
});

test("picking the current model again closes the picker without a change", async ({
  page,
}) => {
  const posts = await boot(page);
  await openMenu(page);
  await page.getByRole("option", { name: /Opus 5\.5/ }).click();
  await expect(picker(page)).toBeHidden();
  expect(posts).toEqual([]);
});

test("picking another model closes the picker and sends one change", async ({
  page,
}) => {
  const posts = await boot(page);
  await openMenu(page);
  await page.getByRole("option", { name: /Sonnet 5\.5/ }).click();
  await expect(picker(page)).toBeHidden();
  await expect
    .poll(() => posts)
    .toEqual([{ model: "claude-sonnet-5-5", sessionId: "v-prog-session" }]);
});

test("picking an effort level sends one effort change", async ({ page }) => {
  const posts = await boot(page);
  await openMenu(page);
  await page.getByRole("radio", { name: "Low" }).click();
  await expect(picker(page)).toBeHidden();
  await expect
    .poll(() => posts)
    .toEqual([{ effort: "low", sessionId: "v-prog-session" }]);
});

test("search narrows the model list and Enter picks the match", async ({
  page,
}) => {
  const posts = await boot(page);
  await openMenu(page);
  await picker(page).fill("sonn");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(picker(page)).toBeHidden();
  await expect
    .poll(() => posts)
    .toEqual([{ model: "claude-sonnet-5-5", sessionId: "v-prog-session" }]);
});

test("Cmd+Shift+M opens and closes the model picker", async ({ page }) => {
  await boot(page);
  await page.keyboard.press("Meta+Shift+M");
  await expect(picker(page)).toBeVisible();
  await expect(picker(page)).toBeFocused();
  await page.keyboard.press("Meta+Shift+M");
  await expect(picker(page)).toBeHidden();
});

/**
 * Open the seeded card with three accounts, two of them named Team.
 *
 * @remarks The accounts route is set before `boot`, so the catch-all passes its GET through to it.
 */
const bootAccounts = async (page: Page) => {
  const body = accountsBody(now);
  body.accounts = body.accounts.map((a) =>
    a.id === "a3"
      ? { ...a, displayName: "Team", state: "available" }
      : a.id === "a2"
        ? { ...a, state: "available", limitedUntil: null }
        : a,
  );
  await page.route("**/api/accounts", (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: body })
      : route.fallback(),
  );
  await boot(page, model, { claudeAccountId: "a1" });
  const posts: unknown[] = [];
  await page.route(
    (u) => u.pathname === `/api/cards/${cardId}/session/account`,
    (route) => {
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: { outcome: "moved" } });
    },
  );
  return posts;
};

const accountTrigger = (page: Page) =>
  page.getByRole("button", { name: /^Account:/ });

const accountRows = (page: Page) =>
  page.locator("[cmdk-item]").filter({ hasText: /^(Default|Team)$/ });

const openAccounts = async (page: Page) => {
  await accountTrigger(page).click();
  await expect(accountRows(page)).toHaveCount(3);
};

test("Esc closes the account list and returns focus to its button", async ({
  page,
}) => {
  const posts = await bootAccounts(page);
  await openAccounts(page);
  await page.keyboard.press("Escape");
  await expect(accountRows(page)).toHaveCount(0);
  await expect(accountTrigger(page)).toBeFocused();
  expect(posts).toEqual([]);
});

test("a click outside closes the account list without a change", async ({
  page,
}) => {
  const posts = await bootAccounts(page);
  await openAccounts(page);
  const target = await page.getByText("Fixed and pushed.").boundingBox();
  if (!target) throw new Error("no bounding box for the message");
  await page.mouse.click(target.x + 4, target.y + target.height / 2);
  await expect(accountRows(page)).toHaveCount(0);
  expect(posts).toEqual([]);
});

test("two accounts with one display name both show, and each row sends its own id", async ({
  page,
}) => {
  const posts = await bootAccounts(page);
  await openAccounts(page);
  const teams = page.getByRole("option", { name: "Team" });
  await expect(teams).toHaveCount(2);
  await teams.nth(1).click();
  await expect(accountRows(page)).toHaveCount(0);
  await expect.poll(() => posts.length).toBe(1);
  expect(posts[0]).toMatchObject({ accountId: "a3", pin: true });
});

test("the control keeps its account while the accounts list refetches", async ({
  page,
}) => {
  const posts = await bootAccounts(page);
  await page.route("**/api/accounts", () => undefined);
  const refetch = page.waitForRequest(
    (r) => new URL(r.url()).pathname === "/api/accounts",
  );
  await openAccounts(page);
  await page.getByRole("option", { name: "Team" }).first().click();
  await expect.poll(() => posts.length).toBe(1);
  await refetch;
  await expect(
    page.getByRole("button", { name: "Account: Default" }),
  ).toBeVisible();
  await expect(page.getByText("Removed account")).toHaveCount(0);
});

for (const width of [390, 320]) {
  test.describe(`at ${width} px with the account control`, () => {
    test.use({ viewport: { width, height: 844 } });

    for (const state of ["working", "needs_input"]) {
      test(`the ${state} status label is not cut and the row stays on screen`, async ({
        page,
      }) => {
        await page.route("**/api/accounts", (route) =>
          route.request().method() === "GET"
            ? route.fulfill({ json: accountsBody(now) })
            : route.fallback(),
        );
        await boot(page, model, { claudeAccountId: "a1", state });
        await expect(accountTrigger(page)).toBeVisible();
        const row = page
          .getByRole("button", { name: "Send" })
          .locator("xpath=ancestor::div[.//textarea][1]");
        const clip = row.getByTestId("session-lamp").locator("xpath=..");
        expect(
          await clip.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(0);
        const overflow = await row.evaluate(
          (el) =>
            Array.from(el.querySelectorAll("button"))
              .map((b) => b.getBoundingClientRect())
              .filter((r) => r.left < 0 || r.right > window.innerWidth).length,
        );
        expect(overflow).toBe(0);
      });
    }
  });
}

const longList: SessionModelState = {
  ...model,
  options: Array.from({ length: 24 }, (_, i) => ({
    value: i === 0 ? "claude-opus-5-5" : `claude-test-${i}`,
    label: i === 0 ? "Opus 5.5" : `Test model ${i}`,
    efforts: ["low", "high"],
  })),
};

const pickerBox = (page: Page) =>
  page.locator('[data-slot="popover-content"]').evaluate((content) => {
    const list = content.querySelector("[cmdk-list]");
    const command = content.querySelector("[cmdk-root]");
    const effort = content.querySelector('[role="radiogroup"]')?.parentElement;
    const body = command?.parentElement?.parentElement;
    const footer = content.lastElementChild;
    if (!list || !command || !effort || !body || !footer)
      throw new Error("picker parts missing");
    return {
      body: body.getBoundingClientRect().height,
      listScrolls: list.scrollHeight > list.clientHeight + 1,
      topGap: Math.abs(
        command.getBoundingClientRect().top -
          effort.getBoundingClientRect().top,
      ),
      footerBottom: footer.getBoundingClientRect().bottom,
      viewport: window.innerHeight,
    };
  });

test("the model picker is as tall as a short model list", async ({ page }) => {
  await boot(page);
  await openMenu(page);
  const box = await pickerBox(page);
  expect(box.body).toBeLessThan(300);
  expect(box.listScrolls).toBe(false);
  expect(box.topGap).toBeLessThan(1);
});

test("a long model list stops at the maximum height and scrolls", async ({
  page,
}) => {
  await boot(page, longList);
  await openMenu(page);
  const box = await pickerBox(page);
  expect(Math.round(box.body)).toBe(346);
  expect(box.listScrolls).toBe(true);
  expect(box.topGap).toBeLessThan(1);
  expect(box.footerBottom).toBeLessThanOrEqual(box.viewport);
});

test.describe("at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("a long model list stays inside the viewport", async ({ page }) => {
    await boot(page, longList);
    await openMenu(page);
    const box = await pickerBox(page);
    expect(box.listScrolls).toBe(true);
    expect(box.footerBottom).toBeLessThanOrEqual(box.viewport);
    const top = await page
      .locator('[data-slot="popover-content"]')
      .evaluate((el) => el.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual(0);
  });
});

const PNG_1PX =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const paste = (page: Page, forms: Record<string, string>, withImage: boolean) =>
  page.getByRole("textbox", { name: "Message Claude" }).evaluate(
    (el, [png, f, image]) => {
      const data = new DataTransfer();
      for (const [type, value] of Object.entries(f)) data.setData(type, value);
      if (image) {
        const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
        data.items.add(new File([bytes], "image.png", { type: "image/png" }));
      }
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [PNG_1PX, forms, withImage] as const,
  );

const chips = (page: Page) =>
  page.getByRole("list", { name: "Attached files" }).getByRole("listitem");

test("pasting a screenshot adds an image chip", async ({ page }) => {
  await boot(page);
  await paste(page, {}, true);
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page).first()).toContainText("image.png");
});

test("pasting plain text adds no chip of its own", async ({ page }) => {
  await boot(page);
  await paste(page, { "text/plain": "npm test" }, false);
  await paste(page, {}, true);
  await expect(chips(page)).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(chips(page)).toHaveCount(1);
});

test("pasting spreadsheet cells keeps the text and adds no chip of their own", async ({
  page,
}) => {
  await boot(page);
  await paste(
    page,
    {
      "text/plain": "A1\tB1",
      "text/html": "<table><tr><td>A1</td></tr></table>",
    },
    true,
  );
  await paste(page, {}, true);
  await expect(chips(page)).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(chips(page)).toHaveCount(1);
});

/**
 * Hold every send open until `release` is called.
 *
 * @remarks A terminal send waits seconds for the pane and the transcript, so a held reply is the real timing.
 */
const holdSends = async (page: Page) => {
  const sent: unknown[] = [];
  let reply: (body: { status: number; json: unknown }) => void = () => {};
  const released = new Promise<{ status: number; json: unknown }>((r) => {
    reply = r;
  });
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/input`,
    async (route) => {
      sent.push(route.request().postDataJSON());
      const body = await released;
      await route.fulfill(body);
    },
  );
  return { sent, release: reply };
};

const log = (page: Page) =>
  page.getByRole("log", { name: "Session conversation" });

const box = (page: Page) =>
  page.getByRole("textbox", { name: "Message Claude" });

test("Enter empties the input at once, keeps the focus and shows the sent text", async ({
  page,
}) => {
  await boot(page);
  const { sent, release } = await holdSends(page);
  await box(page).fill("Run the tests.");
  await box(page).press("Enter");
  await expect(box(page)).toHaveValue("");
  await expect(box(page)).toBeFocused();
  await expect(log(page).getByText("Run the tests.")).toBeVisible();
  await box(page).press("Enter");
  release({ status: 200, json: { ok: true, result: "confirmed" } });
  await expect(box(page)).toHaveValue("");
  expect(sent).toHaveLength(1);
});

test("a failed send puts the text back and shows the error", async ({
  page,
}) => {
  await boot(page);
  const { release } = await holdSends(page);
  await box(page).fill("Run the tests.");
  await box(page).press("Enter");
  await expect(box(page)).toHaveValue("");
  release({ status: 409, json: { error: "session-busy" } });
  await expect(box(page)).toHaveValue("Run the tests.");
  await expect(page.getByRole("alert")).toContainText("Try again");
  await expect(log(page).getByText("Run the tests.")).toHaveCount(0);
});

test("text typed during a send stays on success and follows the sent text on failure", async ({
  page,
}) => {
  await boot(page);
  const { sent, release } = await holdSends(page);
  await box(page).fill("A");
  await box(page).press("Enter");
  await box(page).fill("B");
  await page.getByRole("button", { name: "Send" }).click({ force: true });
  release({ status: 409, json: { error: "session-busy" } });
  await expect(box(page)).toHaveValue("A\nB");
  expect(sent).toHaveLength(1);
});

test("text typed during a successful send stays alone in the input", async ({
  page,
}) => {
  await boot(page);
  const { release } = await holdSends(page);
  await box(page).fill("A");
  await box(page).press("Enter");
  await box(page).fill("B");
  release({ status: 200, json: { ok: true, result: "confirmed" } });
  await expect(log(page).getByText("A", { exact: true })).toHaveCount(0);
  await expect(box(page)).toHaveValue("B");
});

test("Escape in a permission request keeps the card chat and the request open", async ({
  page,
}) => {
  await boot(page, model, {}, [
    {
      id: "req-1",
      kind: "permission",
      options: permissionOptions({
        source: "stream",
        canAllowSession: false,
        tooLong: false,
      }),
      toolName: "Bash",
      summary: "Open a pull request",
      input: "gh pr create --fill",
      canAllowSession: false,
      at: new Date(now).toISOString(),
    },
  ]);
  const panel = page.locator("[data-request-panel]");
  await panel.focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(log(page)).not.toBeFocused();
  await expect(panel).toBeVisible();
  await expect(box(page)).toBeDisabled();
});

test("Esc stops a running turn and puts the given back message before the draft", async ({
  page,
}) => {
  await boot(page);
  let stops = 0;
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream`,
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: stops > 0 ? "idle" : "running",
          queued: 0,
          terminal: false,
          notice: null,
          requests: [],
        },
      }),
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream/interrupt`,
    (route) => {
      stops += 1;
      return route.fulfill({
        json: { stopped: true, restoreText: "Fix the login test." },
      });
    },
  );
  const stop = page.getByRole("button", { name: "Stop" });
  await expect(stop).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeHidden();
  await expect(page.getByText("Esc to stop")).toBeVisible();
  const input = page.getByRole("textbox", { name: "Message Claude" });
  await input.fill("next idea");
  await input.press("Escape");
  await expect(input).toHaveValue("Fix the login test.\nnext idea");
  await expect(input).toBeFocused();
  await expect(stop).toBeHidden();
  expect(stops).toBe(1);
});

test("Ctrl+C with a selection copies and does not stop the turn", async ({
  page,
}) => {
  await boot(page);
  let stops = 0;
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream`,
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: "running",
          queued: 0,
          terminal: false,
          notice: null,
          requests: [],
        },
      }),
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream/interrupt`,
    (route) => {
      stops += 1;
      return route.fulfill({ json: { stopped: true, restoreText: null } });
    },
  );
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  const input = page.getByRole("textbox", { name: "Message Claude" });
  await input.fill("keep this");
  await input.selectText();
  await input.press("Control+c");
  expect(stops).toBe(0);
  await input.evaluate((el: HTMLTextAreaElement) =>
    el.setSelectionRange(el.value.length, el.value.length),
  );
  await input.press("Control+c");
  await expect.poll(() => stops).toBe(1);
});

test("three Escape presses on a running card chat stop once and keep the panel open", async ({
  page,
}) => {
  await boot(page, model, { state: "working" });
  const ctl = { stops: 0, done: false };
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream`,
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: ctl.done ? "idle" : "running",
          queued: 0,
          terminal: false,
          notice: null,
          requests: [],
        },
      }),
  );
  await page.route(
    (u) => u.pathname === `/api/sessions/${cardId}/stream/interrupt`,
    async (route) => {
      ctl.stops += 1;
      await new Promise((r) => setTimeout(r, 1500));
      ctl.done = true;
      return route.fulfill({ json: { stopped: true, restoreText: null } });
    },
  );
  const input = page.getByRole("textbox", { name: "Message Claude" });
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  const url = page.url();
  const stillOpen = async () => {
    expect(page.url()).toBe(url);
    await expect(input).toBeVisible();
  };
  await expect(stop).toBeVisible();
  await input.fill("keep this draft");
  await input.press("Escape");
  await expect.poll(() => ctl.stops).toBe(1);
  await stillOpen();
  await expect(input).toHaveValue("keep this draft");
  await page.waitForTimeout(250);
  await input.press("Escape");
  await page.waitForTimeout(300);
  expect(ctl.stops, "second Escape while pending").toBe(1);
  await stillOpen();
  await expect(input).toHaveValue("keep this draft");
  await expect.poll(() => ctl.done).toBe(true);
  await expect(stop).toBeHidden({ timeout: 10_000 });
  await input.fill("");
  await input.focus();
  await input.press("Escape");
  await page.waitForTimeout(500);
  expect(ctl.stops, "Escape on empty idle composer").toBe(1);
  await stillOpen();
  await expect(input).toHaveValue("");
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`file mentions ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const state of ["open", "empty"]) {
        test(state, async ({ page }) => {
          await page.addInitScript(
            (value) => localStorage.setItem("dsp.theme", value),
            theme,
          );
          await boot(page);
          await page.route(
            (url) => url.pathname === `/api/sessions/${cardId}/files`,
            (route) =>
              route.fulfill({
                json:
                  state === "empty"
                    ? []
                    : [
                        { path: "src", kind: "directory" },
                        { path: "src/notes for review.md", kind: "file" },
                        {
                          path: "src/components/navigation/WorkspaceNavigationBreadcrumbs.tsx",
                          kind: "file",
                        },
                        ...Array.from({ length: 12 }, (_, i) => ({
                          path: `src/items/item-${i}.ts`,
                          kind: "file",
                        })),
                      ],
              }),
          );
          await page
            .locator("textarea[data-composer]")
            .fill(state === "empty" ? "Check @unknown" : "Check @src");
          const menu = page.getByRole("listbox", { name: "Files and folders" });
          if (state === "empty")
            await expect(
              page.getByText("No matching files or folders.", { exact: true }),
            ).toBeVisible();
          else {
            await expect(menu.getByRole("option")).toHaveCount(15);
            const prevented = await menu.evaluate(
              (el) =>
                !el.dispatchEvent(
                  new MouseEvent("mousedown", {
                    bubbles: true,
                    cancelable: true,
                  }),
                ),
            );
            expect(prevented).toBe(true);
            await expect(page.locator("textarea[data-composer]")).toBeFocused();
          }
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `composer-files-${state}-${theme}-${width}.png`,
          );
        });
      }
    });
  }
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`live composer ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const state of [
        "queue",
        "steer",
        "stopping",
        "force",
        "error",
        "many",
        "long",
      ]) {
        test(state, async ({ page }) => {
          await page.addInitScript(
            (value) => localStorage.setItem("dsp.theme", value),
            theme,
          );
          const running = ["queue", "steer", "stopping", "force"].includes(
            state,
          );
          const events = [...page0.events];
          if (!running) {
            if (state === "many")
              events.push({
                id: "old",
                seq: 3,
                type: "error",
                text: "The connection closed.",
              });
            events.push({
              id: "latest",
              seq: 4,
              type: "error",
              text:
                state === "long"
                  ? "The service could not read the following file. " +
                    "directory/".repeat(110)
                  : "The service did not respond.",
            });
          }
          await boot(
            page,
            model,
            {},
            [],
            { ...page0, events },
            running,
            state === "steer",
          );
          await expect(
            page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
          ).toHaveCount(0);
          if (running) {
            await page.route(
              (url) =>
                url.pathname === `/api/sessions/${cardId}/stream/interrupt`,
              (route) =>
                route.fulfill({ json: { stopped: true, restoreText: null } }),
            );
            const stop = page.getByRole("button", {
              name: "Stop",
              exact: true,
            });
            await expect(stop).toBeVisible();
            await page
              .locator("textarea[data-composer]")
              .fill("Check the latest changes.");
            await expect(
              page.getByRole("button", {
                name: state === "steer" ? "Steer message" : "Send",
                exact: true,
              }),
            ).toBeVisible();
            await expect(
              page.getByRole("button", { name: "Force stop" }),
            ).toHaveCount(0);
            if (state === "stopping" || state === "force") {
              await stop.click();
              await expect(
                page.getByRole("button", { name: "Stopping" }),
              ).toBeDisabled();
              if (state === "force") {
                await page.clock.fastForward(10000);
                await expect(
                  page.getByRole("button", { name: "Force stop" }),
                ).toBeVisible();
                await expect(stop).toBeEnabled();
              }
            }
          } else {
            await expect(
              page.getByRole("alert").getByRole("button", { name: "Dismiss" }),
            ).toBeVisible();
          }
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `composer-${state}-${theme}-${width}.png`,
          );
        });
      }
    });
  }
}
