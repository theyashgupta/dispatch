import { expect, test, type Page } from "@playwright/test";
import {
  available,
  longName,
  openCard,
  openConversation,
  picker,
  reopen,
  showComposer,
} from "./account-move-fixture.js";
import { seeded } from "./pull-requests-fixture.js";

const notice = (page: Page) => page.getByTestId("live-resume-failure");
const move = (page: Page) =>
  page.getByRole("button", { name: "Move in terminal", exact: true });
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true });
const stuck = { phase: "available", reason: available() } as const;
const waiting = { phase: "waiting", reason: available() } as const;

async function checkRow(page: Page, name: string, pending?: string) {
  const tools = page.getByRole("button", { name: /Session tools/ });
  const chip = page.getByTestId("session-account-label");
  await expect(chip.or(tools)).toBeVisible();
  const collapsed = await tools.isVisible();
  if (collapsed) await tools.click();
  await expect(chip).toBeVisible();
  await expect(chip).toHaveText(name);
  const line = page.getByTestId("session-pending");
  if (pending) await expect(line).toHaveText(pending);
  else await expect(line).toHaveCount(0);
  if (collapsed) await page.keyboard.press("Escape");
}

async function terminal(page: Page) {
  await expect(tab(page, "Terminal")).toHaveAttribute("aria-selected", "true");
  await expect(
    page
      .getByTitle("Live terminal for LOCAL-42")
      .contentFrame()
      .getByText("Release notes checked. Two changes to add."),
  ).toBeVisible();
}

