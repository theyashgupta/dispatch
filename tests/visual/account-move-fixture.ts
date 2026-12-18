import { expect, type Page } from "@playwright/test";
import { accountsBody } from "./accounts-fixture.js";
import {
  at,
  DETAIL_URL,
  holdOpen,
  ITEMS,
  now,
  RUNNING,
  seeded,
  stubPullRequests,
} from "./pull-requests-fixture.js";

const timestamp = at(0);
const cardUrl = seeded + "/?card=demo#/boards/LOCAL";
const chatId = "33333333-3333-4333-8333-333333333333";
const chatPath = `/api/chats/${chatId}`;
const reviewPath = `/api/pr-reviews/${RUNNING.id}`;
export const longName =
  "engineering-platform-infrastructure-and-release-automation@example.com";

export function available(name = "Team") {
  return `Did not move to ${name}. The move needs your answer in the terminal. Still on Default.`;
}

interface Session {
  account?: string;
  phase?: "available" | "waiting" | "recovering";
  reason?: string;
  pinned?: boolean;
  queued?: boolean;
}
function snapshot({ account = "a1", phase, reason, pinned, queued }: Session) {
  const session = {
    claudeAccountId: account,
    terminalMove: phase ? { accountId: "a2", phase } : undefined,
    accountPinned: pinned,
    pendingClaudeAccountId: queued ? "a2" : undefined,
  };
  const card = {
    id: "demo",
    boardKey: "LOCAL",
    issueId: "demo",
    identifier: "LOCAL-42",
    source: "local",
    title: "Check the release notes",
    description: "Review the changes before release.",
    priority: 0,
    updatedAt: timestamp,
    activeSessionId: "selected",
    tmuxSession: "demo",
    ttydPort: 1234,
    sessionRuntime: "tmux",
    sessionSummaries: [
      {
        id: "selected",
        ordinal: 1,
        active: true,
        lost: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        ...session,
      },
    ],
    sessionCount: 1,
    ...session,
    ...(reason
      ? {
          column: "needs_input",
          state: "needs_input",
          stateReason: "resume_failed",
          statusReason: "resume: " + reason,
        }
      : { column: "in_progress", state: queued ? "working" : "idle" }),
  };
  return {
    cards: [card],
    boardKey: "LOCAL",
    syncedAt: timestamp,
    pollIntervalMs: 60000,
    items: [],
    enabledSources: [],
    workspaceFolders: [],
    doneCounts: { total: 0, cleaned: 0, awaiting: 0 },
  };
}

/** Keep the real EventSource listeners so frames pass through the application's cache updates. */
async function streams(page: Page, team = "Team") {
  await page.addInitScript(() => {
    localStorage.setItem("dsp.panel.width", "360");
    localStorage.setItem("dsp.sound", "off");
    window.EventSource = class extends EventSource {
      constructor(url: string | URL, options?: EventSourceInit) {
        super(url, options);
        if (new URL(this.url).pathname === "/api/stream") {
          window.addEventListener("fixture-frame", (event) => {
            if (this.readyState !== EventSource.CLOSED) {
              const { type, data } = (
                event as CustomEvent<{ type: string; data: string }>
              ).detail;
              this.dispatchEvent(new MessageEvent(type, { data }));
            }
          });
        }
      }
    };
  });
  const body = accountsBody(now);
  body.accounts.forEach((account, index) => {
    account.displayName = ["Default", team, "Studio"][index];
    account.state = "available";
    account.limitedUntil = null;
    account.usage = { status: "unavailable", windows: [], fetchedAt: null };
  });
  await page.route("**/api/**", (route) =>
    route.request().method() === "GET" ? route.fallback() : route.abort(),
  );
  await page.route(
    (url) =>
      url.pathname === "/api/stream" ||
      url.pathname.endsWith("/transcript/stream"),
    holdOpen,
  );
  await page.route("**/api/accounts", (route) => route.fulfill({ json: body }));
}

function frame(page: Page, type: "message" | "activity", payload: unknown) {
  return page.evaluate(
    (detail) => {
      window.dispatchEvent(new CustomEvent("fixture-frame", { detail }));
    },
    { type, data: JSON.stringify(payload) },
  );
}

