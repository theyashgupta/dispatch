import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { ChatSummary } from "../../shared/chats.js";
import type { SupervisorState } from "../../shared/types.js";
import { listChats } from "./chat-list-api.js";
import {
  CHAT_LIST_POLL_MS,
  chatListKeys,
  chatListQueryOptions,
} from "./chat-list-queries.js";

const realFetch = globalThis.fetch;
const calls: string[] = [];

function reply(status: number, body: unknown): void {
  globalThis.fetch = (url: string | URL | Request) => {
    calls.push(
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
    );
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

type Interval = (query: { state: { data: unknown } }) => number | false;

test("the list key is under the chats root", () => {
  assert.deepEqual(chatListKeys.list, ["chats", "list"]);
});

test("the list polls while a chat works or waits for the user, and stops when all are idle", () => {
  const interval = chatListQueryOptions().refetchInterval as Interval;
  assert.equal(interval({ state: { data: undefined } }), false);
  for (const state of [
    "working",
    "permission_prompt",
    "needs_input",
  ] as const) {
    assert.equal(
      interval({ state: { data: [summary("idle"), summary(state)] } }),
      CHAT_LIST_POLL_MS,
      state,
    );
  }
  assert.equal(interval({ state: { data: [summary("idle")] } }), false);
});

test("the list retries a failed read once only", () => {
  assert.equal(chatListQueryOptions().retry, 1);
});

test("listChats reads /api/chats and throws on a failure", async () => {
  reply(200, [summary("idle")]);
  assert.equal((await listChats()).length, 1);
  assert.equal(calls[0], "/api/chats");
  reply(500, { error: "boom" });
  await assert.rejects(listChats());
});
