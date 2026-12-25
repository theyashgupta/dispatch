import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { ChatDetail, ChatSummary } from "../../../../shared/chats.js";
import type { SupervisorState } from "../../../../shared/types.js";
import {
  createChat,
  deleteChat,
  getChat,
  getChatScratch,
  moveChatAccount,
  updateChat,
} from "./chats-api.js";
import {
  CHATS_POLL_MS,
  chatRecoveryMutationOptions,
  providerModelsQueryOptions,
  chatQueryOptions,
  chatScratchQueryOptions,
  chatRepositoryQueryOptions,
  chatWorktreeQueryOptions,
  fromCardQueryOptions,
  chatsKeys,
  createChatMutationOptions,
  deleteChatMutationOptions,
  moveChatAccountMutationOptions,
  updateChatMutationOptions,
} from "./chats-queries.js";

const realFetch = globalThis.fetch;
const calls: { url: string; init?: RequestInit }[] = [];

function reply(status: number, body: unknown): void {
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url:
        typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
      init,
    });
    return Promise.resolve(
      new Response(status === 204 ? null : JSON.stringify(body), { status }),
    );
  };
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

function summary(state: SupervisorState): ChatSummary {
  return {
    id: "c1",
    title: "Plan",
    folder: "/data/chats/c1",
    scratch: true,
    state,
    lastMessageAt: "2026-01-01T00:00:00Z",
  };
}

const DETAIL: ChatDetail = {
  ...summary("working"),
  permissionMode: "ask",
  turnLost: false,
  cost: 0,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
  links: [],
};

type Interval = (query: { state: { data: unknown } }) => number | false;

function intervalOf(options: { refetchInterval?: unknown }): Interval {
  return options.refetchInterval as Interval;
}

test("chatsKeys keep the list and each chat under the chats root", () => {
  assert.deepEqual(chatsKeys.list, ["chats", "list"]);
  assert.deepEqual(chatsKeys.detail("c1"), ["chats", "detail", "c1"]);
});

test("updateChat patches the chat and returns a refusal as data", async () => {
  reply(200, DETAIL);
  assert.deepEqual(await updateChat("a b", { title: "New" }), {
    ok: true,
    chat: DETAIL,
  });
  assert.equal(calls[0]?.url, "/api/chats/a%20b");
  assert.equal(calls[0]?.init?.method, "PATCH");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ title: "New" }));
  reply(400, { error: "invalid-title", reason: "Too long" });
  assert.deepEqual(await updateChat("c1", { title: "x" }), {
    ok: false,
    status: 400,
    error: "invalid-title",
    reason: "Too long",
  });
});

test("deleteChat sends DELETE, counts a 404 as done, and returns another failure as data", async () => {
  reply(204, null);
  assert.deepEqual(await deleteChat("c1"), { ok: true });
  assert.equal(calls[0]?.init?.method, "DELETE");
  reply(404, { error: "unknown-chat" });
  assert.deepEqual(await deleteChat("c1"), { ok: true });
  reply(500, { error: "boom" });
  assert.equal((await deleteChat("c1")).ok, false);
});

test("an accepted change goes into the detail cache and the list reads again; a refusal writes nothing", async () => {
  const client = new QueryClient();
  client.setQueryData(chatsKeys.list, [summary("idle")]);
  const options = updateChatMutationOptions(client);
  await options.onSuccess({ ok: false, status: 400, error: "x", reason: null });
  assert.equal(client.getQueryData(chatsKeys.detail("c1")), undefined);
  await options.onSuccess({ ok: true, chat: { ...DETAIL, title: "New" } });
  assert.equal(
    client.getQueryData<ChatDetail>(chatsKeys.detail("c1"))?.title,
    "New",
  );
  assert.equal(client.getQueryState(chatsKeys.list)?.isInvalidated, true);
});

