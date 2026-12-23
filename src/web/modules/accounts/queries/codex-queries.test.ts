import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { codexQueryOptions, recheckOptions } from "./codex-queries.js";

test("Codex reads on open and focus without a poll, and POST replaces only its own cache", async (t) => {
  const client = new QueryClient();
  const options = codexQueryOptions();
  assert.equal(options.staleTime, 60000);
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
