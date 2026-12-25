import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useChatQueue } from "./chat-queue-queries.js";
import type { QueueRow } from "../../shared/chat-queue.js";

const row: QueueRow = {
  ownerId: "one",
  sessionId: "chat:one",
  id: crypto.randomUUID(),
  text: "hello",
  state: "waiting",
  files: [],
  position: 1,
  holdId: null,
  reason: null,
  rev: 1,
};
const list = ["chat-queue", row.ownerId];
const receipt = ["draft-receipt", row.id];

async function reload(
  t: TestContext,
  state: "waiting" | "removed" | "missing",
  hadFiles = false,
) {
  const values = new Map([
    ["dsp.draft.chat:one", row.text],
    [
      "dsp.send.chat:one",
      JSON.stringify({ id: row.id, text: row.text, hadFiles }),
    ],
  ]);
  const client = new QueryClient();
  const document = Object.assign(new EventTarget(), { body: {} });
  const window = Object.assign(new EventTarget(), {
    document,
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
    HTMLIFrameElement: class {},
  });
  Object.assign(globalThis, {
    document,
    window,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(
    Object.assign(new EventTarget(), {
      nodeType: 1,
      tagName: "DIV",
      ownerDocument: document,
    }) as unknown as Element,
  );
  t.after(() => {
    act(() => root.unmount());
    client.clear();
    for (const key of ["window", "document", "IS_REACT_ACT_ENVIRONMENT"])
      Reflect.deleteProperty(globalThis, key);
  });
  let reply!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    reply = resolve;
  });
  let ready = false;
  t.mock.method(globalThis, "fetch", (url: string) => {
    if (url === "/api/queue/" + row.id) return pending;
    assert.equal(url, "/api/queue?owner=one");
    return Promise.resolve(
      Response.json({ rows: ready && state === "waiting" ? [row] : [] }),
    );
  });
  let rowsAtReceipt: QueueRow[] | undefined;
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    const key: readonly unknown[] = Array.isArray(event.query.queryKey)
      ? event.query.queryKey
      : [];
    if (
      event.type === "updated" &&
      key[0] === "draft-receipt" &&
      event.action.type === "success"
    )
      rowsAtReceipt = client.getQueryData<QueueRow[]>(list);
  });
  t.after(unsubscribe);
  let queue!: NonNullable<ReturnType<typeof useChatQueue>>;
  function Probe() {
    const current = useChatQueue(row.ownerId, row.sessionId);
    assert.ok(current);
    queue = current;
    return null;
  }
  const render = () =>
    root.render(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
  await act(async () => {
    render();
    await Promise.resolve();
  });
  assert.deepEqual(client.getQueryData(list), []);
  assert.equal(queue.delivery.lock?.id, row.id);
  if (state === "removed") {
    act(() => {
      client.setQueryData(list, [row]);
      render();
    });
    assert.equal(queue.delivery.lock?.id, row.id);
  }
  ready = true;
  await act(async () => {
    reply(
      state === "missing"
        ? Response.json({ error: "row-gone" }, { status: 404 })
        : Response.json({ state }),
    );
    await pending;
  });
  act(render);
  assert.equal(client.getQueryData(receipt), state);
  return { queue, rowsAtReceipt };
}
test("a waiting receipt after reload cannot settle before its row is in the list", async (t) => {
  const { queue, rowsAtReceipt } = await reload(t, "waiting");
  assert.deepEqual(rowsAtReceipt, [row]);
  assert.equal(queue.delivery.recovery?.stored, true);
  assert.equal(queue.hidden, undefined);
});
test("a removed receipt releases the draft and the next Send gets a fresh id", async (t) => {
  const { queue } = await reload(t, "removed");
  assert.equal(queue.delivery.lock, null);
  assert.equal(queue.delivery.recovery?.stored, false);
  act(() => {
    assert.notEqual(queue.begin(row.text, []), row.id);
  });
});
for (const state of ["missing", "waiting"] as const) {
  test(
    "after reload a new file with equal text cannot inherit the " +
      state +
      " receipt",
    async (t) => {
      const { queue } = await reload(t, state, true);
      assert.equal(queue.delivery.lock, null);
      assert.equal(queue.delivery.recovery?.hadFiles, true);
      act(() => {
        assert.notEqual(
          queue.begin(row.text, [{ name: "new", data: "Yg==" }]),
          row.id,
        );
      });
    },
  );
}