for (const width of [390, 1440]) {
  test(`Chat and Terminal show the same move notice and button at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const reason = available(longName);
    await openCard(page, { ...stuck, reason }, longName);
    await page.evaluate(() => document.fonts.ready);
    if (width === 1440)
      await expect(
        page
          .locator(
            '[data-sidebar="footer"] [role="status"][aria-live="polite"]',
          )
          .first(),
      ).toBeEmpty();
    for (const name of ["Chat", "Terminal"]) {
      if (name === "Terminal") {
        await tab(page, name).click();
        await terminal(page);
      }
      await expect(tab(page, name)).toHaveAttribute("aria-selected", "true");
      const alert = notice(page).getByRole("alert");
      await expect(alert).toHaveText(reason);
      await expect(move(page)).toBeEnabled();
      for (const element of [alert, move(page)]) {
        await expect(element).toBeVisible();
        await expect(element).toBeInViewport({ ratio: 0.99 });
      }
      expect(
        await notice(page).evaluate((root) =>
          [root, ...root.querySelectorAll("*")].every(
            (node) => node.scrollWidth <= node.clientWidth + 1,
          ),
        ),
      ).toBe(true);
    }
  });
}

test("Move in terminal submits the selected session and opens Terminal", async ({
  page,
}) => {
  await openCard(page, stuck);
  const request = page.waitForRequest("**/api/cards/demo/session/account");
  await move(page).click();
  expect((await request).postDataJSON()).toEqual({
    sessionId: "selected",
    accountId: "a2",
    inTerminal: true,
  });
  await terminal(page);
});

test("Open Terminal takes a waiting move to its prompt", async ({ page }) => {
  await openCard(page, waiting);
  await expect(notice(page).getByRole("alert")).toHaveText(
    "Answer in the Terminal tab to finish the move to Team.",
  );
  await notice(page).getByRole("button", { name: "Open Terminal" }).click();
  await terminal(page);
  await expect(notice(page).getByRole("button")).toHaveCount(0);
});

for (const record of [
  {
    title: "A confirmed target records Team",
    name: "Team",
    account: "a2",
    reason:
      "The move to Team did not finish. The terminal is on Team. Open the terminal.",
  },
  {
    title: "An unreadable folder leaves Default recorded",
    name: "Default",
    account: "a1",
    reason: "Did not move to Team. Open the terminal to check the session.",
  },
  {
    title: "A restored shell keeps Default",
    name: "Default",
    account: "a1",
    reason: "Did not move to Team. Still on Default.",
  },
]) {
  test(record.title + " in Needs input", async ({ page }) => {
    await openCard(page, { account: record.account, reason: record.reason });
    await expect(notice(page).getByRole("alert")).toHaveText(record.reason);
    await checkRow(page, record.name);
    await page.goto(seeded + "/#/boards/LOCAL");
    await expect(
      page
        .locator('[data-column="needs_input"]')
        .getByText("Check the release notes", { exact: true }),
    ).toBeVisible();
  });
}

test("A pinned session has no move notice or action", async ({ page }) => {
  await openCard(page, { pinned: true });
  await checkRow(page, "Default");
  await expect(notice(page)).toHaveCount(0);
  await expect(move(page)).toHaveCount(0);
});

test("A ready session clears the waiting notice", async ({ page }) => {
  const publish = await openCard(page, waiting);
  await expect(notice(page)).toBeVisible();
  await publish({ account: "a2" });
  await checkRow(page, "Team");
  await expect(notice(page)).toHaveCount(0);
  await expect(move(page)).toHaveCount(0);
});

test("A queued move updates both account rows at turn end", async ({
  page,
}) => {
  const publish = await openCard(page, { queued: true });
  await checkRow(page, "Default", "Moves to Team after this turn");
  await publish({ account: "a2" });
  await checkRow(page, "Team");
  await expect(page.getByText(/Moves to Team after this turn/)).toHaveCount(0);
  await tab(page, "Terminal").click();
  await terminal(page);
  await checkRow(page, "Team");
});

const views = ["chat", "review", "card"] as const;
type View = (typeof views)[number];

function pickNote(page: Page, view: View, name: string) {
  const text =
    view === "card" ? `Moved to ${name}.` : `The next message runs on ${name}.`;
  return page.getByRole("status").filter({ hasText: text });
}

async function pick(page: Page, from: string, to: string, view: View = "chat") {
  await picker(page, from).click();
  await page.getByRole("option", { name: to, exact: true }).click();
  await expect(picker(page, to)).toBeVisible();
  await expect(pickNote(page, view, to)).toBeVisible();
}

test("An account_moved event refreshes a second open chat", async ({
  page,
  context,
}) => {
  const state = { account: "a1" };
  const other = await context.newPage();
  const notify = await openConversation(other, "chat", state);
  await openConversation(page, "chat", state);
  await pick(page, "Default", "Team");
  await expect(picker(other, "Default")).toBeVisible();
  await notify();
  await expect(picker(other, "Team")).toBeVisible();
});

test("A header switch refreshes open chat and review via account_moved", async ({
  page,
  context,
}) => {
  const state = { account: "a1" };
  const review = await context.newPage();
  const notifyChat = await openConversation(page, "chat", state);
  const notifyReview = await openConversation(review, "review", state);
  state.account = "a2";
  await Promise.all([notifyChat(), notifyReview()]);
  for (const view of [page, review])
    await expect(picker(view, "Team")).toBeVisible();
});

test("A header switch clears the previous pick note beside Studio", async ({
  context,
}) => {
  for (const view of views) {
    await test.step(view, async () => {
      const page = await context.newPage();
      const state = { account: "a1" };
      const notify = await openConversation(page, view, state);
      await pick(page, "Default", "Team", view);
      state.account = "a3";
      await notify();
      await expect(picker(page, "Studio")).toBeVisible();
      await expect(pickNote(page, view, "Team")).toHaveCount(0);
      await page.close();
    });
  }
});

test("Switching back shows only the latest pick note until reload", async ({
  context,
}) => {
  for (const view of views) {
    await test.step(view, async () => {
      const page = await context.newPage();
      await openConversation(page, view, { account: "a1" });
      await pick(page, "Default", "Team", view);
      await pick(page, "Team", "Default", view);
      await expect(pickNote(page, view, "Team")).toHaveCount(0);
      await reopen(page, view);
      await showComposer(page, view);
      for (const name of ["Team", "Default"])
        await expect(pickNote(page, view, name)).toHaveCount(0);
      await page.close();
    });
  }
});