test("a deleted chat leaves the list cache and the detail cache at once", async () => {
  const client = new QueryClient();
  client.setQueryData(chatsKeys.list, [
    summary("idle"),
    { ...summary("idle"), id: "c2" },
  ]);
  client.setQueryData(chatsKeys.detail("c1"), DETAIL);
  await deleteChatMutationOptions(client).onSuccess({ ok: true }, "c1");
  assert.deepEqual(
    client.getQueryData<ChatSummary[]>(chatsKeys.list)?.map((c) => c.id),
    ["c2"],
  );
  assert.equal(client.getQueryData(chatsKeys.detail("c1")), undefined);
});

test("a deleted chat leaves the page before its detail cache goes, and a refused delete does not leave", async () => {
  const client = new QueryClient();
  client.setQueryData(chatsKeys.detail("c1"), DETAIL);
  const seen: unknown[] = [];
  const options = deleteChatMutationOptions(client, async (id) => {
    await Promise.resolve();
    seen.push(id, client.getQueryData(chatsKeys.detail(id)));
  });
  await options.onSuccess(
    { ok: false, status: 500, error: "chat-delete-failed", reason: null },
    "c1",
  );
  assert.deepEqual(seen, []);
  await options.onSuccess({ ok: true }, "c1");
  assert.deepEqual(seen, ["c1", DETAIL]);
  assert.equal(client.getQueryData(chatsKeys.detail("c1")), undefined);
});

test("a deleted chat leaves the caches also when leaving the page fails", async () => {
  const client = new QueryClient();
  client.setQueryData(chatsKeys.list, [
    summary("idle"),
    { ...summary("idle"), id: "c2" },
  ]);
  client.setQueryData(chatsKeys.detail("c1"), DETAIL);
  const options = deleteChatMutationOptions(client, () =>
    Promise.reject(new Error("navigation failed")),
  );
  await assert.rejects(
    options.onSuccess({ ok: true }, "c1"),
    /navigation failed/,
  );
  assert.deepEqual(
    client.getQueryData<ChatSummary[]>(chatsKeys.list)?.map((c) => c.id),
    ["c2"],
  );
  assert.equal(client.getQueryData(chatsKeys.detail("c1")), undefined);
});

test("one chat polls while it works and stops when it is idle", () => {
  const interval = intervalOf(chatQueryOptions("c1"));
  assert.equal(interval({ state: { data: DETAIL } }), CHATS_POLL_MS);
  assert.equal(
    interval({ state: { data: { ...DETAIL, state: "idle" } } }),
    false,
  );
});

test("an idle chat with a queued account change polls until the change ran", () => {
  const interval = intervalOf(chatQueryOptions("c1"));
  const idle = { ...DETAIL, state: "idle" };
  assert.equal(
    interval({ state: { data: { ...idle, pendingClaudeAccountId: "b" } } }),
    CHATS_POLL_MS,
  );
});

test("getChat reads under /api/chats and throws on a failure", async () => {
  reply(200, DETAIL);
  assert.equal((await getChat("a b")).id, "c1");
  assert.equal(calls[0]?.url, "/api/chats/a%20b");
  reply(404, { error: "not-found" });
  await assert.rejects(getChat("gone"));
});

test("the card of a new chat reads only for a card id, and an unknown card reads as null", async () => {
  assert.equal(fromCardQueryOptions(null).enabled, false);
  const options = fromCardQueryOptions("c 1");
  assert.deepEqual(options.queryKey, ["chats", "from-card", "c 1"]);
  assert.equal(options.retry, false);
  reply(400, { error: "unknown-card" });
  assert.equal(await new QueryClient().fetchQuery(options), null);
  assert.equal(calls[0]?.url, "/api/cards/c%201");
});

