import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useChatQueue } from "./chat-queue-queries.js";
import { queueState } from "./chat-queue-api.js";

test("a reload during a send locks the original recalled prompt and never saves file bytes", async (t) => {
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
  const id = reload().begin("recalled", [{ name: "report.txt", data: "YQ==" }]);
  const snapshot = { id, text: "recalled", hadFiles: true };
  assert.deepEqual(
    JSON.parse(values.get("dsp.send.chat:one") ?? "null"),
    snapshot,
  );
  const reopened = reload();
  assert.deepEqual(reopened.delivery.lock, snapshot);
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json({ error: "still-storing" }, { status: 409 })),
  );
  await assert.rejects(queueState(id));
  assert.deepEqual(reopened.retry.current, snapshot);
  reopened.settle(id, "missing");
  assert.notEqual(reopened.begin("recalled", []), id);
});

for (const code of ["removed", "row-gone", "row-sent"]) {
  test(
    "only a definitive " +
      code +
      " releases a live lock after intervening refusals",
    (t) => {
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
      const id = queue.begin("first", []);
      queue.settle(id, null, false);
      queue.settle(id, "missing");
      queue.settle(id, "session-busy");
      queue.settle("unrelated", "delivered");
      assert.equal(queue.retry.current?.id, id);
      assert.equal(queue.settle(id, code), false);
      assert.notEqual(queue.begin("first", []), id);
    },
  );
}
