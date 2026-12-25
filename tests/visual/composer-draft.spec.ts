import { expect, test } from "@playwright/test";
import { patchBoardRoute } from "./board-route.js";
import { holdOpen } from "./pull-requests-fixture.js";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
test.use({ viewport: { width: 1440, height: 900 } });

test("card draft survives a session change and reload until accepted", async ({
  page,
}) => {
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route((url) => url.pathname === "/api/stream", holdOpen);
  await page.route(
    (url) => url.pathname === "/api/board",
    (route) =>
      patchBoardRoute(route, (body: { cards: { id: string }[] }) => ({
        ...body,
        cards: body.cards.map((card) =>
          ["v-prog", "v-need"].includes(card.id)
            ? {
                ...card,
                activeSessionId: card.id + "-session",
                sessionRuntime: "stream",
                state: "idle",
                sessionLost: false,
              }
            : card,
        ),
      })),
  );
  await page.route(
    (url) => /^\/api\/sessions\/v-(prog|need)\/stream$/.test(url.pathname),
    (route) =>
      route.fulfill({
        json: {
          alive: true,
          turn: "idle",
          queued: 0,
          terminal: false,
          notice: null,
          requests: [],
        },
      }),
  );
  let sends = 0;
  await page.route("**/api/sessions/v-prog/input", (route) => {
    sends++;
    return route.fulfill({ json: { result: "delivered" } });
  });
  await page.goto(`${seeded}/?card=v-prog#/boards/LOCAL`);
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  const box = page.locator("textarea[data-composer]:visible");
  const close = page.getByRole("button", { name: "Close panel" });
  const draft = "Check the status";
  await box.fill(draft);
  await close.click();
  await expect(box).toHaveCount(0);
  await page
    .getByText("Ticket that needs input", { exact: true })
    .first()
    .click();
  await expect(box).toHaveValue("");
  await close.click();
  await expect(box).toHaveCount(0);
  await page
    .getByText("In progress ticket with a session", { exact: true })
    .first()
    .click();
  await expect(box).toHaveValue(draft);
  await page.reload();
  await page
    .getByText("In progress ticket with a session", { exact: true })
    .first()
    .click();
  await expect(box).toHaveValue(draft);
  expect(sends).toBe(0);
  await box.press("Enter");
  await expect.poll(() => sends).toBe(1);
  await expect(box).not.toHaveAttribute("data-send-pending", "true");
  await expect(box).toHaveValue("");
  await page.reload();
  await page
    .getByText("In progress ticket with a session", { exact: true })
    .first()
    .click();
  await expect(box).toHaveValue("");
  expect(sends).toBe(1);
});
