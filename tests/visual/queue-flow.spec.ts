import { test as base, expect as check, type Page } from "@playwright/test";
import type { ChatDetail } from "../../src/shared/chats.js";
import { QueueServer } from "./queue-server.js";

const expect = check.configure({ timeout: 10_000 });
const test = base.extend<
  { chat: ChatDetail; holdSecond: boolean },
  { server: QueueServer }
>({
  server: [
    async ({ browserName }, use) => {
      const server = new QueueServer(browserName);
      try {
        await use(server);
      } finally {
        await server.dispose();
      }
    },
    { scope: "worker", timeout: 30_000 },
  ],
  holdSecond: false,
  chat: async ({ page, server, holdSecond }, use) => {
    await server.prepareChat(holdSecond);
    const chats = server.origin + "/api/chats";
    const response = await page.request.post(chats, {
      timeout: 10_000,
      data: {
        folder: server.folder,
        trustFolder: true,
        permissionMode: "ask",
        text: first,
      },
    });
    await expect(response).toBeOK();
    const chat = (await response.json()) as ChatDetail;
    try {
      await use(chat);
    } finally {
      const deleted = await page.request.delete(chats + "/" + chat.id, {
        timeout: 10_000,
      });
      expect(deleted.status()).toBe(204);
    }
  },
});
test.describe.configure({ timeout: 45_000 });
test.use({ actionTimeout: 10_000, navigationTimeout: 15_000 });

const first = "Check the release notes";
const second = "Review the migration";
const third = "Run the examples";

const box = (page: Page) => page.locator("[data-composer]");
const stop = (page: Page) =>
  page.getByRole("button", { name: "Stop", exact: true });
const rows = (page: Page) =>
  page
    .getByRole("region", { name: /^\d+ queued messages?$/ })
    .getByRole("listitem");
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const transcript = (page: Page) =>
  page.locator(
    '[data-event-id]:not([data-event-id^="queue-"]):not([data-event-id="pending-send"]) [data-slot="card"]',
  );

test.beforeEach(async ({ page, server, chat }) => {
  await page.route(
    (url) => url.origin !== server.origin,
    (route) => route.abort(),
  );
  expect(chat.folder).toBe(server.folder);
  await page.goto(server.origin + "/#/chat/" + chat.id);
  await expect(stop(page)).toBeVisible();
  await expect.poll(() => server.messages()).toEqual([first]);
});

async function send(page: Page, text: string) {
  await box(page).fill(text);
  await box(page).press("Enter");
}

async function enqueue(page: Page, text: string) {
  await send(page, text);
  await expect(box(page)).toHaveValue("");
  await expect(
    row(page, text).getByText("Sends after this turn", { exact: true }),
  ).toBeVisible();
}

async function delivered(page: Page, server: QueueServer, messages: string[]) {
  await expect.poll(() => server.messages()).toEqual(messages);
  await expect(stop(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(0);
  await expect(transcript(page)).toHaveText(messages);
  expect(server.messages()).toEqual(messages);
}

test("waiting messages appear above the composer and reach Claude and the transcript in order", async ({
  page,
  server,
}) => {
  await enqueue(page, second);
  const waiting = row(page, second);
  for (const name of ["Send next", "Remove"])
    await expect(
      waiting.getByRole("button", { name, exact: true }),
    ).toBeVisible();
  const bounds = await waiting.boundingBox();
  const composer = await box(page).boundingBox();
  if (!bounds || !composer) throw new Error("Missing queue or composer");
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(composer.y);
  expect(server.messages()).toEqual([first]);
  await enqueue(page, third);
  expect(server.messages()).toEqual([first]);
  server.release();
  await delivered(page, server, [first, second, third]);
});

test("removing a waiting message prevents delivery", async ({
  page,
  server,
}) => {
  await enqueue(page, second);
  await row(page, second)
    .getByRole("button", { name: "Remove", exact: true })
    .click();
  await expect(rows(page)).toHaveCount(0);
  await enqueue(page, third);
  server.release();
  await delivered(page, server, [first, third]);
});

test("Stop holds a waiting message until Send now", async ({
  page,
  server,
}) => {
  await enqueue(page, second);
  await expect(page.getByText("Working on it").first()).toBeVisible();
  await stop(page).click();
  const held = row(page, second);
  await expect(held).toContainText("Held: you stopped the turn");
  expect(server.messages()).toEqual([first]);
  await held.getByRole("button", { name: "Send now", exact: true }).click();
  await delivered(page, server, [first, second]);
});

test("reload restores both waiting messages and the unsent draft", async ({
  page,
  server,
}) => {
  await enqueue(page, second);
  await enqueue(page, third);
  const draft = "Check the upgrade guide";
  await box(page).fill(draft);
  await page.reload();
  await expect(rows(page).locator("p")).toHaveText([second, third]);
  await expect(rows(page).locator("strong")).toHaveText([
    "Sends after this turn",
    "Sends after this turn",
  ]);
  await expect(box(page)).toHaveValue(draft);
  expect(server.messages()).toEqual([first]);
});

test("retry after a lost reply uses the same id and delivers once", async ({
  page,
  server,
  chat,
}) => {
  const posts: { text: string; id: string }[] = [];
  const input = server.origin + "/api/chats/" + chat.id + "/input";
  await page.route(input, async (route) => {
    const request = route.request();
    expect(request.method()).toBe("POST");
    posts.push(request.postDataJSON() as { text: string; id: string });
    if (posts.length === 1) {
      const reply = await route.fetch({ timeout: 10_000 });
      await expect(reply).toBeOK();
      await route.abort();
    } else await route.continue();
  });
  await page.route(
    (url) => posts.length === 1 && url.pathname === "/api/queue/" + posts[0].id,
    (route) => route.abort(),
  );
  await send(page, second);
  await expect(
    page.getByText(
      "Dispatch did not answer, so this message is locked. Press Send to try the same message again.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(box(page)).toHaveValue(second);
  await expect(box(page)).not.toBeEditable();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(box(page)).toHaveValue("");
  expect(posts).toHaveLength(2);
  expect(posts[0]).toEqual({ text: second, id: expect.any(String) });
  expect(posts[1]).toEqual(posts[0]);
  await expect(row(page, second)).toContainText("Sends after this turn");
  server.release();
  await delivered(page, server, [first, second]);
});

test.describe("server restart", () => {
  test.describe.configure({ timeout: 90_000 });
  test.use({ holdSecond: true });
  test("restart distinguishes a turn awaiting a reply from a waiting message", async ({
    page,
    server,
    chat,
  }) => {
    await enqueue(page, second);
    await enqueue(page, third);
    server.release();
    await expect.poll(() => server.messages()).toEqual([first, second]);
    await expect(row(page, second)).toHaveCount(0);
    await expect(row(page, third)).toContainText("Sends after this turn");
    await page.goto("about:blank");
    await server.stop();
    await server.start();
    await page.goto(server.origin + "/#/chat/" + chat.id);
    await expect(row(page, third)).toContainText("Held: Dispatch restarted");
    const uncertain = row(page, second);
    await expect(
      uncertain.getByText("Claude possibly has this message", { exact: true }),
    ).toBeVisible();
    for (const name of ["Send again", "Remove", "Copy"])
      await expect(
        uncertain.getByRole("button", { name, exact: true }),
      ).toBeVisible();
    expect(server.messages()).toEqual([first, second]);
  });
});
