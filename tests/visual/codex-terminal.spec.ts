import { expect, test } from "@playwright/test";
import type { Card } from "../../src/shared/types.js";
import { patchBoardRoute } from "./board-route.js";

const base = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const output = "Codex reviewed the changes. All checks passed.";

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`Codex terminal ${colorScheme} ${width}`, () => {
      test.use({ colorScheme, viewport: { width, height: 844 } });

      test("shows the active session in the Terminal tab", async ({ page }) => {
        await page.clock.setFixedTime(now);
        await page.addInitScript((theme) => {
          localStorage.setItem("dsp.theme", theme);
        }, colorScheme);
        await page.route("**/api/**", (route) => {
          const request = route.request();
          const path = new URL(request.url()).pathname;
          if (request.method() !== "GET" || path === "/api/stream")
            return route.abort();
          if (path === "/api/board")
            return patchBoardRoute(route, (body: { cards: Card[] }) => ({
              ...body,
              cards: body.cards.map((card) =>
                card.id === "v-prog"
                  ? {
                      ...card,
                      sessionRuntime: "stream",
                      sessionLost: false,
                      state: "idle",
                      claudeSessionId: "codex-thread",
                      ttydPort: 7681,
                      sessionSummaries: card.sessionSummaries?.map(
                        (session) => ({
                          ...session,
                          agentLabel: "Codex",
                          lost: false,
                        }),
                      ),
                    }
                  : card,
              ),
            }));
          return route.fallback();
        });
        await page.route("**/sessions/v-prog-session/terminal/", (route) =>
          route.fulfill({
            contentType: "text/html",
            body: `<style>body { background: #171717; color: #eee } pre { white-space: pre-wrap }</style><pre>${output}</pre>`,
          }),
        );

        await page.goto(`${base}/?card=v-prog#/boards/LOCAL`);
        await expect(page.locator("html")).toHaveAttribute(
          "data-theme",
          colorScheme,
        );
        const panel = page.getByRole("complementary", {
          name: "Ticket detail",
        });
        const tab = panel.getByRole("tab", { name: "Terminal", exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        await expect(
          panel
            .getByTitle("Live terminal for VIS-102")
            .contentFrame()
            .getByText(output),
        ).toBeVisible();
        await expect(
          page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
        ).toHaveCount(0);
        await page.evaluate(() => document.fonts.ready);
        await expect(panel).toHaveScreenshot(
          `codex-terminal-${colorScheme}-${width}.png`,
        );
      });
    });
  }
}
