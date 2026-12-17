import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { MutationObserver, QueryClient } from "@tanstack/react-query";
import type { CodexStatus } from "../../../../shared/codex-status.js";
import { getCodexStatus } from "./codex-api.js";
import {
  codexKeys,
  codexStatusQueryOptions,
  recheckCodexMutationOptions,
} from "./codex-queries.js";

const realFetch = globalThis.fetch;
const calls: string[] = [];

const status: CodexStatus = {
  state: "ready",
  version: "1.2.3",
  account: null,
  models: [],
  checkedAt: "2026-12-17T00:00:00.000Z",
};

function reply(code: number, body: unknown): void {
  globalThis.fetch = (url: string | URL | Request) => {
    calls.push(
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url,
    );
    return Promise.resolve(
      new Response(JSON.stringify(body), { status: code }),
    );
  };
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

test("codexKeys has the documented shape", () => {
  assert.deepEqual(codexKeys.all, ["codex"]);
  assert.deepEqual(codexKeys.status, ["codex", "status"]);
});

test("codexStatusQueryOptions uses the status key and a 60 second stale time", async () => {
  const options = codexStatusQueryOptions();
  assert.deepEqual(options.queryKey, ["codex", "status"]);
  assert.equal(options.staleTime, 60_000);
  reply(200, status);
  assert.deepEqual(await new QueryClient().fetchQuery(options), status);
  assert.deepEqual(calls, ["/api/codex/status"]);
});

test("getCodexStatus adds refresh=1 when asked", async () => {
  reply(200, status);
  await getCodexStatus(true);
  assert.deepEqual(calls, ["/api/codex/status?refresh=1"]);
});

test("getCodexStatus throws on a non-2xx", async () => {
  reply(500, { error: "boom" });
  await assert.rejects(getCodexStatus(false));
});

test("recheckCodexMutationOptions writes the fresh status into the cache", async () => {
  const queryClient = new QueryClient();
  reply(200, { ...status, state: "not-signed-in" });
  const observer = new MutationObserver(
    queryClient,
    recheckCodexMutationOptions(queryClient),
  );
  await observer.mutate();
  assert.deepEqual(calls, ["/api/codex/status?refresh=1"]);
  assert.equal(
    queryClient.getQueryData<CodexStatus>(codexKeys.status)?.state,
    "not-signed-in",
  );
});