test("the scratch count reads only for an open dialog, never from an old cache, and throws on a failure", async () => {
  assert.equal(chatScratchQueryOptions(null).enabled, false);
  const options = chatScratchQueryOptions("a b");
  assert.deepEqual(options.queryKey, ["chats", "scratch", "a b"]);
  assert.equal(options.enabled, true);
  assert.equal(options.staleTime, 0);
  assert.equal(options.gcTime, 0);
  reply(200, { files: 4 });
  assert.deepEqual(await new QueryClient().fetchQuery(options), { files: 4 });
  assert.equal(calls[0]?.url, "/api/chats/a%20b/scratch");
  assert.equal(calls[0]?.init?.method, undefined);
  reply(200, { files: null });
  assert.deepEqual(await getChatScratch("c1"), { files: null });
  reply(404, { error: "unknown-chat" });
  await assert.rejects(getChatScratch("gone"));
});

test("createChat posts the request and returns the chat", async () => {
  reply(200, DETAIL);
  const result = await createChat({ text: "hi", permissionMode: "ask" });
  assert.deepEqual(result, { ok: true, chat: DETAIL });
  assert.equal(calls[0]?.url, "/api/chats");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(
    calls[0]?.init?.body,
    JSON.stringify({ text: "hi", permissionMode: "ask" }),
  );
});

test("createChat preserves the branch and plain conflict message", async () => {
  const branch = "chat/ab12cd34";
  const message =
    "The branch chat/ab12cd34 already exists. Send again to use a new branch.";
  reply(409, { error: "branch-exists", branch, message });
  assert.deepEqual(
    await createChat({
      text: "hi",
      permissionMode: "ask",
      worktree: true,
      folder: "/w/app",
    }),
    {
      ok: false,
      status: 409,
      error: "branch-exists",
      reason: null,
      branch,
      message,
    },
  );
});

test("createChat returns a refusal as data with its message and reason", async () => {
  reply(409, { error: "chat-cap", message: "2 chats are working." });
  assert.deepEqual(await createChat({ text: "hi", permissionMode: "ask" }), {
    ok: false,
    status: 409,
    error: "chat-cap",
    reason: null,
    message: "2 chats are working.",
  });
  reply(409, { error: "memory-pressure", reason: "low memory" });
  assert.deepEqual(await createChat({ text: "hi", permissionMode: "ask" }), {
    ok: false,
    status: 409,
    error: "memory-pressure",
    reason: "low memory",
  });
  reply(409, { error: "folder-untrusted", reason: "r", folder: "/w/app" });
  assert.deepEqual(await createChat({ text: "hi", permissionMode: "ask" }), {
    ok: false,
    status: 409,
    error: "folder-untrusted",
    reason: "r",
    folder: "/w/app",
  });
});

test("createChat returns status 0 when the request never gets an answer", async () => {
  globalThis.fetch = () => Promise.reject(new TypeError("network down"));
  assert.deepEqual(await createChat({ text: "hi", permissionMode: "ask" }), {
    ok: false,
    status: 0,
    error: null,
    reason: null,
  });
});

test("an accepted chat goes into the detail cache and the list reads again", async () => {
  const client = new QueryClient();
  client.setQueryData(chatsKeys.list, []);
  const options = createChatMutationOptions(client);
  await options.onSuccess(
    { ok: true, chat: DETAIL },
    { text: "Fix it", permissionMode: "ask" },
  );
  assert.deepEqual(client.getQueryData(chatsKeys.detail("c1")), DETAIL);
  assert.deepEqual(client.getQueryData(chatsKeys.firstSend("c1")), {
    text: "Fix it",
    attachments: [],
    previews: {},
  });
  assert.equal(client.getQueryState(chatsKeys.list)?.isInvalidated, true);
});

test("a created chat keeps its first message until the queue loads", async () => {
  const client = new QueryClient();
  const options = createChatMutationOptions(client);
  const chat = DETAIL;
  await options.onSuccess(
    { ok: true, chat },
    { text: "Fix it", permissionMode: "ask" },
  );
  assert.deepEqual(client.getQueryData(chatsKeys.detail("c1")), chat);
  assert.deepEqual(client.getQueryData(chatsKeys.firstSend("c1")), {
    text: "Fix it",
    attachments: [],
    previews: {},
  });
});

