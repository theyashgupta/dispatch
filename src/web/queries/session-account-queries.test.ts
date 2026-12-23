import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { moveSessionAccount } from "./session-account-api.js";
import {
  moveSessionAccountMutationOptions,
  terminalMoveMutationOptions,
} from "./session-account-queries.js";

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

test("a 200 moved resolves the outcome and posts the account and session", async () => {
  reply(200, { outcome: "moved" });
  assert.deepEqual(await moveSessionAccount("c/1", "acc", "s1"), {
    ok: true,
    outcome: "moved",
  });
  assert.equal(calls[0]?.url, "/api/cards/c%2F1/session/account");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(
    calls[0]?.init?.body,
    JSON.stringify({ accountId: "acc", sessionId: "s1" }),
  );
});

test("a 200 same resolves the same outcome and omits an absent session id", async () => {
  reply(200, { outcome: "same" });
  assert.deepEqual(await moveSessionAccount("c", "acc"), {
    ok: true,
    outcome: "same",
  });
  assert.equal(calls[0]?.init?.body, JSON.stringify({ accountId: "acc" }));
});

test("a pin goes last in the body, and no pin sends no key", async () => {
  reply(200, { outcome: "moved" });
  await moveSessionAccount("c", "acc", "s1", true);
  await moveSessionAccount("c", "acc", undefined, true);
  await moveSessionAccount("c", "acc", "s1", false);
  assert.deepEqual(
    calls.map((c) => c.init?.body),
    [
      JSON.stringify({ accountId: "acc", sessionId: "s1", pin: true }),
      JSON.stringify({ accountId: "acc", pin: true }),
      JSON.stringify({ accountId: "acc", sessionId: "s1" }),
    ],
  );
});

test("a 200 recorded resolves the recorded outcome", async () => {
  reply(200, { outcome: "recorded" });
  assert.deepEqual(await moveSessionAccount("c", "acc", "s1", true), {
    ok: true,
    outcome: "recorded",
  });
});

test("a 2xx with an unknown outcome or no body is never a move", async () => {
  for (const body of [{ outcome: "teleported" }, {}, null]) {
    reply(200, body);
    assert.deepEqual(await moveSessionAccount("c", "acc"), {
      ok: false,
      error: "unconfirmed",
      message: "Dispatch did not confirm the account change. Reload to check.",
    });
  }
});

test("the mutation options send the pin", async () => {
  const client = new QueryClient();
  reply(202, { outcome: "queued" });
  const result = await new MutationObserver(
    client,
    moveSessionAccountMutationOptions(client),
  ).mutate({ cardId: "c", accountId: "acc", sessionId: "s1", pin: true });
  assert.deepEqual(result, { ok: true, outcome: "queued" });
  assert.equal(
    calls[0]?.init?.body,
    JSON.stringify({ accountId: "acc", sessionId: "s1", pin: true }),
  );
});

test("a 202 resolves queued", async () => {
  reply(202, { outcome: "queued" });
  assert.deepEqual(await moveSessionAccount("c", "acc"), {
    ok: true,
    outcome: "queued",
  });
});

test("a 404 resolves the not-found message and does not throw", async () => {
  reply(404, { error: "not-found" });
  assert.deepEqual(await moveSessionAccount("c", "acc"), {
    ok: false,
    error: "not-found",
    message: "That card or account no longer exists.",
  });
});

test("each 409 code resolves its own message and does not throw", async () => {
  const expected: Record<string, string> = {
    "no-session": "This card has no live session to move.",
    legacy: "This session predates account tracking and cannot move.",
    "limit-unknown":
      "Dispatch found no safe way to leave the usage limit screen. Try again after the limit clears.",
    draft:
      "The terminal has unsent text. Send or clear it, then pick the account again.",
    "not-started":
      "The account change did not complete. Check the card for details.",
  };
  for (const [code, message] of Object.entries(expected)) {
    reply(409, { error: code });
    assert.deepEqual(await moveSessionAccount("c", "acc"), {
      ok: false,
      error: code,
      message,
    });
  }
});

test("any other status resolves a generic failure", async () => {
  reply(500, {});
  assert.deepEqual(await moveSessionAccount("c", "acc"), {
    ok: false,
    error: "failed",
    message: "Couldn't move the session.",
  });
});

test("a settled move marks the accounts list stale, accepted or refused", async () => {
  for (const [status, body] of [
    [200, { outcome: "moved" }],
    [409, { error: "legacy" }],
  ] as const) {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Infinity } },
    });
    client.setQueryData(["accounts", "list"], { activeId: "a", accounts: [] });
    reply(status, body);
    await new MutationObserver(
      client,
      moveSessionAccountMutationOptions(client),
    ).mutate({ cardId: "c", accountId: "acc" });
    assert.equal(
      client.getQueryState(["accounts", "list"])?.isInvalidated,
      true,
    );
  }
});

test("a terminal move posts only the selected session and accepts waiting", async () => {
  const client = new QueryClient();
  const mutation = new MutationObserver(
    client,
    terminalMoveMutationOptions(client),
  );
  const vars = { cardId: "c/1", accountId: "target", sessionId: "second" };
  reply(202, { outcome: "waiting" });
  assert.deepEqual(await mutation.mutate(vars), {
    ok: true,
    outcome: "waiting",
  });
  assert.equal(calls[0]?.url, "/api/cards/c%2F1/session/account");
  const body = calls[0]?.init?.body;
  assert.ok(typeof body === "string");
  assert.deepEqual(JSON.parse(body), {
    accountId: "target",
    sessionId: "second",
    inTerminal: true,
  });
  reply(409, { error: "draft" });
  assert.deepEqual(
    await mutation.mutate(vars),
    await moveSessionAccount("c", "target"),
  );
  reply(202, { outcome: "queued" });
  assert.equal((await mutation.mutate(vars)).ok, false);
});

test("a stalled renewal explains a refused move", async () => {
  reply(409, { error: "account-renewal-stuck" });
  assert.deepEqual(await moveSessionAccount("c", "target"), {
    ok: false,
    error: "account-renewal-stuck",
    message: "The login renewal does not respond. Try again when it finishes.",
  });
});
