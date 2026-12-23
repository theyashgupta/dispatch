import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import {
  codexKeys,
  codexQueryOptions,
  recheckOptions,
} from "./codex-queries.js";

test("Codex reads on open and focus without a poll, and POST replaces only its own cache", async (t) => {
  const client = new QueryClient();
  const options = codexQueryOptions();
  assert.equal(options.refetchOnMount, "always");
  assert.equal(options.refetchOnWindowFocus, "always");
  assert.equal(options.refetchInterval, false);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init?: RequestInit) => {
    calls.push((init?.method ?? "GET") + " " + url);
    return Promise.resolve(
      Response.json({
        state: init?.method === "POST" ? "ready" : "not-installed",
        version: null,
      }),
    );
  });
  client.setQueryData(["accounts", "list"], []);
  await client.fetchQuery(options);
  await client
    .getMutationCache()
    .build(client, recheckOptions(client))
    .execute(undefined);
  assert.deepEqual(calls, [
    "GET /api/providers/codex/account",
    "POST /api/providers/codex/recheck",
  ]);
  assert.deepEqual(client.getQueryData(options.queryKey), {
    state: "ready",
    version: null,
  });
  assert.deepEqual(client.getQueryData(["accounts", "list"]), []);
  client.clear();
});

test("HTTP and network failures show the same error without server details", async (t) => {
  const client = new QueryClient();
  const fetch = t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json({ error: "private" }, { status: 500 })),
  );
  const failed = { state: "error", version: null };
  assert.deepEqual(await client.fetchQuery(codexQueryOptions()), failed);
  fetch.mock.mockImplementation(() => Promise.reject(new Error("private")));
  await client
    .getMutationCache()
    .build(client, recheckOptions(client))
    .execute(undefined);
  assert.deepEqual(client.getQueryData(codexQueryOptions().queryKey), failed);
  client.clear();
});

test("freshness lasts a minute only for ready accounts", () => {
  const client = new QueryClient();
  const options = codexQueryOptions();
  const query = client
    .getQueryCache()
    .build(client, { ...options, queryKey: codexKeys.account });
  const staleTime = options.staleTime;
  assert.ok(typeof staleTime === "function");
  for (const state of [
    "ready",
    "error",
    "not-logged-in",
    "too-old",
    "not-installed",
  ] as const) {
    client.setQueryData(options.queryKey, { state, version: null });
    assert.equal(staleTime(query), state === "ready" ? 60000 : 0);
  }
  client.clear();
});

test("both reads and rechecks use local network mode even offline", () => {
  assert.equal(codexQueryOptions().networkMode, "always");
  assert.equal(recheckOptions(new QueryClient()).networkMode, "always");
});

test("the key factory supplies the account query key", () => {
  assert.deepEqual(codexKeys.account, ["providers", "codex", "account"]);
  assert.deepEqual(codexQueryOptions().queryKey, codexKeys.account);
});
