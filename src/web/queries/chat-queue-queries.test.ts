import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { type QueueRow, queueKinds } from "../../shared/chat-queue.js";
import { queueMutation, useChatQueue } from "./chat-queue-queries.js";
import { streamKeys } from "./stream-queries.js";
import { useSessionChat } from "./use-session-chat.js";

const row: QueueRow = {
  id: "a/b",
  ownerId: "chat",
  sessionId: "chat:chat",
  text: "hello",
  files: [],
  position: 1,
  state: "held",
  rev: 2,
  reason: "stopped",
  holdId: "stop",
};

test("queue actions send the revision or hold and reload on conflicts", async (t) => {
  const client = new QueryClient();
  const calls: unknown[] = [];
  let error = "row-gone";
  const notes: string[] = [];
  t.mock.method(toast, "error", (text: string) => notes.push(text));
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    calls.push([url, init.method, init.body]);
    return Promise.resolve(
      init.method
        ? Response.json({ error }, { status: 409 })
        : Response.json({ rows: [row] }),
    );
  });
  const mutation = queueMutation(client, "a b");
  const conflicts = [
    ["row-gone", "This message is no longer in the queue."],
    ["row-sent", "Claude already has this message."],
    ["row-changed", "The queue changed. Look at it and try again."],
    ["hold-changed", "The queue changed. Look at it and try again."],
    ["queue-full", "The queue is full. Remove a message first."],
    ["session-state-refused", "Answer the request above"],
  ];
  for (const [code, message] of conflicts) {
    error = code;
    const action =
      code === "hold-changed"
        ? "release"
        : code === "row-sent"
          ? "remove"
          : "send";
    const result = await mutation.mutationFn({ action, row });
    await mutation.onSettled(result);
    assert.equal(notes.pop(), message);
    assert.deepEqual(calls.splice(0), [
      action === "send"
        ? ["/api/queue/a%2Fb/send", "POST", '{"rev":2}']
        : action === "release"
          ? [
              "/api/queue/release",
              "POST",
              '{"sessionId":"chat:chat","holdId":"stop"}',
            ]
          : ["/api/queue/a%2Fb", "DELETE", undefined],
      ["/api/queue?owner=a%20b", undefined, undefined],
    ]);
  }
  client.clear();
});

function plain(client: QueryClient) {
  const owner = { chatId: "one" };
  const sessionId = "chat:one";
  client.setQueryData(streamKeys.status(owner, sessionId), {
    turn: "running",
    alive: true,
    requests: [],
    queued: 1,
    notice: null,
    terminal: false,
    unsent: null,
  });
  let chat!: ReturnType<typeof useSessionChat>["chat"];
  function Probe() {
    const queue = useChatQueue(owner.chatId, sessionId);
    chat = useSessionChat({
      owner,
      sessionId,
      queue,
      shown: true,
      isLive: () => true,
      cardOf: () => ({
        id: "one",
        activeSessionId: sessionId,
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
    return null;
  }
  renderToString(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  return chat;
}

test("plain chat with no queue kinds sends neither id nor holdId and keeps the composer path", async (t) => {
  assert.equal(queueKinds.size, 0);
  const client = new QueryClient();
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    calls.push([url, init.body]);
    return Promise.resolve(Response.json({ result: "queued", stopped: true }));
  });
  const chat = plain(client);
  assert.deepEqual(chat.composer, { enabled: true });
  assert.ok(chat.stream?.hint);
  await chat.stop?.onStop();
  assert.equal(await chat.onSend("hi", []), true);
  assert.deepEqual(calls, [
    ["/api/chats/one/stream/interrupt", undefined],
    ["/api/chats/one/input", '{"text":"hi"}'],
    ["/api/chats/one/stream", undefined],
  ]);
  client.clear();
});

test("an enabled chat retries the same files and text with one id and Stop gets a hold", async (t) => {
  queueKinds.add("chat");
  t.after(() => {
    queueKinds.delete("chat");
  });
  const client = new QueryClient();
  const bodies: { id?: string; holdId?: string }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (typeof init.body === "string")
      bodies.push(JSON.parse(init.body) as { id?: string; holdId?: string });
    return Promise.resolve(
      url.endsWith("/input")
        ? Response.json({ error: "failed" }, { status: 500 })
        : Response.json({ rows: [], stopped: true }),
    );
  });
  const chat = plain(client);
  assert.ok(chat.composer.enabled && chat.composer.onStored);
  assert.equal(chat.stream?.hint, null);
  for (const data of ["YQ==", "YQ==", "Yg=="])
    await chat.onSend("test", [{ name: "a.txt", data }]);
  await chat.stop?.onStop();
  assert.ok(bodies[0].id);
  assert.equal(bodies[0].id, bodies[1].id);
  assert.notEqual(bodies[1].id, bodies[2].id);
  assert.ok(bodies[3].holdId);
  client.clear();
});
