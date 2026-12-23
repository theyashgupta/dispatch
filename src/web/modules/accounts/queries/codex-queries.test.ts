import assert from "node:assert/strict";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  useCodexAccount,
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

test("reconnect always reads the local account", () => {
  assert.equal(codexQueryOptions().refetchOnReconnect, "always");
});

test("window focus joins an active read and stops refreshing after unmount", async (t) => {
  const document = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  const window = Object.assign(new EventTarget(), {
    document,
    HTMLIFrameElement: class {},
  });
  Object.assign(globalThis, {
    document,
    window,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const container = Object.assign(new EventTarget(), {
    nodeType: 1,
    tagName: "DIV",
    ownerDocument: document,
  });
  const root = createRoot(container as unknown as Element);
  const client = new QueryClient();
  t.after(() => {
    client.clear();
    for (const key of ["document", "window", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, key);
  });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => {
    calls.push(url);
    return Promise.resolve(Response.json({ state: "ready", version: null }));
  });
  function Probe() {
    useCodexAccount();
    return null;
  }
  const focus = () => window.dispatchEvent(new Event("focus"));
  try {
    await act(() => {
      root.render(
        createElement(QueryClientProvider, { client }, createElement(Probe)),
      );
      return Promise.resolve();
    });
    assert.equal(client.isFetching(), 0);
    assert.equal(calls.length, 1);
    await act(() => {
      focus();
      focus();
      return Promise.resolve();
    });
    assert.deepEqual(calls, [
      "/api/providers/codex/account",
      "/api/providers/codex/account",
    ]);
  } finally {
    act(() => root.unmount());
  }
  focus();
  assert.equal(calls.length, 2);
});

test("both reads and rechecks use local network mode even offline", () => {
  assert.equal(codexQueryOptions().networkMode, "always");
  assert.equal(recheckOptions(new QueryClient()).networkMode, "always");
});

test("the key factory supplies the account query key", () => {
  assert.deepEqual(codexKeys.account, ["providers", "codex", "account"]);
  assert.deepEqual(codexQueryOptions().queryKey, codexKeys.account);
});
