import { expect, test, type Page } from "@playwright/test";
import {
  answerPath,
  continueTranscript,
  followUp,
  chatPath,
  reviewPath,
  promptText,
  reply,
  openHeader,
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

/** Server coverage in supervisor-send.test.ts ("a stale session cannot send through a waiting terminal move") and interrupt.service.test.ts ("tmux: stop while a terminal move is waiting"). */
async function recordWaitingWrites(page: Page) {
  const writes: string[] = [];
  await page.route("**/*", (route) => {
    const request = route.request();
    const method = request.method();
    if (method === "GET") return route.fallback();
    const path = new URL(request.url()).pathname;
    writes.push(method + " " + path);
    if (method === "POST" && path === "/api/sessions/demo/input")
      return route.fulfill({ status: 200, json: { result: "unconfirmed" } });
    if (method === "POST" && path === "/api/sessions/demo/stream/interrupt")
      return route.fulfill({
        status: 200,
        json: { stopped: false, restoreText: null },
      });
    return route.fallback();
  });
  return writes;
}

test("Open Terminal takes a waiting move to its prompt", async ({ page }) => {
  const publish = await openCard(page, {});
  const writes = await recordWaitingWrites(page);
  const input = page.getByRole("textbox", { name: "Message Claude" });
  const alert = notice(page).getByRole("alert");
  const message = "Answer in the Terminal tab to finish the move to Team.";
  const open = notice(page).getByRole("button", { name: "Open Terminal" });
  await input.fill("Keep this draft");
  await publish(waiting);
  await expect(alert).toHaveText(message);
  await expect(alert).toBeVisible();
  await expect(open).toBeVisible();
  await expect(move(page)).toHaveCount(0);
  await expect(input).toBeVisible();
  await expect(input).toHaveValue("Keep this draft");
  await checkRow(page, "Default");
  await expect(picker(page, "Default")).toBeVisible();

  await input.press("Enter");
  await expect(
    page.getByText(
      "Sent, but Claude has not shown it yet. Check the Terminal tab.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Stop", exact: true }),
  ).toHaveCount(0);
  await expect(alert).toBeVisible();
  await expect(alert).toHaveText(message);
  await checkRow(page, "Default");
  await expect(picker(page, "Default")).toBeVisible();
  await page.goto(seeded + "/#/boards/LOCAL");
  await expect(
    page
      .locator('[data-column="needs_input"]')
      .getByText("Check the release notes", { exact: true }),
  ).toBeVisible();

  await reopen(page, "card");
  await expect(alert).toHaveText(message);
  await open.click();
  await terminal(page);
  await expect(notice(page).getByRole("button")).toHaveCount(0);
  expect(writes).toEqual(["POST /api/sessions/demo/input"]);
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

const pendingLine = (page: Page) =>
  page
    .getByRole("status")
    .filter({ hasText: "Moves to Team after this turn." });

async function queuePick(page: Page, base: string) {
  const response = page.waitForResponse(
    (r) =>
      new URL(r.url()).pathname === base + "/account" &&
      r.request().method() === "POST",
  );
  await picker(page, "Default").click();
  await page.getByRole("option", { name: "Team", exact: true }).click();
  const result = await response;
  expect(result.request().postDataJSON()).toEqual({ accountId: "a2" });
  expect(result.status()).toBe(202);
  expect(await result.json()).toEqual({ outcome: "queued" });
  await expect(pendingLine(page)).toBeVisible();
  await expect(picker(page, "Default")).toBeVisible();
  await expect(pickNote(page, "chat", "Team")).toHaveCount(0);
}

/**
 * Open a running chat with a queued pick and return the step that ends the turn.
 *
 * @remarks The first idle read can precede the queued move, so the step waits for an idle read that still carries the pending id.
 */
async function queuedChat(page: Page) {
  const state: { account: string; running: boolean; pending?: string } = {
    account: "a1",
    running: true,
  };
  await openConversation(page, "chat", state);
  await queuePick(page, chatPath);
  return async () => {
    state.running = false;
    await page.waitForResponse(async (response) => {
      if (
        new URL(response.url()).pathname !== chatPath ||
        response.request().method() !== "GET"
      )
        return false;
      const chat = (await response.json()) as {
        state: string;
        pendingClaudeAccountId?: string;
      };
      return chat.state === "idle" && chat.pendingClaudeAccountId === "a2";
    });
    state.account = "a2";
    delete state.pending;
    await expect(picker(page, "Team")).toBeVisible();
    await expect(pendingLine(page)).toHaveCount(0);
  };
}

test("M07: A running chat keeps Default until the queued move finishes", async ({
  page,
}) => {
  const finish = await queuedChat(page);
  await finish();
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
});

async function switchAll(
  page: Page,
  idle: string,
  all: string,
  result: string,
) {
  await page.getByRole("button", { name: /^Claude account Default/ }).click();
  await page
    .getByRole("button", { name: "Switch to Team", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Switch to Team" });
  await expect(dialog.getByTestId("switch-count-none")).toHaveText(
    "0 sessions",
  );
  await expect(dialog.getByTestId("switch-count-idle")).toHaveText(idle);
  await expect(dialog.getByTestId("switch-count-all")).toHaveText(all);
  await dialog.getByText("All sessions", { exact: true }).click();
  await dialog.getByRole("button", { name: "Switch account" }).click();
  await expect(dialog.getByRole("status")).toHaveText(result);
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /^Claude account Team/ }),
  ).toBeVisible();
}

const panel = (page: Page) =>
  page.getByRole("region", { name: "Claude asks a question" });
async function chooseAnswer(page: Page) {
  await expect(panel(page).getByText(promptText)).toBeVisible();
  await panel(page).getByText("Fixes", { exact: true }).click();
}

async function sendAnswer(page: Page, base: string) {
  await expect(panel(page).getByText(promptText)).toBeVisible();
  const answer = page.waitForRequest(
    (request) =>
      request.method() === "POST" &&
      new URL(request.url()).pathname === base + answerPath,
  );
  await panel(page)
    .getByRole("button", { name: "Send answer", exact: true })
    .click();
  expect((await answer).postDataJSON()).toEqual({
    choice: "answer",
    answers: { [promptText]: "Fixes" },
  });
  await expect(panel(page)).toHaveCount(0);
  await continueTranscript(page, base);
  await expect(page.getByText(followUp, { exact: true })).toBeVisible();
  await expect(picker(page, "Team")).toBeVisible();
  await expect(pendingLine(page)).toHaveCount(0);
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
}

test("M19: A header switch preserves the card question and selected answer", async ({
  page,
  context,
}) => {
  const publish = await openCard(page, { stream: true, question: true });
  await chooseAnswer(page);
  const header = await context.newPage();
  await openHeader(header, "question", () =>
    publish({ question: true, queued: true }),
  );
  await switchAll(header, "0 sessions", "1 session", "Moved 0, queued 1.");
  await header.close();
  await page.bringToFront();
  await checkRow(page, "Default", "Moves to Team after this turn");
  await expect(picker(page, "Default")).toBeVisible();
  await expect(pendingLine(page)).toBeVisible();
  await sendAnswer(page, "/api/sessions/demo");
  await checkRow(page, "Team");
  await page.goto(seeded + "/#/boards/LOCAL");
  await expect(
    page
      .locator('[data-column="in_progress"]')
      .getByText("Check the release notes", { exact: true }),
  ).toBeVisible();
});

test("M20: A review account pick keeps the answer in the same review", async ({
  page,
}) => {
  await openConversation(page, "review", { account: "a1", question: true });
  await chooseAnswer(page);
  await queuePick(page, reviewPath);
  await sendAnswer(page, reviewPath);
});

test("D-S1: All sessions counts and moves a chat card without a terminal", async ({
  page,
  context,
}) => {
  const publish = await openCard(page, { stream: true });
  await checkRow(page, "Default");
  await expect(tab(page, "Terminal")).toBeDisabled();
  await expect(picker(page, "Default")).toBeVisible();
  const header = await context.newPage();
  await openHeader(header, "idle", () => publish({ account: "a2" }));
  await switchAll(header, "1 session", "1 session", "Moved 1, queued 0.");
  await header.close();
  await page.bringToFront();
  await checkRow(page, "Team");
  await expect(picker(page, "Team")).toBeVisible();
  await expect(move(page)).toHaveCount(0);
});

test("D-W4: All sessions counts terminal, chat and review and skips only legacy", async ({
  page,
}) => {
  await openHeader(page, "mixed");
  await switchAll(
    page,
    "2 sessions",
    "3 sessions",
    "Moved 2, queued 1, skipped 1.",
  );
});

test("D-W6: An older Done card refreshes outside the board window", async ({
  page,
}) => {
  await openCard(page, { outside: true });
  await checkRow(page, "Default");
  const read = page.waitForResponse(async (response) => {
    if (
      new URL(response.url()).pathname !== "/api/cards/demo" ||
      response.request().method() !== "GET"
    )
      return false;
    const { card } = (await response.json()) as {
      card: { claudeAccountId: string };
    };
    return card.claudeAccountId === "a2";
  });
  await pick(page, "Default", "Team", "card");
  expect(await (await read).json()).toMatchObject({
    card: { id: "demo", column: "done", claudeAccountId: "a2" },
  });
  await checkRow(page, "Team");
});

test("D-W7: A chat open in a terminal reports the completed move", async ({
  page,
}) => {
  await openCard(page, { stream: true, terminal: true });
  await tab(page, "Terminal").click();
  await terminal(page);
  await tab(page, "Chat").click();
  await pick(page, "Default", "Team", "card");
  await expect(pickNote(page, "chat", "Team")).toHaveCount(0);
  await tab(page, "Terminal").click();
  await terminal(page);
  await checkRow(page, "Team");
});

test("D-W8: A queued chat move clears the pending line and refreshes models", async ({
  page,
}) => {
  const finish = await queuedChat(page);
  await expect(
    page.getByRole("button", { name: /^Model: .*Sonnet/ }),
  ).toBeVisible();
  await finish();
  await page.getByRole("button", { name: /^Model: .*Opus/ }).click();
  await expect(page.getByRole("option", { name: /Opus/ })).toBeVisible();
  await expect(page.getByRole("option", { name: /Sonnet/ })).toHaveCount(0);
});