test("a refused chat writes nothing to the cache", async () => {
  const client = new QueryClient();
  const options = createChatMutationOptions(client);
  await options.onSuccess(
    {
      ok: false,
      status: 409,
      error: "chat-cap",
      reason: null,
    },
    { text: "Fix it", permissionMode: "ask" },
  );
  assert.equal(client.getQueryData(chatsKeys.detail("c1")), undefined);
  assert.equal(client.getQueryData(chatsKeys.firstSend("c1")), undefined);
});

test("moveChatAccount posts the account and answers the outcome, the server sentence of a refusal, or unconfirmed", async () => {
  reply(202, { outcome: "queued" });
  assert.deepEqual(await moveChatAccount("c 1", "a1"), {
    ok: true,
    outcome: "queued",
  });
  assert.equal(calls[0]?.url, "/api/chats/c%201/account");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ accountId: "a1" }));
  reply(409, {
    error: "account-signed-out",
    message:
      "Team is signed out. Sign in again in Settings, Accounts, or pick another account.",
  });
  assert.deepEqual(await moveChatAccount("c1", "a2"), {
    ok: false,
    error: "account-signed-out",
    message:
      "Team is signed out. Sign in again in Settings, Accounts, or pick another account.",
  });
  reply(200, { outcome: "teleported" });
  assert.deepEqual(await moveChatAccount("c1", "a2"), {
    ok: false,
    error: "unconfirmed",
    message: "Couldn't move the chat.",
  });
});

test("a chat account move reads the chat and its model again when it settles", async () => {
  const client = new QueryClient();
  const seen: unknown[] = [];
  client.invalidateQueries = (filters) => {
    seen.push(filters?.queryKey);
    return Promise.resolve();
  };
  await moveChatAccountMutationOptions(client).onSettled(null, null, {
    id: "c1",
    accountId: "a1",
  });
  assert.deepEqual(seen, [
    chatsKeys.detail("c1"),
    ["chat-session", "c1", "model"],
  ]);
});

test("repository and status checks use separate keys, encode inputs and skip absent targets", async () => {
  assert.equal(chatRepositoryQueryOptions(null).enabled, false);
  assert.equal(chatWorktreeQueryOptions(null).enabled, false);
  const client = new QueryClient();
  reply(200, { repository: true, base: "main" });
  assert.deepEqual(
    await client.fetchQuery(chatRepositoryQueryOptions("/a b#")),
    { repository: true, base: "main" },
  );
  assert.equal(calls[0]?.url, "/api/chats/repository?folder=%2Fa%20b%23");
  reply(200, { state: "dirty", changed: 2 });
  assert.deepEqual(await client.fetchQuery(chatWorktreeQueryOptions("a/b")), {
    state: "dirty",
    changed: 2,
  });
  assert.equal(calls[1]?.url, "/api/chats/a%2Fb/worktree");
  client.clear();
});

test("worktree deletion sends discard only on remove and keeps refusals as data", async () => {
  const client = new QueryClient();
  const options = deleteChatMutationOptions(client);
  client.setQueryData(chatsKeys.list, [DETAIL]);
  const input = { id: "c1", worktree: "remove" as const };
  reply(409, { error: "worktree-dirty", changed: 2 });
  const refusal = await options.mutationFn(input);
  assert.deepEqual(refusal, {
    ok: false,
    status: 409,
    error: "worktree-dirty",
    reason: null,
    changed: 2,
  });
  await options.onSuccess(refusal, input);
  assert.deepEqual(client.getQueryData(chatsKeys.list), [DETAIL]);
  assert.equal(calls[0]?.url, "/api/chats/c1?worktree=remove");
  reply(409, { error: "worktree-unknown" });
  assert.equal((await options.mutationFn({ ...input, discard: 2 })).ok, false);
  assert.equal(calls[1]?.url, "/api/chats/c1?worktree=remove&discard=2");
  reply(200, { worktree: "kept" });
  const kept = await options.mutationFn({
    ...input,
    worktree: "keep",
    discard: 2,
  });
  assert.equal(calls[2]?.url, "/api/chats/c1?worktree=keep");
  assert.deepEqual(kept, { ok: true, worktree: "kept" });
  await options.onSuccess(kept, input);
  assert.deepEqual(client.getQueryData(chatsKeys.list), []);
  client.clear();
});

