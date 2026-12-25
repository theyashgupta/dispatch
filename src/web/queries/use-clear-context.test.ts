import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { streamKeys } from "./stream-queries.js";
import assert from "node:assert/strict";
import { test } from "node:test";
import { clearNeedsConfirm, useClearContext } from "./use-clear-context.js";

test("a stream turn asks unless the status says idle", () => {
  assert.equal(clearNeedsConfirm(true, "running", undefined), true);
  assert.equal(clearNeedsConfirm(true, undefined, undefined), true);
  assert.equal(clearNeedsConfirm(true, "idle", undefined), false);
});

test("a terminal card asks only while working", () => {
  assert.equal(clearNeedsConfirm(false, undefined, "working"), true);
  assert.equal(clearNeedsConfirm(false, undefined, "idle"), false);
});

test("clear refreshes the matching stream owner's rows only", async (t) => {
  for (const owner of ["card", { reviewId: "review" }]) {
    const client = new QueryClient();
    t.after(() => client.clear());
    const id = typeof owner === "string" ? owner : owner.reviewId;
    const sessionId = typeof owner === "string" ? "one" : "review:" + id;
    const urls: string[] = [];
    const mock = t.mock.method(globalThis, "fetch", (url: string) => {
      urls.push(url);
      return Promise.resolve(Response.json({ result: "waiting", rows: [] }));
    });
    client.setQueryData(streamKeys.status(owner, sessionId), {
      turn: "idle",
      requests: [],
    });
    let clear: ReturnType<typeof useClearContext> | undefined;
    function Probe() {
      clear = useClearContext({
        owner,
        shown: true,
        cardOf: () => ({
          id,
          sessionRuntime: "stream",
          activeSessionId: sessionId,
        }),
      });
      return null;
    }
    renderToString(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
    assert.ok(clear);
    clear.onRequest();
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(urls.at(-1), "/api/queue?owner=" + id);
    mock.mock.restore();
  }
});
