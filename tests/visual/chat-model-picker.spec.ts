import { expect, test, type Page } from "@playwright/test";
import type { ProviderModels } from "../../src/shared/model-picker.js";
import { holdOpen } from "./pull-requests-fixture.js";

const id = "33333333-3333-4333-8333-333333333333";
const base = "/api/chats/" + id;
const port = Number(process.env.DISPATCH_VISUAL_PORT ?? 48471);
const states = ["ready", "not ready", "started"] as const;
const switches = ["pending", "divider", "limit", "secret", "failed"] as const;
async function mockModels(
  page: Page,
  state: (typeof states)[number] | (typeof switches)[number],
) {
  const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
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
  const switched = state === "divider" || state === "failed";
  const chat = {
    id,
    provider: "codex",
    title: "Explain the retry policy",
    state:
      state === "limit"
        ? "usage_limit_wait"
        : state === "failed"
          ? "api_error"
          : "idle",
    cost: 0,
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
    "/api/chats": state === "ready" || state === "not ready" ? [] : [chat],
    "/api/queue": { rows: [] },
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
      events: [
        { id: "one", seq: 1, type: "user", text: "Explain the retry policy." },
        {
          id: "two",
          seq: 2,
          type: "assistant",
          text: "Requests retry twice after a timeout.",
        },
        ...(switched
          ? [
              {
                id: "three",
                seq: 3,
                type: "provider_switch",
                fromModel: "Model A",
                toModel:
                  "Model-with-an-exceptionally-long-name-for-a-small-screen",
              },
              {
                id: "four",
                seq: 4,
                type: "user",
                text: "What happens after that?",
              },
              {
                id: "five",
                seq: 5,
                type: state === "failed" ? "error" : "assistant",
                text:
                  state === "failed"
                    ? "Codex could not start the turn."
                    : "The request fails.",
              },
            ]
          : []),
      ],
      hasOlder: false,
      format: { unknownCount: 0 },
    },
  };
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === "POST" && path === base + "/provider") {
      const pick: unknown = route.request().postDataJSON();
      data[base] = { ...chat, pendingSwitch: pick };
      return route.fulfill({ status: 204 });
    }
    if (
      state === "secret" &&
      path === base + "/input" &&
      route.request().method() === "POST"
    )
      return route.fulfill({
        status: 409,
        json: {
          error: "handoff-secret",
          message:
            "Switch stopped: your new message looks like it contains a secret. Remove the secret, or stay on Codex.",
        },
      });
    if (route.request().method() !== "GET") return route.abort();
    if (path === "/api/stream" || path === base + "/transcript/stream")
      return holdOpen();
    return path in data
      ? route.fulfill({ json: data[path] })
      : route.fallback();
  });
}

