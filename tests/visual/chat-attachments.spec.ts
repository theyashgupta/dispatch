import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import type { SessionAttachment } from "../../src/shared/session-attachments.js";
import type { ChatDetail } from "../../src/shared/chats.js";
import { settingsModelOptions } from "../../src/shared/session-model.js";
const now = process.env.DISPATCH_VISUAL_NOW ?? "2026-10-01T12:00:00.000Z";
const id = "33333333-3333-4333-8333-333333333333";
const chat: ChatDetail = {
  id,
  title: "Review the app icons",
  folder: "/work/app",
  scratch: false,
  state: "idle",
  lastMessageAt: now,
  permissionMode: "ask",
  turnLost: false,
  cost: 0,
  createdAt: now,
  updatedAt: now,
  links: [],
};
const mountains = readFileSync(
  new URL("./attachment-mountains.png", import.meta.url),
);
const shapes = readFileSync(
  new URL("./attachment-shapes.png", import.meta.url),
);
const pictures = new Map([
  ["one", mountains],
  ["two", shapes],
]);
const picture: SessionAttachment = {
  id: "one",
  name: "icon.png",
  kind: "image",
  mime: "image/png",
  size: mountains.length,
};
const note: SessionAttachment = {
  id: "note",
  name: "notes.txt",
  kind: "text",
  mime: "text/plain",
  size: 20,
};
const states = {
  mixed: [
    picture,
    { ...picture, id: "two", name: "alternate.png", size: shapes.length },
    note,
    { ...note, id: "vector", name: "icon.svg" },
    {
      ...note,
      id: "pdf",
      name: "brief.pdf",
      kind: "pdf",
      mime: "application/pdf",
    },
  ],
  "image-only": [picture],
  "long-name": [
    {
      ...note,
      name: "application-icon-" + "revision-".repeat(10) + "final.txt",
    },
  ],
  unavailable: [picture],
} satisfies Record<string, SessionAttachment[]>;
for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test.describe("sent attachments " + theme + " " + width, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      for (const [state, attachments] of Object.entries(states)) {
        test(state, async ({ page }) => {
          await page.clock.setFixedTime(new Date(now));
          await page.addInitScript(
            (value) => localStorage.setItem("dsp.theme", value),
            theme,
          );
          const base = "/api/chats/" + id;
          const events = [
            {
              id: "user",
              seq: 0,
              type: "user",
              text: state === "mixed" ? "Which icon reads better?" : "",
              attachments,
            },
          ];
          const replies: Record<string, unknown> = {
            "/api/chats": [chat],
            [base]: chat,
            "/api/queue": { rows: [] },
            [base + "/stream"]: {
              alive: true,
              turn: "idle",
              queued: 0,
              terminal: false,
              notice: null,
              unsent: null,
              requests: [],
            },
            [base + "/model"]: {
              model: "default",
              effort: "high",
              options: settingsModelOptions(),
              source: "cli",
              busy: false,
            },
            [base + "/transcript"]: {
              found: true,
              sessionId: "chat:" + id,
              generation: "one",
              rev: 1,
              events,
              hasOlder: false,
              format: { unknownCount: 0 },
            },
          };
          await page.route(
            (url) => url.pathname in replies,
            (route) =>
              route.fulfill({
                json: replies[new URL(route.request().url()).pathname],
              }),
          );
          await page.route(
            (url) => url.pathname === "/api/stream",
            (route) => route.abort(),
          );
          await page.route(
            (url) => url.pathname === base + "/transcript/stream",
            () => undefined,
          );
          await page.route("**/api/chat-attachments/**", (route) => {
            const attachmentId = new URL(route.request().url()).pathname
              .split("/")
              .pop();
            const png = pictures.get(attachmentId ?? "");
            return state === "unavailable" || !png
              ? route.fulfill({ status: 404 })
              : route.fulfill({ contentType: "image/png", body: png });
          });
          await page.goto(
            `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}/#/chat/${id}`,
          );
          if (state === "unavailable")
            await expect(page.getByText("icon.png unavailable")).toBeVisible();
          else
            for (const file of attachments) {
              if (file.kind === "image")
                await expect(
                  page.getByRole("img", { name: file.name, exact: true }),
                ).toHaveJSProperty("naturalWidth", 192);
              else
                await expect(
                  page.getByText(file.name, { exact: true }),
                ).toBeVisible();
            }
          await expect(page.getByText("Loading picture…")).toHaveCount(0);
          await expect(page.locator("div.z-9999")).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          await expect(page).toHaveScreenshot(
            `chat-attachments-${state}-${theme}-${width}.png`,
          );
          if (state === "long-name") return;
          const opener = page.getByRole("button", {
            name: "Open picture icon.png",
          });
          await opener.focus();
          await opener.press("Enter");
          const dialog = page.getByRole("dialog", { name: "icon.png" });
          const next = dialog.getByRole("button", { name: "Next picture" });
          if (state === "unavailable") {
            await expect(dialog.getByText(/Picture unavailable/)).toBeVisible();
          } else if (state === "image-only") {
            await expect(dialog).toBeVisible();
            await expect(next).toHaveCount(0);
          } else {
            const viewport = dialog.getByRole("region", {
              name: "icon.png, zoomable picture",
            });
            await expect(viewport.getByRole("img")).toBeVisible();
            await expect(page).toHaveScreenshot(
              `chat-attachments-large-${theme}-${width}.png`,
            );
            await viewport.click();
            await expect(dialog.getByText("200% zoom")).toBeAttached();
            await expect(page).toHaveScreenshot(
              `chat-attachments-zoomed-${theme}-${width}.png`,
            );
            await viewport.press("0");
            await viewport.press("ArrowLeft");
            await expect(
              page.getByRole("dialog", { name: "alternate.png" }),
            ).toBeVisible();
            await page.keyboard.press("ArrowRight");
            await expect(dialog).toBeVisible();
            await expect(viewport.getByRole("img")).toBeVisible();
            await viewport.press("Enter");
            await expect(dialog.getByText("200% zoom")).toBeAttached();
            await next.click();
            await expect(
              page
                .getByRole("dialog", { name: "alternate.png" })
                .getByText("100% zoom"),
            ).toBeAttached();
            await page.keyboard.press("ArrowRight");
            await expect(dialog).toBeVisible();
          }
          await page.keyboard.press("Escape");
          await expect(opener).toBeFocused();
        });
      }
    });
  }
}
