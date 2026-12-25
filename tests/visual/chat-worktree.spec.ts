import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type {
  ChatDetail,
  ChatWorktreeStatus,
  ChatRepository,
} from "../../src/shared/chats.js";
import {
  DEFAULT_AGENT_LABEL,
  type StreamStatus,
} from "../../src/shared/stream-session.js";
import {
  settingsModelOptions,
  type SessionModelState,
} from "../../src/shared/session-model.js";
import { createTranscriptMapper } from "../../src/server/modules/providers/index.js";
import { mockAccounts } from "./accounts-fixture.js";
import { holdOpen } from "./pull-requests-fixture.js";
import { expectShot } from "./shot.js";

const seeded = `http://127.0.0.1:${process.env.DISPATCH_VISUAL_PORT}`;
const now = Date.parse(process.env.DISPATCH_VISUAL_NOW ?? "");
const id = "33333333-3333-4333-8333-333333333333";
const base = "/api/chats/" + id;
const repo = "/Users/visual/code/app";
const other = "/Users/visual/notes";
const folder = `/Users/visual/.dispatch/chats/${id}/app`;
const branch = "chat/33333333";
const longBranch = "chat/" + "x".repeat(195);
const longFolder = folder + "/project-folder".repeat(12);
const longFolderName = "customer-notification-settings";
const clean = { state: "clean", changed: 0 } as const;
const dirty = { state: "dirty", changed: 3 } as const;
const composer = (page: Page) =>
  page.getByRole("textbox", { name: `Message ${DEFAULT_AGENT_LABEL}` });
const locationOf = (page: Page) =>
  page.getByRole("button", { name: /^Folder:/ });

async function openChat(
  page: Page,
  options: {
    home?: boolean;
    long?: boolean;
    folder?: string;
    permissionMode?: ChatDetail["permissionMode"];
    status?: ChatWorktreeStatus | "loading" | "error";
  } = {},
) {
  const at = new Date(now - 60000).toISOString();
  const chat: ChatDetail = {
    id,
    title: "Check the share link expiry test",
    folder: options.folder ?? (options.long ? longFolder : folder),
    worktree: { repo, branch: options.long ? longBranch : branch },
    scratch: false,
    state: "idle",
    lastMessageAt: at,
    permissionMode: options.permissionMode ?? "ask",
    turnLost: false,
    cost: 0.42,
    createdAt: at,
    updatedAt: at,
    links: [],
  };
  const mapper = createTranscriptMapper({ cwd: chat.folder });
  const events = readFileSync(
    new URL("./fixtures/chat-session.jsonl", import.meta.url),
    "utf8",
  )
    .replaceAll("__CWD__", chat.folder)
    .split("\n")
    .filter(Boolean)
    .flatMap((line) => mapper.push(line));
  const models = settingsModelOptions();
  const data: Record<string, unknown> = {
    "/api/chats": [chat],
    "/api/workspace-folders": { folders: [repo, other], lastUsed: null },
    [base]: chat,
    [base + "/stream"]: {
      alive: true,
      turn: "idle",
      queued: 0,
      terminal: false,
      notice: null,
      unsent: null,
      requests: [],
    } satisfies StreamStatus,
    [base + "/model"]: {
      model: models[0].value,
      effort: "high",
      options: models,
      source: "cli",
      busy: false,
    } satisfies SessionModelState,
    [base + "/transcript"]: {
      found: true,
      sessionId: "11111111-1111-4111-8111-111111111111",
      generation: "gen-chat",
      rev: 1,
      events,
      hasOlder: false,
      format: mapper.format(),
    },
  };
  await page.clock.install({ time: now });
  await page.clock.setFixedTime(now);
  await page.route("**/api/**", (route) => {
    const request = route.request();
    if (request.method() !== "GET") return route.abort();
    const url = new URL(request.url());
    if (url.pathname === "/api/chats/repository") {
      const answer: ChatRepository =
        url.searchParams.get("folder") === repo
          ? { repository: true, base: "main" }
          : { repository: false };
      return route.fulfill({ json: answer });
    }
    if (url.pathname === base + "/worktree") {
      if (options.status === "loading") return holdOpen();
      if (options.status === "error")
        return route.fulfill({ status: 500, json: { error: "failed" } });
      return route.fulfill({ json: options.status ?? clean });
    }
    return url.pathname in data
      ? route.fulfill({ json: data[url.pathname] })
      : route.fallback();
  });
  await page.route(
    (url) =>
      url.pathname === "/api/stream" ||
      url.pathname === base + "/transcript/stream",
    holdOpen,
  );
  await mockAccounts(page, now);
  const accounts = page.waitForResponse("**/api/accounts");
  await page.goto(seeded + "/#/chat" + (options.home ? "" : "/" + id));
  await accounts;
  await expect(page.locator("div.z-9999")).toHaveCount(0);
  await expect(composer(page)).toBeEnabled();
  if (!options.home)
    await expect(
      page
        .getByRole("log", { name: "Session conversation" })
        .getByText("Want me to open a pull request?"),
    ).toBeVisible();
}

