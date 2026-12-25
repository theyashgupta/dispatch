import { test, expect, type Page } from "@playwright/test";
import { mockAccounts } from "./accounts-fixture.js";
import type { ChatDetail } from "../../src/shared/chats.js";
import { settingsModelOptions } from "../../src/shared/session-model.js";
import type { QueueRow } from "../../src/shared/chat-queue.js";

const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const at = new Date(now - 60000).toISOString();
const id = "33333333-3333-4333-8333-333333333333";
const chat: ChatDetail = {
  id,
  title: "Check the share link expiry test",
  folder: "/Users/visual/code/app",
  scratch: false,
  state: "idle",
  lastMessageAt: at,
  permissionMode: "ask",
  turnLost: false,
  cost: 0.42,
  createdAt: at,
  updatedAt: at,
  links: [],
};
const held: QueueRow = {
  id: "44444444-4444-4444-8444-444444444444",
  ownerId: id,
  sessionId: "chat:" + id,
  state: "held",
  text: "Check the expiry date in the test fixture.",
  files: [],
  position: 1,
  rev: 2,
  reason: "stopped",
  holdId: "66666666-6666-4666-8666-666666666666",
};
const rows: QueueRow[] = [
  held,
  {
    ...held,
    id: "55555555-5555-4555-8555-555555555555",
    state: "failed",
    text: "Run the share link tests again.",
    position: 2,
    reason: "not-sent",
    holdId: null,
  },
];
const base = "/api/chats/" + id;
const json: Record<string, unknown> = {
  "/api/chats": [chat],
  [base]: chat,
  [base + "/stream"]: {
    alive: false,
    turn: "idle",
    queued: 0,
    terminal: false,
    notice: null,
    unsent: null,
    requests: [],
  },
  [base + "/model"]: {
    model: "claude-sonnet-5-5",
    effort: "high",
    options: settingsModelOptions(),
    source: "cli",
    busy: false,
  },
  [base + "/transcript"]: {
    found: true,
    sessionId: id,
    generation: "chat",
    rev: 1,
    events: [
      {
        id: "one",
        seq: 1,
        type: "user",
        text: "Why does the share link test fail?",
        at,
      },
    ],
    hasOlder: false,
    format: { unknownCount: 0 },
  },
  "/api/queue": { rows },
};
async function openChat(
  page: Page,
  theme: string,
  responses: Record<string, unknown>,
  holdBoardStream = false,
) {
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.addInitScript(
    (value) => localStorage.setItem("dsp.theme", value),
    theme,
  );
  await mockAccounts(page, now);
  await page.route(
    (url) => url.pathname === "/api/stream",
    (route) => (holdBoardStream ? undefined : route.abort()),
  );
  await page.route(
    (url) => url.pathname === base + "/transcript/stream",
    () => undefined,
  );
  await page.route(
    (url) => url.pathname in responses,
    (route) =>
      route.fulfill({
        json: responses[new URL(route.request().url()).pathname],
      }),
  );
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(
    `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}/#/chat/${id}`,
  );
  await accounts;
  await expect(page.locator("div.z-9999")).toHaveCount(0);
}

