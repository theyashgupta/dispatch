import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useChatQueue } from "./chat-queue-queries.js";
import { queueState } from "./chat-queue-api.js";

test("a reload while the store is pending keeps the send id after a 404 and loss of files", async (t) => {
  const values = new Map([["dsp.draft.chat:one", "hello"]]);
  const sessionStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
  Object.assign(globalThis, { window: { sessionStorage } });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
  });
  const reload = () => {
    const client = new QueryClient();
    t.after(() => client.clear());
    let queue!: NonNullable<ReturnType<typeof useChatQueue>>;
    function Probe() {
      const current = useChatQueue("one", "chat:one");
      assert.ok(current);
      queue = current;
      return null;
    }
    renderToString(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
    return queue;
  };
  const id = reload().begin("hello", [{ name: "report.txt", data: "YQ==" }]);
  t.mock.method(globalThis, "fetch", (url: string) => {
    assert.equal(url, "/api/queue/" + id);
    return Promise.resolve(
      Response.json({ error: "row-gone" }, { status: 404 }),
    );
  });
  assert.equal(await queueState(id), "missing");
  const reopened = reload();
  assert.equal(reopened.begin("hello", []), id);
  assert.notEqual(reopened.begin("changed", []), id);
});
