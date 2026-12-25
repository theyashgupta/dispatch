import { expect, test, type Page } from "@playwright/test";
import type { ProviderModels } from "../../src/shared/model-picker.js";
import { holdOpen } from "./pull-requests-fixture.js";

const id = "33333333-3333-4333-8333-333333333333";
const base = "/api/chats/" + id;
const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471);
const states = ["ready", "not ready", "locked", "failed"] as const;
async function mockModels(page: Page, state: (typeof states)[number]) {
  const models = Array.from({ length: 20 }, (_, i) => ({
    value: `m${i}`,
    label:
      i === 1 ? "Model with a very long name ".repeat(5) : `Model ${i + 1}`,
    efforts: ["low", "high", "fast"],
    defaultEffort: "fast",
  }));
  const providers: ProviderModels[] = [
    {
      id: "claude",
      label: "Claude",
      state: "ready",
      models: [{ value: "a", label: "Model A", efforts: ["high"] }],
    },
    {
      id: "codex",
      label: "Codex",
      state: state === "not ready" ? "not-logged-in" : "ready",
      models: state === "not ready" ? [] : models,
    },
  ];
  const at = "2026-01-01T00:00:00Z";
  const chat = {
    id,
    provider: "codex",
    title: "Explain the retry policy",
    state: "idle",
    folder: "/repo",
    scratch: false,
    lastMessageAt: at,
    createdAt: at,
    updatedAt: at,
    permissionMode: "ask",
    turnLost: false,
    links: [],
    modelChoice: { model: "m0", effort: "fast" },
  };
  const data: Record<string, unknown> = {
    "/api/providers/models": providers,
    "/api/chats": state === "locked" ? [chat] : [],
    "/api/accounts": { accounts: [] },
    "/api/workspace-folders": { folders: [], lastUsed: null },
    [base]: chat,
    [base + "/model"]: {
      ...chat.modelChoice,
      options: models,
      source: "cli",
      busy: false,
    },
    [base + "/stream"]: {
      alive: true,
      turn: "idle",
      queued: 0,
      requests: [],
      terminal: false,
      notice: null,
      unsent: null,
    },
    [base + "/transcript"]: {
      found: true,
      sessionId: id,
      generation: "g",
      rev: 1,
      events: [],
      hasOlder: false,
      format: { unknownCount: 0 },
    },
  };
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") return route.abort();
    if (path === "/api/providers/models" && state === "failed")
      return route.fulfill({ status: 500, json: {} });
    if (path === "/api/stream" || path === base + "/transcript/stream")
      return holdOpen();
    return path in data
      ? route.fulfill({ json: data[path] })
      : route.fallback();
  });
}
for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`Chat models ${colorScheme} ${width}`, () => {
      test.use({ colorScheme, viewport: { width, height: 844 } });
      for (const state of states) {
        test(state, async ({ page }) => {
          await mockModels(page, state);
          const locked = state === "locked";
          const effort = "fast".repeat(20);
          const search = state === "failed" ? `?effort=${effort}` : "";
          await page.goto(
            `http://127.0.0.1:${port}/#/chat${locked ? "/" + id : ""}${search}`,
          );
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            colorScheme,
          );
          const trigger = page.getByRole("button", { name: /^Model:/ });
          await expect(trigger).toBeVisible();
          await expect(
            page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
          ).toHaveCount(0);
          if (state === "failed") {
            await expect(
              page.getByText(
                `The model list did not load, so the effort "${effort}" from the link is not used. Open the model list to try again.`,
              ),
            ).toBeVisible();
            await page.evaluate(() => document.fonts.ready);
            await expect(page).toHaveScreenshot(
              `chat-model-picker-effort-note-${colorScheme}-${width}.png`,
            );
            return;
          }
          if (locked)
            await expect(trigger).toHaveAccessibleName(/Codex Model 1/);
          await trigger.click();
          await page
            .getByRole("tab", { name: locked ? "Claude" : "Codex" })
            .click();
          if (locked) {
            await expect(
              page.getByText("A started chat stays on its provider"),
            ).toBeVisible();
            await expect(
              page.getByRole("option", { name: /Model A/ }),
            ).toBeDisabled();
          } else if (state === "not ready") {
            await expect(
              page.getByText(/Codex is not signed in/),
            ).toBeVisible();
            await expect(
              page.getByRole("link", { name: "Settings" }),
            ).toHaveAttribute("href", "#/settings/accounts");
          } else {
            await page
              .getByRole("option", { name: "Model 1", exact: true })
              .click();
            await expect(trigger).toHaveAccessibleName(
              /Codex Model 1, effort fast/,
            );
            await trigger.click();
            await expect(
              page.getByRole("radio", { name: "fast" }),
            ).toBeChecked();
            await expect(page.getByRole("option")).toHaveCount(20);
          }
          await page.evaluate(() => document.fonts.ready);
          await expect(page.getByRole("dialog")).toHaveScreenshot(
            `chat-model-picker-${state.replace(" ", "-")}-${colorScheme}-${width}.png`,
          );
        });
      }
    });
  }
}