async function waitForScreenshotReady(page: Page) {
  await page.clock.runFor(1_200);
  await expect(
    page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
  ).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function pickClaude(page: Page) {
  await page.getByRole("button", { name: /^Model: Codex Model 1/ }).click();
  await page.getByRole("tab", { name: "Claude" }).click();
  await page.getByRole("option", { name: /Model A/ }).click();
}

test("a trust confirmation saves the pick without retrying the refused draft", async ({
  page,
}) => {
  await mockModels(page, "started");
  const posts: string[] = [];
  await page.route("**" + base + "/input", (route) => {
    posts.push("input");
    return route.fulfill({
      status: 409,
      json: {
        error: "folder-untrusted",
        folder: "/repo",
        message: "Confirm that you trust this folder.",
      },
    });
  });
  await page.route("**" + base + "/provider", (route) => {
    posts.push(route.request().postData() ?? "");
    return route.fallback();
  });
  await page.goto(`http://127.0.0.1:${port}/#/chat/${id}`);
  const draft = page.locator("[data-composer]");
  await draft.fill("Continue the explanation.");
  await pickClaude(page);
  const stay = page.getByRole("button", { name: "Stay on Codex" });
  await expect(stay).toBeEnabled();
  await page.getByRole("button", { name: "Chat actions" }).click();
  await expect(
    page.getByRole("menuitem", { name: /Clear context/ }),
  ).toBeDisabled();
  await expect(
    page.getByText(
      "Send a message or cancel the switch before using a command.",
    ),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await draft.press("Enter");
  const dialog = page.getByRole("alertdialog", { name: "Trust this folder?" });
  await expect(dialog).toContainText("/repo");
  const saved = page.waitForResponse("**" + base + "/provider");
  await dialog.getByRole("button", { name: "Trust and start" }).click();
  await saved;
  await expect(stay).toBeEnabled();
  expect(posts).toHaveLength(3);
  expect(posts[1]).toBe("input");
  expect(JSON.parse(posts[0])).toEqual({
    provider: "claude",
    modelChoice: { model: "a" },
  });
  expect(JSON.parse(posts[2])).toEqual({
    provider: "claude",
    modelChoice: { model: "a" },
    trustFolder: true,
  });
  await expect(draft).toHaveValue("Continue the explanation.");
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe(`Chat models ${colorScheme} ${width}`, () => {
      test.use({ colorScheme, viewport: { width, height: 844 } });
      for (const state of switches) {
        test(state, async ({ page }) => {
          await mockModels(page, state);
          await page.goto(`http://127.0.0.1:${port}/#/chat/${id}`);
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            colorScheme,
          );
          await expect(
            page.getByText("Requests retry twice after a timeout."),
          ).toBeVisible();
          const trigger = page.getByRole("button", {
            name: /^Model: Codex Model 1/,
          });
          await expect(trigger).toBeEnabled();
          const draft = page.locator("[data-composer]");
          if (state === "pending" || state === "secret") {
            await draft.fill("Describe the last attempt.");
            await pickClaude(page);
            await expect(
              page.getByRole("button", { name: "Stay on Codex" }),
            ).toBeEnabled();
            if (state === "pending") {
              await page.reload();
              await expect(
                page.getByText("Context handoff pending"),
              ).toBeVisible();
            } else {
              await draft.press("Enter");
              await expect(
                page.getByText(
                  "Switch stopped: your new message looks like it contains a secret. Remove the secret, or stay on Codex.",
                ),
              ).toBeVisible();
            }
            await expect(draft).toHaveValue("Describe the last attempt.");
            await expect(draft).toBeEditable();
          } else if (state === "limit") {
            await expect(
              page.getByRole("button", { name: "Continue on Claude" }),
            ).toBeEnabled();
          } else {
            await expect(page.getByText(/Context handoff/)).toBeVisible();
            if (state === "failed")
              await expect(
                page.getByText("Codex could not start the turn."),
              ).toBeVisible();
          }
          await waitForScreenshotReady(page);
          await expect(page).toHaveScreenshot(
            `chat-switch-${state}-${colorScheme}-${width}.png`,
          );
          if (state === "failed" || state === "limit") {
            if (state === "failed") await pickClaude(page);
            else
              await page
                .getByRole("button", { name: "Continue on Claude" })
                .click();
            await expect(
              page.getByText("Context handoff pending"),
            ).toBeVisible();
          }
        });
      }
      for (const state of states) {
        test(state, async ({ page }) => {
          await mockModels(page, state);
          const started = state === "started";
          await page.goto(
            `http://127.0.0.1:${port}/#/chat${started ? "/" + id : ""}`,
          );
          await expect(page.locator("html")).toHaveAttribute(
            "data-theme",
            colorScheme,
          );
          const trigger = page.getByRole("button", { name: /^Model:/ });
          if (started)
            await expect(trigger).toHaveAccessibleName(/Codex Model 1/);
          await trigger.click();
          await page
            .getByRole("tab", { name: started ? "Claude" : "Codex" })
            .click();
          if (started) {
            await expect(
              page.getByRole("option", { name: /Model A/ }),
            ).toBeEnabled();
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
          await waitForScreenshotReady(page);
          await expect(page.getByRole("dialog")).toHaveScreenshot(
            `chat-model-picker-${state.replace(" ", "-")}-${colorScheme}-${width}.png`,
          );
        });
      }
    });
  }
}