const notes = {
  scratch: "No worktree, no branch. Pick a folder to work in a repository.",
  "not-repository":
    "No worktree, no branch. This folder is not a git repository.",
  "repository-off": `No worktree, no branch. ${DEFAULT_AGENT_LABEL} works in the folder itself.`,
  "repository-on": `${DEFAULT_AGENT_LABEL} works in a new worktree on a new branch from main.`,
};

async function expectPhoneTarget(target: Locator) {
  const width = target.page().viewportSize()?.width;
  if (width !== 390 && width !== 320) return;
  await expect(target).toBeVisible();
  await expect
    .poll(async () => (await target.boundingBox())?.height ?? 0)
    .toBeGreaterThanOrEqual(44);
}

async function clickControlRow(dialog: Locator, name: string) {
  const row = dialog.locator("label").filter({ hasText: name });
  await expectPhoneTarget(row);
  const box = await row.boundingBox();
  if (!box) throw new Error(`Cannot measure the row for ${name}.`);
  await row.click({ position: { x: box.width - 5, y: box.height - 5 } });
}

async function openWorktreeMenu(page: Page) {
  const trigger = locationOf(page);
  await expectPhoneTarget(trigger);
  await trigger.click();
  const offer = page.getByRole("menuitemcheckbox", {
    name: /New worktree for this chat/,
  });
  await expectPhoneTarget(offer);
  return offer;
}

async function pickFolder(page: Page, path: string) {
  await locationOf(page).click();
  await page
    .getByRole("menuitemradio")
    .and(page.getByTitle(path, { exact: true }))
    .click();
  await expect(page.getByRole("menu")).toHaveCount(0);
}
async function enableWorktree(page: Page) {
  await pickFolder(page, repo);
  await expect(page.getByText(notes["repository-off"])).toBeVisible();
  const offer = await openWorktreeMenu(page);
  await expect(offer).toBeEnabled();
  await expect(offer).not.toBeChecked();
  await offer.click();
  await expect(locationOf(page)).toHaveAccessibleName(
    `Folder: ${repo}, new worktree`,
  );
  await expect(page.getByText(notes["repository-on"])).toBeVisible();
}

async function openHomeNote(page: Page, state: keyof typeof notes) {
  await openChat(page, { home: true });
  if (state === "repository-on") await enableWorktree(page);
  else if (state !== "scratch")
    await pickFolder(page, state === "repository-off" ? repo : other);
  await expect(page.getByText(notes[state], { exact: true })).toBeVisible();
}

