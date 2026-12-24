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

async function reload(t: TestContext, state: "waiting" | "removed") {
  const values = new Map([
    ["dsp.draft.chat:one", row.text],
    ["dsp.send.chat:one", row.id + row.text],
  ]);
  const client = new QueryClient();
  const document = Object.assign(new EventTarget(), { body: {} });
  const window = Object.assign(new EventTarget(), {
    document,
    sessionStorage: {
      getItem: (key: string) => values.get(key) ?? null,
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
    if (
      event.type === "updated" &&
      event.query.queryKey[0] === "draft-receipt" &&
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
  assert.equal(queue.accepted, undefined);
  if (state === "removed") {
    act(() => {
      client.setQueryData(list, [row]);
      render();
    });
    assert.equal(queue.accepted, undefined);
  }
  ready = true;
  await act(async () => {
    reply(Response.json({ state }));
    await pending;
  });
  act(render);
  assert.equal(client.getQueryData(receipt), state);
  return { queue, rowsAtReceipt };
}
test("a waiting receipt after reload cannot settle before its row is in the list", async (t) => {
  const { queue, rowsAtReceipt } = await reload(t, "waiting");
  assert.deepEqual(rowsAtReceipt, [row]);
  assert.equal(queue.accepted, row.text);
  assert.equal(queue.hidden, undefined);
});
test("a removed receipt after Stop keeps the draft and original id for the retry", async (t) => {
  const { queue } = await reload(t, "removed");
  assert.equal(queue.accepted, undefined);
  act(() => {
    assert.equal(queue.begin(row.text, []), row.id);
  });
});
