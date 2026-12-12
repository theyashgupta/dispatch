import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import type { ChatDetail, ChatSummary } from "../../../../shared/chats.js";
import type { SupervisorState } from "../../../../shared/types.js";
import { createChat, getChat, listChats } from "./chats-api.js";
import {
  CHATS_POLL_MS,
  chatQueryOptions,
  chatsKeys,
  chatsQueryOptions,
  createChatMutationOptions,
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
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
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
};

type Interval = (query: { state: { data: unknown } }) => number | false;

function intervalOf(options: { refetchInterval?: unknown }): Interval {
  return options.refetchInterval as Interval;
}

test("chatsKeys keep the list and each chat under the chats root", () => {
  assert.deepEqual(chatsKeys.list, ["chats", "list"]);
  assert.deepEqual(chatsKeys.detail("c1"), ["chats", "detail", "c1"]);
});

test("the list polls while a chat works or waits for the user, and stops when all are idle", () => {
  const interval = intervalOf(chatsQueryOptions());
  assert.equal(interval({ state: { data: undefined } }), false);
  assert.equal(
    interval({ state: { data: [summary("idle"), summary("working")] } }),
    CHATS_POLL_MS,
  );
  assert.equal(
    interval({ state: { data: [summary("permission_prompt")] } }),
    CHATS_POLL_MS,
  );
  assert.equal(interval({ state: { data: [summary("idle")] } }), false);
});

test("the list retries a failed read once only", () => {
  assert.equal(chatsQueryOptions().retry, 1);
});

test("one chat polls while it works and stops when it is idle", () => {
  const interval = intervalOf(chatQueryOptions("c1"));
  assert.equal(interval({ state: { data: DETAIL } }), CHATS_POLL_MS);
  assert.equal(
    interval({ state: { data: { ...DETAIL, state: "idle" } } }),
    false,
  );
});

test("listChats and getChat read under /api/chats and throw on a failure", async () => {
  reply(200, [summary("idle")]);
  assert.equal((await listChats()).length, 1);
  assert.equal(calls[0]?.url, "/api/chats");
  reply(200, DETAIL);
  assert.equal((await getChat("a b")).id, "c1");
  assert.equal(calls[1]?.url, "/api/chats/a%20b");
  reply(404, { error: "not-found" });
  await assert.rejects(getChat("gone"));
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
  assert.equal(client.getQueryData(chatsKeys.firstSend("c1")), "Fix it");
  assert.equal(client.getQueryState(chatsKeys.list)?.isInvalidated, true);
});

test("a chat whose first send failed gets no pending first message", async () => {
  const client = new QueryClient();
  const options = createChatMutationOptions(client);
  const chat = { ...DETAIL, firstSendFailed: true };
  await options.onSuccess(
    { ok: true, chat },
    { text: "Fix it", permissionMode: "ask" },
  );
  assert.deepEqual(client.getQueryData(chatsKeys.detail("c1")), chat);
  assert.equal(client.getQueryData(chatsKeys.firstSend("c1")), undefined);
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