async function openDelete(page: Page, missing = false) {
  await page.getByRole("button", { name: "Chat actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  const dialog = page.getByRole("alertdialog");
  if (missing) {
    await expect(
      dialog.getByText(
        "The worktree folder is gone. Dispatch removes its record from the repository. The branch stays.",
        { exact: true },
      ),
    ).toBeVisible();
  } else {
    await expect(dialog.getByText(`the branch ${branch} stay.`)).toBeVisible();
  }
  return dialog;
}

async function expectWorktreeHeader(
  page: Page,
  name: string,
  path: string,
  shortName: string,
  permission = "Ask before edits",
) {
  await page.evaluate(() => document.fonts.ready);
  const branchName = page.getByTitle(name, { exact: true });
  const meta = page.locator("p").filter({ has: branchName });
  const folderName = meta.getByTitle(path, { exact: true });
  const mode = meta.getByText(permission, { exact: true });
  await expect(branchName).toHaveText(`Branch ${name}`);
  await expect(folderName).toHaveText(shortName);
  await expect(meta).not.toContainText(path);
  await expect(meta.locator("svg")).toBeVisible();
  for (const item of [branchName, folderName, mode]) {
    await expect(item).toBeVisible();
    await expect(item).toBeInViewport({ ratio: 1 });
  }
  for (const item of [meta, mode]) {
    expect(await item.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  const box = await meta.boundingBox();
  const lineHeight = await meta.evaluate((el) =>
    Number.parseFloat(getComputedStyle(el).lineHeight),
  );
  expect(box?.height).toBeCloseTo(lineHeight, 1);
  const dots = meta.getByText("·", { exact: true });
  await expect(dots).toHaveCount(2);
  expect(
    await dots.evaluateAll((elements) =>
      elements.every((dot) => {
        const previous = dot.previousElementSibling;
        if (!previous) return false;
        const before = previous.getBoundingClientRect();
        const separator = dot.getBoundingClientRect();
        return (
          before.width > 0 &&
          separator.left >= before.right &&
          separator.top === before.top
        );
      }),
    ),
  ).toBe(true);
  return { branchName, folderName };
}

async function expectEllipsis(item: Locator) {
  expect(
    await item.evaluate(
      (el) =>
        el.scrollWidth > el.clientWidth &&
        getComputedStyle(el).textOverflow === "ellipsis",
    ),
  ).toBe(true);
}

async function shot(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  const offline = page.getByText("Disconnected, reconnecting");
  expect(await offline.count()).toBe(0);
  const monitor = await page.evaluateHandle(() => {
    let disconnected = false;
    const observer = new MutationObserver(() => {
      if (document.body.innerText.includes("Disconnected, reconnecting"))
        disconnected = true;
    });
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      return disconnected;
    };
  });
  try {
    await expectShot(page, name + ".png");
  } finally {
    const disconnected = await monitor.evaluate((stop) => stop());
    await monitor.dispose();
    expect(disconnected, "Disconnected, reconnecting during screenshot").toBe(
      false,
    );
    expect(await offline.count()).toBe(0);
  }
}

for (const theme of ["light", "dark"] as const) {
  for (const width of [320, 390, 1440]) {
    test.describe(`chat worktree ${theme} ${width}`, () => {
      test.use({ colorScheme: theme, viewport: { width, height: 900 } });
      test.beforeEach(async ({ page }) => {
        await page.addInitScript(
          (value) => localStorage.setItem("dsp.theme", value),
          theme,
        );
      });
      const capture = (page: Page, name: string) =>
        shot(page, `chat-worktree-${name}-${theme}-${width}`);
      test("home", async ({ page }) => {
        await openChat(page, { home: true });
        await enableWorktree(page);
        await capture(page, "home");
      });
      if (width === 390 || width === 1440) {
        for (const state of [
          "scratch",
          "not-repository",
          "repository-off",
          "repository-on",
        ] as const) {
          test(`home note ${state}`, async ({ page }) => {
            await openHomeNote(page, state);
            await capture(page, `note-${state}`);
          });
          if (state === "scratch") continue;
          test(`folder menu ${state}`, async ({ page }) => {
            await openHomeNote(page, state);
            const offer = await openWorktreeMenu(page);
            if (state === "not-repository") {
              await expect(
                offer.getByText("Not a git repository"),
              ).toBeVisible();
              await expect(offer).toBeDisabled();
            } else {
              await expect(offer).toBeEnabled();
              await expect(offer).toBeChecked({
                checked: state === "repository-on",
              });
            }
            await capture(page, `menu-${state}`);
          });
        }
        test("missing worktree", async ({ page }) => {
          await openChat(page, { status: { state: "missing", changed: 0 } });
          const dialog = await openDelete(page, true);
          await expect(dialog.getByRole("radiogroup")).toHaveCount(0);
          await expect(dialog.getByRole("radio")).toHaveCount(0);
          await expect(dialog.getByRole("checkbox")).toHaveCount(0);
          const confirm = dialog.getByRole("button", { name: "Delete chat" });
          await expect(confirm).toBeEnabled();
          await capture(page, "delete-missing");
          const requests: string[] = [];
          await page.route(
            (url) => url.pathname === base,
            (route) => {
              const request = route.request();
              if (request.method() !== "DELETE") return route.fallback();
              requests.push(new URL(request.url()).search);
              return route.fulfill({ json: { worktree: "removed" } });
            },
          );
          await confirm.click();
          await expect(dialog).toHaveCount(0);
          expect(requests).toEqual(["?worktree=remove"]);
        });
      }
      test("header", async ({ page }) => {
        await openChat(page);
        await expectWorktreeHeader(page, branch, folder, "app");
        await capture(page, "header");
      });
      if (width !== 1440) {
        test("long branch and folder", async ({ page }) => {
          await openChat(page, { long: true });
          const { branchName } = await expectWorktreeHeader(
            page,
            longBranch,
            longFolder,
            "project-folder",
          );
          await expectEllipsis(branchName);
          await expect(
            page.getByRole("button", { name: "Chat actions" }),
          ).toBeInViewport({ ratio: 1 });
          await capture(page, "header-long-branch");
        });
        test("long folder keeps the skip permission label visible", async ({
          page,
        }) => {
          const path = folder + "/" + longFolderName;
          await openChat(page, {
            long: true,
            folder: path,
            permissionMode: "skip",
          });
          const { branchName, folderName } = await expectWorktreeHeader(
            page,
            longBranch,
            path,
            longFolderName,
            "Skip permission prompts",
          );
          await expectEllipsis(branchName);
          await expectEllipsis(folderName);
          await capture(page, "header-long-folder-skip");
        });
      }
      test("keep by default", async ({ page }) => {
        await openChat(page);
        const dialog = await openDelete(page);
        await expect(
          dialog.getByText("Worktree folder: " + folder),
        ).toBeVisible();
        await expect(
          dialog.getByRole("radio", { name: "Keep the worktree" }),
        ).toBeChecked();
        await expect(
          dialog.getByRole("radio", { name: "Remove the worktree" }),
        ).toBeEnabled();
        await expect(
          dialog.getByRole("button", { name: "Delete chat" }),
        ).toBeEnabled();
        await capture(page, "delete-keep");
      });
      if (width === 390 || width === 1440)
        test("clean removal warns about ignored items", async ({ page }) => {
          await openChat(page, { status: { ...clean, ignored: 2 } });
          const dialog = await openDelete(page);
          await dialog
            .getByRole("radio", { name: "Remove the worktree" })
            .click();
          await expect(
            dialog.getByText("2 items that git ignores are deleted too."),
          ).toBeVisible();
          await expect(dialog.getByRole("checkbox")).toHaveCount(0);
          await expect(
            dialog.getByRole("button", { name: "Delete chat" }),
          ).toBeEnabled();
          await capture(page, "delete-remove-ignored");
        });
      test("dirty removal needs consent", async ({ page }) => {
        await openChat(page, { status: dirty });
        const dialog = await openDelete(page);
        await clickControlRow(dialog, "Remove the worktree");
        await expect(
          dialog.getByText(
            "3 files have changes that are not committed. A remove deletes them. Files that git ignores go too.",
          ),
        ).toBeVisible();
        const checkbox = dialog.getByRole("checkbox", {
          name: "Delete the 3 changed files",
        });
        const confirm = dialog.getByRole("button", { name: "Delete chat" });
        await expect(checkbox).not.toBeChecked();
        await expect(confirm).toBeDisabled();
        await capture(page, "delete-remove-dirty");
        await clickControlRow(dialog, "Delete the 3 changed files");
        await expect(confirm).toBeEnabled();
        await clickControlRow(dialog, "Keep the worktree");
        await expect(checkbox).toHaveCount(0);
        await clickControlRow(dialog, "Remove the worktree");
        await expect(confirm).toBeDisabled();
      });
    });
  }
}

test("a folder change resets the option, even after a return", async ({
  page,
}) => {
  await openChat(page, { home: true });
  await enableWorktree(page);
  await pickFolder(page, other);
  await expect(
    page.getByText(
      "No worktree, no branch. This folder is not a git repository.",
    ),
  ).toBeVisible();
  await locationOf(page).click();
  await expect(
    page.getByRole("menuitemcheckbox", { name: /Not a git repository/ }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await pickFolder(page, repo);
  await locationOf(page).click();
  await expect(page.getByRole("menuitemcheckbox")).not.toBeChecked();
});

for (const status of [
  "loading",
  "error",
  { state: "unknown", changed: 0 },
] as const) {
  const state = typeof status === "string" ? status : status.state;
  test("delete status " + state, async ({ page }) => {
    await openChat(page, { status });
    const dialog = await openDelete(page);
    const reason =
      state === "loading"
        ? "Checking the worktree"
        : state === "error"
          ? "could not read"
          : "could not check";
    await expect(dialog.getByText(reason)).toBeVisible();
    await expect(
      dialog.getByRole("radio", { name: "Remove the worktree" }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("button", { name: "Delete chat" }),
    ).toBeEnabled();
  });
}

test("a missing worktree refusal clears the working line and keeps the draft", async ({
  page,
}) => {
  await openChat(page);
  const reason = "The worktree folder of this chat is gone. Start a new chat.";
  await page.route(
    (url) => url.pathname === base + "/input",
    (route) =>
      route.fulfill({
        status: 409,
        json: { error: "worktree-missing", reason, message: reason },
      }),
  );
  await composer(page).fill("Check again");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(reason)).toBeVisible();
  await expect(composer(page)).toHaveValue("Check again");
  await expect(page.getByRole("log").getByText("Working…")).toHaveCount(0);
});

test("a create keeps the choice through trust and shows a branch collision", async ({
  page,
}) => {
  await openChat(page, { home: true });
  await enableWorktree(page);
  const bodies: unknown[] = [];
  await page.route(
    (url) => url.pathname === "/api/chats",
    (route) => {
      const request = route.request();
      if (request.method() !== "POST") return route.fallback();
      bodies.push(request.postDataJSON());
      return route.fulfill({
        status: 409,
        json:
          bodies.length === 1
            ? { error: "folder-untrusted", folder: repo }
            : { error: "branch-exists" },
      });
    },
  );
  await composer(page).fill("Check this test");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await page.getByRole("button", { name: "Trust and start" }).click();
  await expect(
    page.getByText(
      "The branch already exists. Send again to use a new branch.",
    ),
  ).toBeVisible();
  await expect(composer(page)).toHaveValue("Check this test");
  expect(bodies).toMatchObject([
    { folder: repo, worktree: true },
    { folder: repo, worktree: true, trustFolder: true },
  ]);
});

for (const remove of [false, true]) {
  test(
    remove ? "discard requires a dirty confirmation" : "keep sends no discard",
    async ({ page }) => {
      await openChat(page, { status: dirty });
      const requests: string[] = [];
      await page.route(
        (url) => url.pathname === base,
        (route) => {
          const request = route.request();
          if (request.method() !== "DELETE") return route.fallback();
          requests.push(new URL(request.url()).search);
          return route.fulfill({
            json: { worktree: remove ? "removed" : "kept" },
          });
        },
      );
      const dialog = await openDelete(page);
      if (remove) {
        await dialog
          .getByRole("radio", { name: "Remove the worktree" })
          .click();
        await dialog
          .getByRole("checkbox", { name: "Delete the 3 changed files" })
          .click();
      }
      await dialog.getByRole("button", { name: "Delete chat" }).click();
      await expect(dialog).toHaveCount(0);
      expect(requests).toEqual([
        remove ? "?worktree=remove&discard=3" : "?worktree=keep",
      ]);
    },
  );
}
