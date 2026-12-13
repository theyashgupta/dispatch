import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { MakeTicketRequest } from "../../../../shared/chats.js";
import { CHAT_GONE } from "../domain/ticket-copy.js";
import { getTicketDraft, makeTicket } from "./chat-ticket-api.js";
import {
  chatTicketKeys,
  makeTicketMutationOptions,
  ticketDraftQueryOptions,
} from "./chat-ticket-queries.js";

const realFetch = globalThis.fetch;
const calls: { url: string; init?: RequestInit }[] = [];

function reply(status: number, body: unknown): void {
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({
      url: url instanceof Request ? url.url : url.toString(),
      init,
    });
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

const REQUEST: MakeTicketRequest = {
  board: DEFAULT_BOARD_KEY,
  title: "Fix the sync",
  description: "It fails.",
  link: true,
};

test("the draft read encodes the chat id and throws on a failure", async () => {
  reply(200, { title: "T", description: "D" });
  assert.deepEqual(await getTicketDraft("a/b"), {
    title: "T",
    description: "D",
  });
  assert.equal(calls[0]?.url, "/api/chats/a%2Fb/ticket-draft");
  reply(500, { error: "boom" });
  await assert.rejects(getTicketDraft("c1"), (err: Error) => {
    assert.notEqual(err.message, CHAT_GONE);
    return true;
  });
});

test("the draft read of a deleted chat rejects with chat-gone", async () => {
  reply(404, { error: "unknown-chat" });
  await assert.rejects(getTicketDraft("c1"), { message: CHAT_GONE });
});

test("the draft query is never cached, so each open reads the last answer", () => {
  const options = ticketDraftQueryOptions("c1");
  assert.deepEqual(options.queryKey, chatTicketKeys.draft("c1"));
  assert.equal(options.gcTime, 0);
  assert.equal(options.staleTime, 0);
  assert.equal(options.enabled, true);
  assert.equal(ticketDraftQueryOptions(null).enabled, false);
});

test("make a ticket posts the request and resolves the card", async () => {
  reply(201, { cardId: "card-9", board: "LOCAL" });
  assert.deepEqual(await makeTicket("c1", REQUEST), {
    ok: true,
    cardId: "card-9",
    board: "LOCAL",
  });
  assert.equal(calls[0]?.url, "/api/chats/c1/ticket");
  assert.equal(calls[0]?.init?.method, "POST");
  const body = calls[0]?.init?.body;
  assert.equal(typeof body, "string");
  assert.deepEqual(JSON.parse(body as string), REQUEST);
});

test("make a ticket resolves a 400 or 409 code, a 404 as chat-gone and other failures as no code", async () => {
  reply(400, { error: "invalid-title" });
  assert.deepEqual(await makeTicket("c1", REQUEST), {
    ok: false,
    error: "invalid-title",
  });
  reply(409, { error: "board-archived" });
  assert.deepEqual(await makeTicket("c1", REQUEST), {
    ok: false,
    error: "board-archived",
  });
  reply(404, { error: "not-found" });
  assert.deepEqual(await makeTicket("c1", REQUEST), {
    ok: false,
    error: CHAT_GONE,
  });
  reply(500, { error: "boom" });
  assert.deepEqual(await makeTicket("c1", REQUEST), { ok: false, error: null });
  globalThis.fetch = () => Promise.reject(new TypeError("offline"));
  assert.deepEqual(await makeTicket("c1", REQUEST), { ok: false, error: null });
});

test("a made ticket marks the list and that chat stale, and a refusal does not", async () => {
  const client = new QueryClient();
  client.setQueryData(["chats", "list"], []);
  client.setQueryData(["chats", "detail", "c1"], {});
  client.setQueryData(["chats", "detail", "c2"], {});
  client.setQueryData(["chats", "first-send", "c1"], "hi");
  const options = makeTicketMutationOptions(client);
  const variables = { id: "c1", request: REQUEST };
  await options.onSuccess({ ok: false, error: null }, variables);
  assert.equal(client.getQueryState(["chats", "list"])?.isInvalidated, false);
  await options.onSuccess(
    { ok: true, cardId: "x", board: DEFAULT_BOARD_KEY },
    variables,
  );
  const stale = (key: string[]) => client.getQueryState(key)?.isInvalidated;
  assert.equal(stale(["chats", "list"]), true);
  assert.equal(stale(["chats", "detail", "c1"]), true);
  assert.equal(stale(["chats", "detail", "c2"]), false);
  assert.equal(stale(["chats", "first-send", "c1"]), false);
});