const reply = "I found two changes to add to the release notes.";
function conversation(base: string, terminal: boolean) {
  return {
    [base + "/model"]: {
      model: null,
      effort: null,
      options: [],
      source: "settings",
      busy: false,
    },
    [base + "/stream"]: {
      alive: true,
      turn: "idle",
      queued: 0,
      terminal,
      notice: null,
      unsent: null,
      requests: [],
    },
    [base + "/transcript"]: {
      found: true,
      sessionId: terminal ? "selected" : chatId,
      generation: "demo",
      rev: 2,
      events: [
        {
          id: "one",
          seq: 1,
          type: "user",
          text: "Check the release notes for missing changes.",
          at: timestamp,
        },
        { id: "two", seq: 2, type: "assistant", text: reply, at: timestamp },
      ],
      hasOlder: false,
      format: { unknownCount: 0, versions: [], testedVersion: "" },
    },
  };
}

export async function openCard(page: Page, initial: Session, team = "Team") {
  await streams(page, team);
  let board = snapshot(initial);
  const data: Record<string, unknown> = conversation(
    "/api/sessions/demo",
    true,
  );
  async function publish(next: Session) {
    board = snapshot(next);
    await frame(page, "message", board);
  }
  await page.route("**/sessions/selected/terminal/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<pre>Release notes checked. Two changes to add.</pre>",
    }),
  );
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/board") return route.fulfill({ json: board });
    if (path === "/api/cards/demo")
      return route.fulfill({ json: { card: board.cards[0], members: [] } });
    if (
      path === "/api/cards/demo/session/account" &&
      route.request().method() === "POST"
    ) {
      const body = route.request().postDataJSON() as {
        accountId: string;
        inTerminal?: boolean;
      };
      if (body.inTerminal)
        return route.fulfill({ status: 202, json: { outcome: "waiting" } });
      await publish({ account: body.accountId, pinned: true });
      return route.fulfill({ json: { outcome: "moved" } });
    }
    if (path in data) return route.fulfill({ json: data[path] });
    return route.fallback();
  });
  await page.goto(cardUrl);
  await expect(page.getByText(reply, { exact: true })).toBeVisible();
  await expect(
    page.locator("div.z-9999, div[aria-hidden=true][class*='splash-']"),
  ).toHaveCount(0);
  return publish;
}

/** Opening a card removes its query parameter, so reloading would show only the board. */
export async function reopen(page: Page, view: "chat" | "review" | "card") {
  if (view === "card") await page.goto(cardUrl);
  else await page.reload();
}

export const picker = (page: Page, name: string) =>
  page
    .getByRole("button", { name: "Account: " + name, exact: true })
    .filter({ visible: true });

export async function openConversation(
  page: Page,
  view: "chat" | "review" | "card",
  state: { account: string },
) {
  if (view === "card") {
    const publish = await openCard(page, { account: state.account });
    return () => publish({ account: state.account });
  }
  if (view === "review") await stubPullRequests(page, RUNNING, ITEMS);
  await streams(page);
  const base = view === "chat" ? chatPath : reviewPath;
  const chat = {
    id: chatId,
    title: "Check the release notes",
    folder: "/Users/visual/code/app",
    scratch: false,
    state: "idle",
    lastMessageAt: timestamp,
    permissionMode: "ask",
    turnLost: false,
    cost: 0.42,
    createdAt: timestamp,
    updatedAt: timestamp,
    links: [],
  };
  const data: Record<string, unknown> = conversation(chatPath, false);
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === base + "/account" && route.request().method() === "POST") {
      state.account = (
        route.request().postDataJSON() as { accountId: string }
      ).accountId;
      return route.fulfill({ json: { outcome: "moved" } });
    }
    const session = {
      ...(view === "chat" ? chat : RUNNING),
      claudeAccountId: state.account,
    };
    if (path === base) return route.fulfill({ json: session });
    if (path === (view === "chat" ? "/api/chats" : "/api/pr-reviews"))
      return route.fulfill({ json: [session] });
    if (view === "chat" && path in data)
      return route.fulfill({ json: data[path] });
    return route.fallback();
  });
  await page.goto(view === "chat" ? seeded + "/#/chat/" + chatId : DETAIL_URL);
  await showComposer(page, view);
  return async () => {
    const read = page.waitForResponse(
      (response) => new URL(response.url()).pathname === base,
    );
    await frame(page, "activity", {
      id: 11,
      at: timestamp,
      type: "account_moved",
      cardId: null,
      boardKey: "LOCAL",
    });
    await read;
  };
}

export async function showComposer(
  page: Page,
  view: "chat" | "review" | "card",
) {
  if (view === "review") {
    const toggle = page
      .getByRole("button", { name: /^Chat, / })
      .filter({ visible: true });
    if ((await toggle.getAttribute("aria-expanded")) !== "true")
      await toggle.click();
  }
  await expect(picker(page, "Default")).toBeVisible();
}