for (const [theme, width] of [
  ["light", 1440],
  ["dark", 390],
] as const) {
  test.describe(`queued chat ${theme} ${width}`, () => {
    test.use({ colorScheme: theme, viewport: { width, height: 900 } });
    test("held and failed messages", async ({ page }) => {
      await openChat(page, theme, json);
      await expect(page.getByText("Held", { exact: true })).toBeVisible();
      await expect(page.getByText("Not sent", { exact: true })).toBeVisible();
      await expect(
        page.getByText("Why does the share link test fail?"),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect(page).toHaveScreenshot(`chat-queue-${theme}-${width}.png`);
    });
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test.describe(`steer ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const state of [
        "idle",
        "empty",
        "draft",
        "long",
        "attachment",
        "uploading",
        "failed",
        "many",
        "permission",
        "stopping",
        "refused",
        "unknown",
      ]) {
        test(state, async ({ page }) => {
          const running = state !== "idle" && state !== "unknown";
          const request = {
            id: "permission",
            kind: "permission",
            toolName: "Edit",
            summary: "Update the test fixture",
            input: "fixture.ts",
            canAllowSession: false,
            agent: "Codex",
            options: [
              {
                id: "allow_once",
                kind: "allow",
                scope: "once",
                label: "Allow once",
              },
              { id: "deny", kind: "deny", scope: "once", label: "Deny" },
            ],
            at,
          };
          const model = "gpt-5.5";
          const options = [
            {
              value: model,
              label: "GPT-5.5",
              efforts: ["low", "medium", "high", "xhigh"],
            },
          ];
          const detail: ChatDetail = {
            ...chat,
            folder: "/project",
            provider: "codex",
            modelChoice: { model, effort: "high" },
          };
          const responses = {
            ...json,
            "/api/chats": [detail],
            [base]: detail,
            "/api/providers/models": [
              { id: "codex", label: "Codex", state: "ready", models: options },
            ],
            [base + "/commands"]: {
              commands: [],
              capabilities: { readsFileMentions: false },
            },
            [base + "/model"]: {
              model,
              effort: "high",
              options,
              source: "cli",
              busy: running,
            },
            [base + "/stream"]: {
              alive: true,
              turn: running ? "running" : "idle",
              canSteer: running,
              agentLabel: "Codex",
              requests: state === "permission" ? [request] : [],
              queued: 0,
              terminal: false,
              notice: null,
              unsent: null,
            },
            "/api/queue": {
              rows:
                state === "unknown"
                  ? [{ ...rows[1], reason: "steer-unknown" }]
                  : [],
            },
          };
          await page.route("**/stream/interrupt", () => undefined);
          await page.route("**/input", (route) =>
            route.fulfill({ status: 409, json: { error: "steer-refused" } }),
          );
          await openChat(page, theme, responses, true);
          const box = page.locator("[data-composer]");
          const send = page.getByRole("button", {
            name: running ? "Steer message" : "Send",
            exact: true,
          });
          const stop = page.getByRole("button", { name: "Stop", exact: true });
          if (running) await expect(stop).toBeVisible();
          if (state === "permission") {
            const panel = page.locator("[data-request-panel]");
            for (const name of ["Allow once", "Deny"])
              await expect(panel.getByRole("button", { name })).toBeVisible();
          }
          if (state === "unknown")
            await expect(
              page.getByText(/may not have been delivered/),
            ).toBeVisible();
          const draft = "Check the expiry date before changing the fixture.";
          if (
            running &&
            ![
              "empty",
              "permission",
              "attachment",
              "uploading",
              "failed",
              "many",
            ].includes(state)
          )
            await box.fill(state === "long" ? draft.repeat(40) : draft);
          if (["attachment", "uploading", "failed", "many"].includes(state)) {
            await page.route("**/api/chat-uploads?*", (route) => {
              if (state === "uploading") return;
              if (state === "failed")
                return route.fulfill({ status: 500, json: {} });
              const name = new URL(route.request().url()).searchParams.get(
                "name",
              );
              return route.fulfill({
                json: {
                  name,
                  uploadId: name,
                  kind: "text",
                  mime: "text/plain",
                  size: 5,
                },
              });
            });
            await page
              .locator('input[type="file"]')
              .first()
              .setInputFiles(
                Array.from({ length: state === "many" ? 100 : 1 }, (_, i) => ({
                  name:
                    state === "many"
                      ? "revision-".repeat(12) + i + ".txt"
                      : "notes.txt",
                  mimeType: "text/plain",
                  buffer: Buffer.from("notes"),
                })),
              );
            const strip = page.getByRole("list", { name: "Attached files" });
            await expect(strip.getByRole("listitem")).toHaveCount(
              state === "many" ? 100 : 1,
            );
            if (state === "failed")
              await expect(
                page.getByRole("button", {
                  name: "Retry upload for notes.txt",
                }),
              ).toBeVisible();
            if (state === "uploading" || state === "failed")
              await expect(send).toBeDisabled();
            else await expect(send).toBeEnabled();
            if (state === "many")
              expect(
                await strip.evaluate((el) => el.scrollHeight > el.clientHeight),
              ).toBe(true);
          }
          if (state === "stopping") {
            await stop.click();
            await expect(stop).toBeDisabled();
          }
          if (state === "refused") {
            await send.click();
            const refusal = "Your draft is still here";
            await expect(
              page.getByRole("alert").filter({ hasText: refusal }),
            ).toBeVisible();
            await expect(page.getByText(refusal)).toHaveCount(1);
            await expect(box).toHaveValue(draft);
            await expect(box).not.toHaveAttribute("data-send-pending", "true");
          }
          await expect(page.getByText(/Claude/)).toHaveCount(0);
          await expect(page.getByText(/Disconnected/)).toHaveCount(0);
          if (["empty", "permission", "stopping"].includes(state))
            await expect(send).toHaveCount(0);
          else await expect(send).toBeVisible();
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `steer-${state}-${theme}-${width}.png`,
          );
        });
      }
    });
  }
}
