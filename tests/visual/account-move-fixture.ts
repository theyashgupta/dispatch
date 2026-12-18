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
export const chatPath = `/api/chats/${chatId}`;
export const reviewPath = `/api/pr-reviews/${RUNNING.id}`;
export const longName =
  "engineering-platform-infrastructure-and-release-automation@example.com";

export function available(name = "Team") {
  return `Did not move to ${name}. The move needs your answer in the terminal. Still on Default.`;
}

interface Session {
  stream?: boolean;
  terminal?: boolean;
  outside?: boolean;
  question?: boolean;
  account?: string;
  phase?: "available" | "waiting" | "recovering";
  reason?: string;
  pinned?: boolean;
  queued?: boolean;
}
function snapshot({
  terminal,
  account = "a1",
  phase,
  reason,
  pinned,
  queued,
  stream,
  outside,
  question,
}: Session) {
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
    tmuxSession: stream && !terminal ? undefined : "demo",
    ttydPort: stream && !terminal ? undefined : 1234,
    sessionRuntime: stream ? "stream" : "tmux",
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
      : question
        ? { column: "needs_input", state: "needs_input" }
        : {
            column: outside ? "done" : "in_progress",
            state: queued ? "working" : "idle",
          }),
  };
  return {
    cards: [card],
    boardKey: "LOCAL",
    syncedAt: timestamp,
    pollIntervalMs: 60000,
    items: [],
    enabledSources: [],
    workspaceFolders: [],
    doneCounts: {
      total: outside ? 101 : 0,
      cleaned: 0,
      awaiting: outside ? 101 : 0,
    },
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
        const path = new URL(this.url).pathname;
        if (path === "/api/stream" || path.endsWith("/transcript/stream")) {
          window.addEventListener("fixture-frame", (event) => {
            if (this.readyState !== EventSource.CLOSED) {
              const { type, data, target } = (
                event as CustomEvent<{
                  type: string;
                  data: string;
                  target: string;
                }>
              ).detail;
              if (path === target)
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
  return body;
}

function frame(
  page: Page,
  type: "message" | "activity" | "delta",
  payload: unknown,
  target = "/api/stream",
) {
  return page.evaluate(
    (detail) => {
      window.dispatchEvent(new CustomEvent("fixture-frame", { detail }));
    },
    { type, target, data: JSON.stringify(payload) },
  );
}

export const followUp = "I updated the Fixes section.";
export function continueTranscript(page: Page, base: string) {
  return frame(
    page,
    "delta",
    {
      generation: "demo",
      rev: 3,
      events: [
        {
          id: "three",
          seq: 3,
          type: "assistant",
          text: followUp,
          at: timestamp,
        },
      ],
      format: { unknownCount: 0, versions: [], testedVersion: "" },
    },
    base + "/transcript/stream",
  );
}

export const promptText = "Which section needs changes?";
export const answerPath = "/stream/requests/hook%3Arelease";
export const reply = "I found two changes to add to the release notes.";
function conversation(
  base: string,
  terminal: boolean,
  running = false,
  question = false,
  team = false,
) {
  const model = team ? "opus" : "sonnet";
  return {
    [base + "/model"]: {
      model,
      effort: null,
      options: [
        { value: model, label: team ? "Opus" : "Sonnet", efforts: ["high"] },
      ],
      source: "settings",
      busy: false,
    },
    [base + "/stream"]: {
      alive: true,
      turn: running || question ? "running" : "idle",
      queued: 0,
      terminal,
      notice: null,
      unsent: null,
      requests: question
        ? [
            {
              id: "hook:release",
              kind: "question",
              toolName: "AskUserQuestion",
              summary: "Question",
              input: "",
              questions: [
                {
                  question: promptText,
                  header: "Section",
                  options: ["Features", "Fixes"],
                  multiSelect: false,
                },
              ],
              canAllowSession: false,
              toolUseId: "release",
              at: timestamp,
            },
          ]
        : [],
    },
    [base + "/transcript"]: {
      found: true,
      sessionId:
        base === chatPath
          ? chatId
          : base === reviewPath
            ? "review:" + RUNNING.id
            : "selected",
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
  let current = initial;
  let board = snapshot(initial);
  const visibleBoard = () =>
    initial.outside ? { ...board, cards: [] } : board;

  async function publish(next: Session) {
    current = {
      ...next,
      stream: initial.stream,
      terminal: initial.terminal,
      outside: initial.outside,
    };
    board = snapshot(current);
    await frame(page, "message", visibleBoard());
  }
  await page.route("**/sessions/selected/terminal/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<pre>Release notes checked. Two changes to add.</pre>",
    }),
  );
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/board") return route.fulfill({ json: visibleBoard() });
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
    if (
      current.question &&
      path === "/api/sessions/demo" + answerPath &&
      route.request().method() === "POST"
    ) {
      await publish({ account: "a2" });
      return route.fulfill({ json: { ok: true } });
    }
    const data: Record<string, unknown> = conversation(
      "/api/sessions/demo",
      !current.stream || current.terminal === true,
      current.queued,
      current.question,
    );
    if (path in data) return route.fulfill({ json: data[path] });
    return route.fallback();
  });
  await page.goto(cardUrl);
  if (initial.terminal)
    await page.getByRole("tab", { name: "Chat", exact: true }).click();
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
  state: {
    account: string;
    running?: boolean;
    question?: boolean;
    pending?: string;
  },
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

  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === base + "/account" && route.request().method() === "POST") {
      const target = (route.request().postDataJSON() as { accountId: string })
        .accountId;
      if (state.running || state.question) {
        state.pending = target;
        return route.fulfill({ status: 202, json: { outcome: "queued" } });
      }
      state.account = target;
      return route.fulfill({ json: { outcome: "moved" } });
    }
    if (
      state.question &&
      path === base + answerPath &&
      route.request().method() === "POST"
    ) {
      state.question = false;
      state.account = state.pending ?? state.account;
      delete state.pending;
      return route.fulfill({ json: { ok: true } });
    }
    const session = {
      ...(view === "chat"
        ? { ...chat, state: state.running ? "working" : "idle" }
        : RUNNING),
      pendingClaudeAccountId: state.pending,
      claudeAccountId: state.account,
    };
    if (path === base) return route.fulfill({ json: session });
    if (path === (view === "chat" ? "/api/chats" : "/api/pr-reviews"))
      return route.fulfill({ json: [session] });
    const data: Record<string, unknown> = conversation(
      base,
      false,
      state.running,
      state.question,
      state.account === "a2",
    );
    if ((view === "chat" || state.question !== undefined) && path in data)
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

/** A separate board tab keeps the card and its question mounted during a global switch. */
export async function openHeader(
  page: Page,
  scenario: "idle" | "question" | "mixed",
  onSwitch?: () => Promise<void>,
) {
  const body = await streams(page);
  const selected = { cardId: "demo", sessionId: "selected" };
  const mixed = scenario === "mixed";
  const legacy = { cardId: "legacy", sessionId: "old" };
  const sessions = [
    {
      ...selected,
      accountId: "a1",
      turn: scenario === "question" ? "busy" : "idle",
    },
    ...(mixed
      ? [
          {
            cardId: chatId,
            sessionId: "chat:" + chatId,
            accountId: "a1",
            turn: "idle",
          },
          {
            cardId: RUNNING.id,
            sessionId: "review:" + RUNNING.id,
            accountId: "a1",
            turn: "busy",
          },
          { cardId: "same", sessionId: "team", accountId: "a2", turn: "idle" },
        ]
      : []),
  ];
  const terminals = mixed
    ? [sessions[0], { ...legacy, accountId: "a1", turn: "idle" }].map(
        (entry) => ({
          ...entry,
          cardTitle: entry?.cardId,
          stale: false,
          pinned: false,
        }),
      )
    : [];
  await page.route("**/api/accounts", (route) =>
    route.fulfill({
      json: { ...body, sessions: terminals, switchable: sessions },
    }),
  );
  await page.route("**/api/accounts/active", async (route) => {
    expect(route.request().method()).toBe("PUT");
    expect(route.request().postDataJSON()).toEqual({
      id: "a2",
      applyToRunning: "all",
    });
    body.activeId = "a2";
    await onSwitch?.();
    return route.fulfill({
      json: {
        activeId: "a2",
        moved: mixed
          ? [selected, { cardId: chatId, sessionId: "chat:" + chatId }]
          : scenario === "idle"
            ? [selected]
            : [],
        queued: mixed
          ? [{ cardId: RUNNING.id, sessionId: "review:" + RUNNING.id }]
          : scenario === "question"
            ? [selected]
            : [],
        skipped: mixed ? [{ ...legacy, reason: "legacy" }] : [],
      },
    });
  });
  await page.goto(seeded + "/#/boards/LOCAL");
}