test("a missing worktree always sends the prune request", async () => {
  const { worktreeDeleteState } = await import("../domain/chat-worktree.js");
  for (const choice of ["keep", "remove"] as const) {
    const { request } = worktreeDeleteState(
      { state: "missing", changed: 0 },
      choice,
      null,
    );
    reply(200, { worktree: "removed" });
    await deleteChat({ id: "a/b", ...request });
    assert.equal(calls.at(-1)?.url, "/api/chats/a%2Fb?worktree=remove");
  }
});

test("first send keeps a separate in-memory image preview until the queue loads", async () => {
  const client = new QueryClient();
  await createChatMutationOptions(client).onSuccess(
    { ok: true, chat: DETAIL },
    {
      text: "",
      permissionMode: "ask",
      attachments: [{ name: "one.gif", data: "R0lGODlh" }],
    },
  );
  assert.deepEqual(client.getQueryData(chatsKeys.firstSend("c1")), {
    text: "",
    previews: { "pending-0": "data:image/gif;base64,R0lGODlh" },
    attachments: [
      {
        name: "one.gif",
        id: "pending-0",
        kind: "image",
        mime: "image/gif",
        size: 6,
      },
    ],
  });
  client.clear();
});

test("a file-only Codex first send keeps chip metadata without an image preview", async () => {
  const client = new QueryClient();
  await createChatMutationOptions(client).onSuccess(
    { ok: true, chat: { ...DETAIL, provider: "codex" } },
    {
      provider: "codex",
      text: "",
      permissionMode: "ask",
      attachments: [{ name: "note.txt", data: "SGk=" }],
    },
  );
  assert.deepEqual(client.getQueryData(chatsKeys.firstSend("c1")), {
    text: "",
    previews: {},
    attachments: [
      {
        id: "pending-0",
        name: "note.txt",
        kind: "text",
        mime: "text/plain",
        size: 2,
      },
    ],
  });
  client.clear();
});

test("the provider catalog uses one GET and does not poll or retry", async () => {
  const options = providerModelsQueryOptions(false);
  assert.equal(options.enabled, false);
  assert.equal(options.refetchInterval, false);
  assert.equal(options.retry, false);
  const client = new QueryClient();
  reply(200, []);
  assert.deepEqual(await client.fetchQuery(options), []);
  assert.deepEqual(
    calls.map((c) => c.url),
    ["/api/providers/models"],
  );
  reply(500, {});
  await assert.rejects(client.fetchQuery(options));
  assert.equal(calls.length, 2);
  client.clear();
});

test("limited chat polls for a server continuation and refreshes both views after a change", async () => {
  assert.equal(
    intervalOf(chatQueryOptions("c1"))({
      state: { data: { ...DETAIL, state: "usage_limit_wait" } },
    }),
    CHATS_POLL_MS,
  );
  const client = new QueryClient();
  client.setQueryData(chatsKeys.detail("c1"), DETAIL);
  client.setQueryData(chatsKeys.list, [DETAIL]);
  const mutation = chatRecoveryMutationOptions(client);
  const request = { resetAt: "2026-12-26T12:00:00.000Z", autoResume: false };
  const vars = { id: "c1", request };
  reply(204, null);
  const result = await mutation.mutationFn(vars);
  assert.equal(result.ok, true);
  assert.equal(calls[0]?.url, "/api/chats/c1/limit-recovery");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify(request));
  await mutation.onSettled(result, null, vars);
  for (const key of [chatsKeys.detail("c1"), chatsKeys.list])
    assert.equal(client.getQueryState(key)?.isInvalidated, true);
  const reason = "The reset changed. Refresh the chat and try again.";
  reply(409, { error: "chat-reset-changed", reason });
  const stale = await mutation.mutationFn(vars);
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.reason, reason);
});
