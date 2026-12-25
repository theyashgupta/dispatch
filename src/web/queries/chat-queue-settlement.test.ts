import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { QueueRow } from "../../shared/chat-queue.js";
import { queueMutation, useChatQueue } from "./chat-queue-queries.js";
import { useSessionChat } from "./use-session-chat.js";

const row: QueueRow = {
  ownerId: "one",
  sessionId: "chat:one",
  id: "first",
  text: "yes",
  files: [],
  state: "waiting",
  holdId: null,
  reason: null,
  position: 1,
  rev: 1,
};

for (const state of ["held", "delivered"] as const) {
  test(
    "a lost reply settles a " + state + " send before new equal text",
    async (t) => {
      const client = new QueryClient();
      const document = Object.assign(new EventTarget(), { body: {} });
      const window = Object.assign(new EventTarget(), {
        document,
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
      let id = "";
      let stored = false;
      const bodies: string[] = [];
      t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
        if (url.endsWith("/input")) {
          const { body } = init;
          assert.ok(typeof body === "string");
          bodies.push(body);
          id = (JSON.parse(body) as { id: string }).id;
          return Promise.reject(new Error("lost response"));
        }
        if (url.startsWith("/api/queue/"))
          return Promise.resolve(
            stored
              ? Response.json({ state })
              : Response.json({ error: "row-gone" }, { status: 404 }),
          );
        return Promise.resolve(Response.json({ rows: [] }));
      });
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
      act(render);
      let feedback: unknown;
      let send!: ReturnType<typeof useSessionChat>["chat"]["onSend"];
      function Session() {
        const session = useSessionChat({
          owner: { chatId: row.ownerId },
          sessionId: row.sessionId,
          queue,
          shown: true,
          isLive: () => true,
          cardOf: () => ({
            id: row.ownerId,
            activeSessionId: row.sessionId,
            sessionRuntime: "stream",
            state: "working",
          }),
          meters: { costUsd: null, panePercent: null, budget: null },
          onRestore: () => undefined,
          account: {
            id: undefined,
            pendingId: undefined,
            moving: false,
            move: () => Promise.resolve({ ok: true, outcome: "same" }),
          },
        }).chat;
        send = session.onSend;
        feedback = session.sendFeedback;
        return null;
      }
      renderToString(
        createElement(QueryClientProvider, { client }, createElement(Session)),
      );
      await act(async () => {
        assert.equal(await send("yes", []), false);
      });
      assert.ok(id);
      const key = ["draft-receipt", id];
      const query = client.getQueryCache().find({ queryKey: key });
      assert.ok(query);
      assert.equal(query.state.data, "missing");
      assert.equal(
        (query.options as { refetchInterval?: number }).refetchInterval,
        2000,
      );
      assert.equal(queue.delivery.lock?.text, "yes");
      const done = queue.delivery.wait();
      await act(async () => {
        assert.equal(
          await send("another", [{ name: "new.txt", data: "YQ==" }]),
          false,
        );
        assert.equal(await send("yes", []), false);
      });
      assert.deepEqual(bodies, [bodies[0], bodies[0], bodies[0]]);
      stored = true;
      await act(async () => {
        await client.refetchQueries({ queryKey: key });
      });
      assert.equal(await done, true);
      assert.equal(queue.delivery.lock, null);
      assert.equal(feedback, null);
      act(() => queue.stored());
      act(() => {
        assert.notEqual(queue.begin("yes", []), id);
      });
    },
  );
}

test("Remove records the receipt before fetching the next list", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  let atRefresh: unknown;
  t.mock.method(globalThis, "fetch", (url: string) => {
    if (url.startsWith("/api/queue?"))
      atRefresh = client.getQueryData(["queue-receipt", row.id]);
    return Promise.resolve(Response.json({ state: "removed", rows: [] }));
  });
  await client
    .getMutationCache()
    .build(client, queueMutation(client, row.ownerId))
    .execute({ action: "remove", row });
  assert.equal(atRefresh, "removed");
});

test("the chat turn change refreshes the queue alongside the chat", () => {
  const source = readFileSync(
    new URL("../modules/chats/containers/ChatContainer.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /lastTurn\.current !== status\?\.turn\) \{[^}]*queue\?\.refresh\(/,
  );
});
