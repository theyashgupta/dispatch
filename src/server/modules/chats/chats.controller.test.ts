import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { request, type Server } from "node:http";
import { chatCapRefusal } from "../../../shared/chats.js";
import type { Board, BoardKey, Card } from "../../../shared/types.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { fakeBoardRepository, fakeChatTable } =
  await import("../../test-support/fake-board-repository.js");
const { setBoardRepository } = await import("../../store/board-repository.js");
const { writeFakeClaudeStreamBin } =
  await import("../../test-support/fake-claude-stream.js");
const { CLAUDE_HOME_DIR, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
const stream = await import("../../services/orchestration/stream-session.js");
const { projectsDirOf } = await import("../providers/index.js");
const streamSvc = await import("./chat-stream.service.js");
const accounts =
  await import("../../services/orchestration/claude-accounts.js");
const { chatsRouter } = await import("./chats.controller.js");
const { httpErrorHandler } = await import("../../shared/http/index.js");

const table = fakeChatTable();
const cards = new Map<string, Card>();
const boards = new Map<string, Board>([
  ["LOCAL", { key: "LOCAL", archived: false } as Board],
  ["OLD", { key: "OLD", archived: true } as Board],
]);
const { store } = await import("../../store/board.store.js");
await store.load();
const messageQueue = () => store.messageQueue();
async function failedRow(id: string) {
  const row = () => messageQueue().records?.find(id);
  await waitFor(
    () => Promise.resolve(row()?.state === "failed"),
    5000,
    "failed first send",
  );
  return row();
}
setBoardRepository(
  fakeBoardRepository(
    Object.assign(table, {
      messageQueue,
      getCard: (cardId: string) => cards.get(cardId),
      getBoard: (key: string) => boards.get(key),
      createLocalCard: (
        boardKey: BoardKey,
        title: string,
        description: string,
      ) => {
        const card = {
          id: `local-${cards.size + 1}`,
          boardKey,
          title,
          description,
        } as Card;
        cards.set(card.id, card);
        return Promise.resolve(card);
      },
    }),
  ),
);
const claude = writeFakeClaudeStreamBin(env.binDir);
const scenarioFile = path.join(env.root, "scenario.json");
process.env.FAKE_CLAUDE_STREAM_SCENARIO = scenarioFile;
fs.writeFileSync(
  scenarioFile,
  JSON.stringify({
    turns: [
      [
        { type: "ask", tool: "Bash", input: { command: "ls" } },
        { type: "result", cost: 0.1 },
      ],
      [{ type: "wait" }],
      [{ type: "wait" }],
      [],
    ],
  }),
);
Object.assign(streamSvc.chatStreamTools, {
  resolveClaude: () => Promise.resolve(claude),
  resolveAccount: (id: string) => Promise.resolve({ id }),
  prepareAccountDir: () => Promise.resolve(),
  memoryCheck: () => Promise.resolve({ ok: true }),
});
setOrchestrationConfig({ linearApiKey: "", chatProcessCap: 1 });
const stopChats = await streamSvc.startChats();

const app = express();
app.use("/api", express.json({ limit: "20mb" }), chatsRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;

after(async () => {
  await Promise.all(
    [...table.rows.keys()].map((id) =>
      stream.stopStream(streamSvc.chatKey(id)),
    ),
  );
  stopChats();
  server.close();
  env.cleanup();
});

async function call(
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  route: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> | null }> {
  const res = await fetch(base + route, {
    method,
    headers: {
      "sec-fetch-site": "same-origin",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return {
    status: res.status,
    json: text === "" ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

function bare(
  route: string,
  site: string | undefined,
  body: unknown,
  method = "POST",
): Promise<Response> {
  return fetch(base + route, {
    method,
    headers: {
      "content-type": "application/json",
      ...(site === undefined ? {} : { "sec-fetch-site": site }),
    },
    body: JSON.stringify(body),
  });
}

function streamUntil(
  id: string,
  probe: (s: Record<string, unknown>) => boolean,
  label: string,
): Promise<void> {
  return waitFor(
    async () => probe((await call("GET", `/chats/${id}/stream`)).json ?? {}),
    5_000,
    label,
  );
}

let id = "";
const UNKNOWN = "00000000-0000-4000-8000-000000000000";
const FAKE_SID = "00000000-0000-4000-8000-000000000001";

test("GET /config/chats answers the defaults and PUT stores a value in range", async () => {
  const put = async (body: unknown) => {
    const res = await fetch(`${base}/config/chats`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: (await res.json()) as unknown };
  };
  setOrchestrationConfig({ linearApiKey: "" });
  assert.deepEqual(await call("GET", "/config/chats"), {
    status: 200,
    json: { idleStopMinutes: 10, processCap: 2 },
  });
  for (const body of [
    {},
    { idleStopMinutes: 0, processCap: 2 },
    { idleStopMinutes: 241, processCap: 2 },
    { idleStopMinutes: 10, processCap: 0 },
    { idleStopMinutes: 10, processCap: 7 },
    { idleStopMinutes: 1.5, processCap: 2 },
    { idleStopMinutes: "10", processCap: 2 },
    { idleStopMinutes: 10, processCap: 2, extra: 1 },
  ]) {
    assert.deepEqual(
      await put(body),
      { status: 400, json: { error: "invalid-chat-settings" } },
      JSON.stringify(body),
    );
  }
  assert.deepEqual(await put({ idleStopMinutes: 240, processCap: 1 }), {
    status: 200,
    json: { idleStopMinutes: 240, processCap: 1 },
  });
  assert.deepEqual((await call("GET", "/config/chats")).json, {
    idleStopMinutes: 240,
    processCap: 1,
  });
});

test("POST /chats refuses a bad body with the field code", async () => {
  assert.deepEqual(
    await call("POST", "/chats", { permissionMode: "yolo", text: "x" }),
    { status: 400, json: { error: "invalid-permission-mode" } },
  );
});

test("POST /chats with skip mode from a plain local process is refused and makes no chat", async () => {
  const before = (await (await fetch(`${base}/chats`)).json()) as unknown[];
  for (const site of [undefined, "same-site", "cross-site", "none"]) {
    const res = await bare("/chats", site, {
      permissionMode: "skip",
      text: "x",
    });
    assert.equal(res.status, 403, String(site));
    assert.deepEqual(await res.json(), { error: "answer-needs-user" });
  }
  const after = (await (await fetch(`${base}/chats`)).json()) as unknown[];
  assert.equal(after.length, before.length);
});

test("POST /chats with ask mode needs no sec-fetch-site", async () => {
  const res = await bare("/chats", undefined, {
    permissionMode: "ask",
    text: "",
  });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "invalid-text" });
});

test("POST /chats refuses an unknown card with unknown-card and makes no chat", async () => {
  const rows = table.rows.size;
  assert.deepEqual(
    await call("POST", "/chats", {
      permissionMode: "ask",
      text: "x",
      fromCardId: "local-404",
    }),
    { status: 400, json: { error: "unknown-card" } },
  );
  assert.equal(table.rows.size, rows);
});

test("POST /chats makes the chat and sends the first message", async () => {
  const res = await call("POST", "/chats", {
    permissionMode: "ask",
    text: "List the files",
  });
  assert.equal(res.status, 200);
  id = String(res.json?.id);
  assert.equal(res.json?.title, "List the files");
  assert.equal(res.json?.scratch, true);
  assert.equal("claudeSessionId" in (res.json ?? {}), false);
});

test("GET /chats lists the chat and GET /chats/:id answers it or a 404", async () => {
  const list = await call("GET", "/chats");
  assert.equal(list.status, 200);
  assert.deepEqual(
    (list.json as unknown as { id: string }[]).map((c) => c.id),
    [id],
  );
  assert.equal((await call("GET", `/chats/${id}`)).json?.permissionMode, "ask");
  assert.deepEqual(await call("GET", `/chats/${UNKNOWN}`), {
    status: 404,
    json: { error: "unknown-chat" },
  });
  assert.equal((await call("GET", "/chats/not-a-uuid")).status, 400);
});

test("GET /chats/:id/scratch answers the file count of the scratch folder or a 404", async () => {
  const folder = String((await call("GET", `/chats/${id}`)).json?.folder);
  fs.writeFileSync(path.join(folder, "notes.md"), "x");
  assert.deepEqual(await call("GET", `/chats/${id}/scratch`), {
    status: 200,
    json: { files: 1 },
  });
  assert.deepEqual(await call("GET", `/chats/${UNKNOWN}/scratch`), {
    status: 404,
    json: { error: "unknown-chat" },
  });
});

test("GET /stream shows the request and POST /stream/requests/:requestId answers it", async () => {
  let requestId = "";
  await streamUntil(
    id,
    (s) => {
      const [first] = (s.requests ?? []) as { id: string }[];
      requestId = first?.id ?? "";
      return requestId !== "";
    },
    "approval request",
  );
  assert.equal(
    (
      await bare(`/chats/${id}/stream/requests/${requestId}`, "cross-site", {
        choice: "allow_once",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await bare(`/chats/${id}/stream/requests/${requestId}`, undefined, {
        choice: "allow_once",
      })
    ).status,
    403,
  );
  const injected = await call(
    "POST",
    `/chats/${id}/stream/requests/${requestId}`,
    {
      choice: "allow_session",
      permissionMode: "skip",
    },
  );
  assert.equal(injected.status, 400);
  assert.equal((await call("GET", `/chats/${id}`)).json?.permissionMode, "ask");
  const busy = await call("PUT", `/chats/${id}/permission-mode`, {
    permissionMode: "auto",
  });
  assert.equal(busy.status, 409);
  assert.equal(
    busy.json?.reason,
    "Stop the current turn to change the permission mode.",
  );
  const still = await call("GET", `/chats/${id}/stream`);
  assert.deepEqual(
    ((still.json?.requests ?? []) as { id: string }[]).map((r) => r.id),
    [requestId],
  );
  assert.deepEqual(
    await call("POST", `/chats/${id}/stream/requests/${requestId}`, {
      choice: "allow_once",
    }),
    { status: 204, json: null },
  );
  assert.equal(
    (
      await call("POST", `/chats/${id}/stream/requests/${requestId}`, {
        choice: "allow_once",
      })
    ).status,
    404,
  );
  await streamUntil(id, (s) => s.alive === true && s.turn === "idle", "idle");
});

test("POST /input sends and POST /stream/interrupt stops the turn", async () => {
  assert.deepEqual(
    await call("POST", `/chats/${id}/input`, { text: "Go on" }),
    {
      status: 200,
      json: { result: "confirmed" },
    },
  );
  await streamUntil(id, (s) => s.turn === "running", "running");
  for (const site of [undefined, "cross-site"]) {
    const res = await bare(`/chats/${id}/stream/interrupt`, site, {});
    assert.equal(res.status, 403, String(site));
    assert.deepEqual(await res.json(), { error: "answer-needs-user" });
    const stream = await call("GET", `/chats/${id}/stream`);
    assert.equal(stream.json?.turn, "running");
  }
  assert.deepEqual(await call("POST", `/chats/${id}/stream/interrupt`), {
    status: 200,
    json: { stopped: true, restoreText: null },
  });
  await streamUntil(id, (s) => s.turn === "idle", "interrupted");
});

test("a send over the cap answers 409 with the cap sentence as message and reason", async () => {
  await call("POST", `/chats/${id}/input`, { text: "keep working" });
  await streamUntil(id, (s) => s.turn === "running", "running again");
  assert.deepEqual(
    await call("POST", "/chats", { permissionMode: "ask", text: "another" }),
    {
      status: 409,
      json: {
        error: "chat-cap-reached",
        reason: chatCapRefusal(1),
        message: chatCapRefusal(1),
      },
    },
  );
  await call("POST", `/chats/${id}/stream/interrupt`);
  await streamUntil(id, (s) => s.turn === "idle", "idle again");
});

test("GET and POST /model answer the model state and apply a choice", async () => {
  const state = await call("GET", `/chats/${id}/model`);
  assert.equal(state.status, 200);
  assert.ok(Array.isArray(state.json?.options));
  assert.deepEqual(
    await call("POST", `/chats/${id}/model`, { effort: "high" }),
    {
      status: 200,
      json: { result: "applied" },
    },
  );
  assert.equal(
    (await call("POST", `/chats/${id}/model`, { effort: "nope" })).status,
    400,
  );
});

test("POST /chats and POST /model refuse the same model value that is not offered", async () => {
  const rows = table.rows.size;
  assert.deepEqual(
    await call("POST", "/chats", {
      permissionMode: "ask",
      modelChoice: { model: "sonnet" },
      text: "x",
    }),
    { status: 400, json: { error: "invalid-model" } },
  );
  assert.equal(table.rows.size, rows);
  assert.deepEqual(
    await call("POST", `/chats/${id}/model`, { model: "sonnet" }),
    { status: 400, json: { error: "invalid-model" } },
  );
});

test("GET /transcript reads the conversation file of the chat and /transcript/stream opens an event stream", async () => {
  const chat = (await call("GET", `/chats/${id}`)).json ?? {};
  const dir = projectsDirOf(CLAUDE_HOME_DIR, String(chat.folder));
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(
    path.resolve(
      import.meta.dirname,
      "../../test-support/fixtures/transcripts/full-session.jsonl",
    ),
    path.join(dir, `${FAKE_SID}.jsonl`),
  );
  const page = await call("GET", `/chats/${id}/transcript`);
  assert.equal(page.status, 200);
  assert.equal(page.json?.found, true);
  assert.equal(page.json?.sessionId, FAKE_SID);
  assert.ok(((page.json?.events ?? []) as unknown[]).length > 0);
  const sse = await fetch(
    `${base}/chats/${id}/transcript/stream?generation=g1`,
  );
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get("content-type") ?? "", /text\/event-stream/);
  await sse.body?.cancel();
  assert.equal((await call("GET", `/chats/${UNKNOWN}/transcript`)).status, 404);
});

test("POST /chats keeps the chat when the launch fails with a plain error, with a failed row", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const saved = streamSvc.chatStreamTools.resolveAccount;
  streamSvc.chatStreamTools.resolveAccount = () =>
    Promise.reject(new Error("Claude account x is no longer registered"));
  try {
    const created = await call("POST", "/chats", {
      permissionMode: "ask",
      text: "x",
    });
    assert.equal(created.status, 200);
    const chat = created.json as { id: string };
    const row = await failedRow(chat.id);
    assert.equal(row?.reason, "launch-failed");
    assert.equal(row?.text, "x");
    const stream = await call("GET", `/chats/${chat.id}/stream`);
    assert.equal(stream.json?.unsent, null);
  } finally {
    streamSvc.chatStreamTools.resolveAccount = saved;
  }
});

test("a second send while Claude is missing answers the typed 409, not a 500", async (t) => {
  t.mock.method(console, "warn", () => undefined);
  const saved = streamSvc.chatStreamTools.resolveClaude;
  streamSvc.chatStreamTools.resolveClaude = () => Promise.resolve(null);
  try {
    const created = await call("POST", "/chats", {
      permissionMode: "ask",
      text: "x",
    });
    assert.equal(created.status, 200);
    assert.equal(
      (await failedRow(String(created.json?.id)))?.reason,
      "claude-missing",
    );
    const missing = "Claude Code is not installed or not on PATH";
    assert.deepEqual(
      await call("POST", `/chats/${String(created.json?.id)}/input`, {
        text: "again",
      }),
      {
        status: 409,
        json: { error: "claude-missing", reason: missing, message: missing },
      },
    );
  } finally {
    streamSvc.chatStreamTools.resolveClaude = saved;
  }
});

test("PATCH /chats/:id renames and pins a chat, and refuses a bad body or title with its code", async () => {
  const list = (await (await fetch(`${base}/chats`)).json()) as {
    id: string;
  }[];
  const target = list[0]?.id ?? "";
  assert.notEqual(target, "");
  const renamed = await call("PATCH", `/chats/${target}`, {
    title: "  Renamed  ",
    pinned: true,
  });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.json?.title, "Renamed");
  assert.equal(typeof renamed.json?.pinnedAt, "string");
  assert.equal(
    (await call("PATCH", `/chats/${target}`, {})).json?.error,
    "invalid-chat",
  );
  const empty = await call("PATCH", `/chats/${target}`, { title: " " });
  assert.equal(empty.status, 400);
  assert.equal(empty.json?.error, "invalid-title");
  assert.equal(
    (await call("PATCH", `/chats/${UNKNOWN}`, { pinned: true })).status,
    404,
  );
  assert.equal(
    (await call("PATCH", "/chats/not-a-uuid", { pinned: true })).json?.error,
    "unknown-chat",
  );
});

test("GET /chats/:id/ticket-draft answers the chat title and a description that ends with the folder, or a 404", async () => {
  const chat = (await call("GET", `/chats/${id}`)).json ?? {};
  const draft = await call("GET", `/chats/${id}/ticket-draft`);
  assert.equal(draft.status, 200);
  assert.equal(draft.json?.title, chat.title);
  assert.ok(
    String(draft.json?.description).endsWith(`Folder: ${String(chat.folder)}`),
  );
  assert.deepEqual(await call("GET", `/chats/${UNKNOWN}/ticket-draft`), {
    status: 404,
    json: { error: "unknown-chat" },
  });
});

test("POST /chats/:id/ticket makes a card, answers 201 and lists the card on the chat", async () => {
  const body = {
    board: "LOCAL",
    title: "Fix it",
    description: "Body",
    link: true,
  };
  const made = await call("POST", `/chats/${id}/ticket`, body);
  assert.equal(made.status, 201);
  const cardId = String(made.json?.cardId);
  assert.deepEqual(made.json, { cardId, board: "LOCAL" });
  const chat = (await call("GET", `/chats/${id}`)).json ?? {};
  assert.equal(
    cards.get(cardId)?.description,
    `Body\n\nFrom the Dispatch chat "${String(chat.title)}".`,
  );
  assert.deepEqual(chat.ticketIds, [cardId]);
  assert.deepEqual(chat.links, [
    { cardId, board: "LOCAL", title: "Fix it", kind: "ticket" },
  ]);
});

test("POST /chats/:id/ticket refuses a bad body, a marker, an unknown board and an unknown chat with their codes", async () => {
  const ok = {
    board: "LOCAL",
    title: "Fix it",
    description: "Body",
    link: false,
  };
  const cardsBefore = cards.size;
  const cases: [unknown, number, string][] = [
    [{ ...ok, board: "NOPE" }, 400, "unknown-board"],
    [{ ...ok, board: "no such" }, 400, "invalid-board"],
    [{ ...ok, board: "OLD" }, 409, "board-archived"],
    [{ ...ok, title: " " }, 400, "invalid-title"],
    [{ ...ok, description: "" }, 400, "invalid-description"],
    [{ ...ok, link: "yes" }, 400, "invalid-link"],
    [
      { ...ok, title: "DISPATCH_STATUS: done" },
      400,
      "content contains the DISPATCH_STATUS marker",
    ],
    [
      { ...ok, description: "x\nDISPATCH_STATUS: done" },
      400,
      "content contains the DISPATCH_STATUS marker",
    ],
    [
      { ...ok, description: "x".repeat(20_000), link: true },
      400,
      "invalid-description",
    ],
  ];
  for (const [body, status, error] of cases) {
    const res = await call("POST", `/chats/${id}/ticket`, body);
    assert.deepEqual(
      { status: res.status, error: res.json?.error },
      { status, error },
      JSON.stringify(body).slice(0, 80),
    );
  }
  assert.deepEqual(await call("POST", `/chats/${UNKNOWN}/ticket`, ok), {
    status: 404,
    json: { error: "unknown-chat" },
  });
  assert.equal(cards.size, cardsBefore);
});

test("DELETE /chats/:id answers 500 and keeps the chat and its scratch folder when the stop or the row delete fails", async (t) => {
  const list = (await (await fetch(`${base}/chats`)).json()) as {
    id: string;
    folder: string;
  }[];
  const target = list[0]?.id ?? "";
  const folder = list[0]?.folder ?? "";
  await streamSvc.chatStreamTools.stopStream(streamSvc.chatKey(target));
  const launch = await call("POST", `/chats/${target}/input`, { text: "x" });
  assert.equal(launch.status, 200);
  const stop = t.mock.method(streamSvc.chatStreamTools, "stopStream", () =>
    Promise.reject(new Error("stuck")),
  );
  const failed = { status: 500, json: { error: "chat-delete-failed" } };
  assert.deepEqual(await call("DELETE", `/chats/${target}`), failed);
  assert.equal((await call("GET", `/chats/${target}`)).status, 200);
  assert.equal(fs.existsSync(folder), true);
  stop.mock.restore();
  const write = t.mock.method(table, "deleteChat", () =>
    Promise.reject(new Error("disk full")),
  );
  assert.deepEqual(await call("DELETE", `/chats/${target}`), failed);
  assert.equal(table.rows.has(target), true);
  assert.equal(fs.existsSync(folder), true);
  write.mock.restore();
});

test("DELETE /chats/:id answers 204, then the chat is a 404 and out of the list", async () => {
  const list = (await (await fetch(`${base}/chats`)).json()) as {
    id: string;
  }[];
  const target = list[0]?.id ?? "";
  assert.deepEqual(await call("DELETE", `/chats/${target}`), {
    status: 204,
    json: null,
  });
  assert.equal((await call("GET", `/chats/${target}`)).status, 404);
  const after = (await (await fetch(`${base}/chats`)).json()) as {
    id: string;
  }[];
  assert.equal(
    after.some((c) => c.id === target),
    false,
  );
  assert.equal((await call("DELETE", `/chats/${target}`)).status, 404);
  assert.equal((await call("DELETE", `/chats/${UNKNOWN}`)).status, 404);
});

test("POST /chats/:id/account moves a chat, answers same on a repeat, and refuses a bad body, an unknown account or chat", async () => {
  const account = "a7777777-7777-4777-8777-777777777777";
  await accounts.upsertAccount({
    id: account,
    email: "route-person@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  fs.mkdirSync(accounts.accountDir(account), { recursive: true });
  const chat = "1b4e28ba-2fa1-4d2b-8f5c-00000000aaaa";
  await streamSvc.insertChat({
    id: chat,
    title: "t",
    folder: env.root,
    scratch: false,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: "2026-12-12T00:00:00.000Z",
    updatedAt: "2026-12-12T00:00:00.000Z",
    lastMessageAt: "2026-12-12T00:00:00.000Z",
  });
  const route = `/chats/${chat}/account`;
  assert.deepEqual(await call("POST", route, { accountId: account }), {
    status: 200,
    json: { outcome: "moved" },
  });
  assert.deepEqual(await call("POST", route, { accountId: account }), {
    status: 200,
    json: { outcome: "same" },
  });
  const detail = (await call("GET", `/chats/${chat}`)).json;
  assert.equal(detail?.claudeAccountId, account);
  assert.equal(detail?.accountPinned, true);
  assert.equal(JSON.stringify(detail).includes("route-person"), false);
  assert.deepEqual(await call("POST", route, { accountId: "../x" }), {
    status: 400,
    json: { error: "invalid-account" },
  });
  const unknown = await call("POST", route, { accountId: UNKNOWN });
  assert.equal(unknown.status, 409);
  assert.equal(unknown.json?.error, "account-unknown");
  assert.equal(
    (await call("POST", `/chats/${UNKNOWN}/account`, { accountId: account }))
      .status,
    404,
  );
});

test("GET /chats/:id/commands lists the commands of the chat or answers a 404", async () => {
  const reply = await call("GET", `/chats/${id}/commands`);
  assert.equal(reply.status, 200);
  const names =
    (reply.json?.commands as { name: string }[] | undefined)?.map(
      (c) => c.name,
    ) ?? [];
  assert.ok(names.includes("clear") && names.includes("usage"));
  assert.deepEqual(await call("GET", `/chats/${UNKNOWN}/commands`), {
    status: 404,
    json: { error: "unknown-chat" },
  });
});

test("chat detail keeps the stored conversation id private", async () => {
  const id = "11111111-1111-4111-8111-111111111112";
  const at = "2026-01-01T00:00:00Z";
  table.rows.set(id, {
    id,
    title: "example",
    folder: "/work/repo",
    scratch: false,
    state: "idle",
    permissionMode: "ask",
    cost: 0,
    turnLost: false,
    createdAt: at,
    updatedAt: at,
    lastMessageAt: at,
    claudeSessionId: "conv-1",
  });
  const list = await call("GET", "/chats");
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.json));
  assert.deepEqual(
    list.json.find((row: { id: string }) => row.id === id),
    {
      id,
      title: "example",
      folder: "/work/repo",
      scratch: false,
      state: "idle",
      lastMessageAt: at,
    },
  );
  assert.deepEqual(await call("GET", "/chats/" + id), {
    status: 200,
    json: {
      id,
      title: "example",
      folder: "/work/repo",
      scratch: false,
      state: "idle",
      permissionMode: "ask",
      cost: 0,
      turnLost: false,
      createdAt: at,
      updatedAt: at,
      lastMessageAt: at,
      links: [],
      claudeAccountId: "default",
      accountPinned: false,
    },
  });
});

test("only a user can choose wider permissions and every mode update needs a user", async () => {
  const path = `/chats/${UNKNOWN}/permission-mode`;
  const invalid = await bare("/chats", undefined, {
    permissionMode: "unknown",
    text: "hi",
  });
  assert.equal(invalid.status, 403);
  for (const permissionMode of ["ask", "auto", "acceptEdits", "skip"]) {
    if (permissionMode !== "ask") {
      const post = await bare("/chats", undefined, {
        text: "hi",
        permissionMode,
      });
      assert.equal(post.status, 403);
    }
    const put = await bare(path, "cross-site", { permissionMode }, "PUT");
    assert.equal(put.status, 403);
  }
  assert.equal(
    (await call("PUT", path, { permissionMode: "bad" })).status,
    400,
  );
  assert.equal(
    (await call("PUT", path, { permissionMode: "auto" })).status,
    404,
  );
});

test("only the permission route changes the mode returned on the next read", async () => {
  const route = `/chats/${UNKNOWN}`;
  const now = new Date().toISOString();
  await streamSvc.insertChat({
    id: UNKNOWN,
    title: "chat",
    folder: env.root,
    scratch: false,
    state: "idle",
    turnLost: false,
    cost: 0,
    permissionMode: "ask",
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  try {
    assert.equal(
      (await call("PATCH", route, { pinned: true, permissionMode: "skip" }))
        .status,
      400,
    );
    for (const permissionMode of ["auto", "acceptEdits", "skip", "ask"]) {
      const saved = await call("PUT", route + "/permission-mode", {
        permissionMode,
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.json?.permissionMode, permissionMode);
      assert.equal(
        (await call("GET", route)).json?.permissionMode,
        permissionMode,
      );
    }
  } finally {
    await streamSvc.removeChat(UNKNOWN);
  }
});

test("an agent cannot set permissions through a local request or queued input", async () => {
  const path = `/chats/${UNKNOWN}`;
  assert.equal(
    (
      await bare(
        path + "/permission-mode",
        undefined,
        { permissionMode: "skip" },
        "PUT",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await call("POST", path + "/input", {
        delivery: "queue",
        text: "next",
        permissionMode: "skip",
      })
    ).status,
    400,
  );
});

for (const [source, header, value] of [
  ["hook", "x-dispatch-token", "hook"],
  ["tool server", "authorization", "Bearer tool"],
]) {
  test(`a ${source} credential cannot authorize a permission choice`, async () => {
    for (const method of ["PUT", "POST"]) {
      const path =
        method === "PUT" ? `/chats/${UNKNOWN}/permission-mode` : "/chats";
      const response = await fetch(base + path, {
        method,
        headers: {
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
          [header]: value,
        },
        body: JSON.stringify({
          permissionMode: "skip",
          ...(method === "POST" && { text: "start" }),
        }),
      });
      assert.equal(response.status, 403);
    }
  });
}

async function supervisedChat(id: string) {
  const now = new Date().toISOString();
  await streamSvc.insertChat({
    id,
    title: "chat",
    folder: env.root,
    scratch: false,
    state: "idle",
    turnLost: false,
    cost: 0,
    permissionMode: "ask",
    createdAt: now,
    updatedAt: now,
    lastMessageAt: now,
  });
  return "/chats/" + id;
}

test("other chat routes cannot raise permissions", async () => {
  const id = "11111111-1111-4111-8111-111111111181";
  const route = await supervisedChat(id);
  try {
    for (const [method, url] of [
      ["POST", route + "/model"],
      ["POST", route + "/account"],
      ["POST", route + "/ticket"],
      ["POST", route + "/stream/interrupt"],
      ["PUT", "/config/chats"],
    ] as const) {
      const result = await call(method, url, { permissionMode: "skip" });
      assert.notEqual(result.status, 404, url);
      assert.equal(table.rows.get(id)?.permissionMode, "ask", url);
    }
  } finally {
    await streamSvc.removeChat(id);
  }
});

test("a WebSocket upgrade cannot set chat permissions", async () => {
  const id = "11111111-1111-4111-8111-111111111182";
  const route = await supervisedChat(id);
  try {
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        base + route + "/permission-mode?permissionMode=skip",
        {
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Version": "13",
            "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
            "Sec-Fetch-Site": "same-origin",
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode);
        },
      );
      req.on("upgrade", (_, socket) => {
        socket.end();
        resolve(101);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(status, 404);
    assert.equal(table.rows.get(id)?.permissionMode, "ask");
  } finally {
    await streamSvc.removeChat(id);
  }
});
