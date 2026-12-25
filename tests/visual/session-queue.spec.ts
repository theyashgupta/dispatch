import { expect, test, type Page } from "@playwright/test";
import {
  openCard,
  openConversation,
  reviewPath,
} from "./account-move-fixture.js";
import { expectShot } from "./shot.js";

const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471) + 2;
const gallery = `http://127.0.0.1:${port}/gallery.html`;
const pictures = {
  card: [
    "running",
    "idle",
    "failed",
    "long",
    "many",
    "loading",
    "error",
    "other",
    "question",
    "notice",
  ],
  review: ["cap", "cap-failed"],
};

async function ready(page: Page) {
  await expect(
    page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
  ).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready.then(() => true));
}

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    for (const kind of ["card", "review"] as const) {
      test.describe(`${kind} queue ${width} ${colorScheme}`, () => {
        test.use({
          colorScheme,
          viewport: { width, height: width === 390 ? 844 : 900 },
        });
        for (const state of [
          "empty",
          "loading",
          "error",
          "idle",
          "running",
          "failed",
          "long",
          "many",
          "question",
          "permission",
          "plan",
          "disabled",
          "terminal",
          ...(kind === "card"
            ? ["paused", "other", "notice", "lost", "fork"]
            : ["cap", "cap-failed"]),
        ]) {
          test(state, async ({ page }) => {
            await page.goto(`${gallery}#queue-${kind}-${state}`);
            await expect(page.locator("html")).toHaveAttribute(
              "data-theme",
              colorScheme,
            );
            const main = page.locator("main");
            await expect(main).toBeVisible();
            await ready(page);
            const queue = main.getByRole("region", {
              name: /queued messages?|Message queue/,
            });
            const box = main.locator("[data-composer]");
            if (state === "empty" || state === "terminal") {
              await expect(queue).toHaveCount(0);
              await expect(box).toBeEnabled();
            } else if (state === "loading") {
              await expect(
                queue.getByText("Loading queued messages"),
              ).toBeVisible();
            } else if (state === "error") {
              await expect(queue.getByRole("alert")).toContainText(
                "could not read",
              );
              await expect(
                queue.getByRole("button", { name: "Try again" }),
              ).toBeEnabled();
            } else {
              await expect(queue).toBeInViewport();
              await expect(queue.getByRole("listitem")).toHaveCount(
                state === "many" ? 2 : 1,
              );
              if (state === "many") {
                await queue
                  .getByRole("button", { name: "Show all 4 queued" })
                  .click();
                await expect(queue.getByRole("listitem")).toHaveCount(4);
                await expect(
                  queue.getByRole("button", { name: "Show fewer" }),
                ).toBeVisible();
              }
              if (state === "running")
                await expect(queue.getByText("Send next")).toBeVisible();
              if (state === "idle")
                await expect(queue).toContainText("Dispatch restarted");
              if (state === "failed")
                await expect(queue).toContainText(
                  "Codex possibly has this message",
                );
              if (state.startsWith("cap")) {
                await expect(queue).toContainText("spend cap");
                await expect(
                  main.getByRole("button", { name: "Raise cap" }),
                ).toBeVisible();
              }
              if (state === "other") {
                await expect(queue).toContainText("another session");
                await expect(
                  queue.getByRole("button", { name: /Send/ }),
                ).toHaveCount(0);
              }
              if (["question", "permission", "plan"].includes(state))
                await expect(
                  main.locator("[data-request-panel]"),
                ).toBeVisible();
              if (state === "notice") {
                await expect(box).toHaveCount(0);
                await expect(
                  main.getByText("Resume this session to send messages."),
                ).toBeVisible();
              }
              if (
                [
                  "paused",
                  "disabled",
                  "fork",
                  "lost",
                  "notice",
                  "question",
                  "permission",
                  "plan",
                ].includes(state)
              )
                await expect(
                  queue.getByRole("button", { name: "Send queue" }),
                ).toBeDisabled();
              if (state === "long") {
                await expect(box).toBeInViewport();
                expect(
                  await queue.evaluate((el) => el.scrollWidth - el.clientWidth),
                ).toBeLessThanOrEqual(1);
              }
            }
            await expect(main).not.toContainText("Claude");
            expect(
              await page.evaluate(() => document.documentElement.scrollWidth),
            ).toBeLessThanOrEqual(width);
            await page.mouse.move(0, 0);
            if (pictures[kind].includes(state))
              await expectShot(
                page,
                `queue-${kind}-${state}-${colorScheme}-${width}.png`,
              );
          });
        }

        test("two tabs see the winner of a send and remove race", async ({
          page,
          context,
        }) => {
          const other = await context.newPage();
          const ownerId =
            kind === "card"
              ? "demo"
              : reviewPath.slice(reviewPath.lastIndexOf("/") + 1);
          const row = {
            id: "11111111-1111-4111-8111-111111111111",
            ownerId,
            sessionId: kind === "card" ? "selected" : "review:" + ownerId,
            state: "held",
            files: [],
            text: "Review the migration",
            reason: "restart",
            position: 1,
            rev: 2,
            holdId: "22222222-2222-4222-8222-222222222222",
          };
          let sends = 0;
          let conflicts = 0;
          for (const tab of [page, other]) {
            let refreshed = false;
            await tab.route(
              (url) => url.pathname === "/api/queue",
              (route) => {
                const url = new URL(route.request().url());
                expect(url.searchParams.get("owner")).toBe(ownerId);
                return route.fulfill({
                  json: { rows: refreshed ? [] : [row] },
                });
              },
            );
            if (kind === "card") await openCard(tab, { stream: true });
            else
              await openConversation(tab, "review", {
                account: "a1",
                question: false,
              });
            await ready(tab);
            await tab.route("**/api/queue/**", (route) => {
              const request = route.request();
              refreshed = true;
              if (request.method() === "POST") {
                sends++;
                expect(request.postDataJSON()).toEqual({ rev: row.rev });
                return route.fulfill({ json: { state: "sending" } });
              }
              expect(request.method()).toBe("DELETE");
              conflicts++;
              return route.fulfill({
                status: 409,
                json: { error: "row-sent" },
              });
            });
            await expect(tab.getByText(row.text)).toBeVisible();
          }
          await page
            .getByRole("button", { name: "Send now", exact: true })
            .click();
          await expect(page.getByText(row.text)).toHaveCount(0);
          await other
            .getByRole("region", { name: "1 queued message" })
            .getByRole("button", { name: "Remove" })
            .click();
          await expect(other.getByText(row.text)).toHaveCount(0);
          expect([sends, conflicts]).toEqual([1, 1]);
          await other.close();
        });
      });
    }
  }
}
