import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { toast } from "sonner";
import {
  type QueueRow,
  queueKinds,
  queuePicture,
} from "../../shared/chat-queue.js";
import { queueMutation, useChatQueue } from "./chat-queue-queries.js";
import { modelKeys, streamKeys } from "./stream-queries.js";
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
    [
      "session-state-refused",
      "The session cannot take this message right now. Open its chat and try again when it is ready.",
    ],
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
  error = "row-sent";
  const fallback = queueMutation(client, "a b", "Codex");
  const beforePoll = await fallback.mutationFn({ action: "remove", row });
  await fallback.onSettled(beforePoll);
  assert.equal(notes.pop(), "Codex already has this message.");
  client.setQueryData(streamKeys.status({ chatId: "a b" }, "chat:a b"), {
    agentLabel: "Codex",
  });
  const result = await mutation.mutationFn({ action: "remove", row });
  await mutation.onSettled(result);
  assert.equal(notes.pop(), "Codex already has this message.");
  client.clear();
});

function plain(
  client: QueryClient,
  turn: "running" | "idle" | null = "running",
  canSteer = false,
) {
  const owner = { chatId: "one" };
  const sessionId = "chat:one";
  if (turn !== null)
    client.setQueryData(streamKeys.status(owner, sessionId), {
      turn,
      canSteer,
      provider: canSteer ? "codex" : undefined,
      agentLabel: canSteer ? "Codex" : undefined,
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
      picker: turn === null ? { id: "codex", onOpen() {} } : undefined,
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
  assert.deepEqual([...queueKinds], ["chat", "card", "review"]);
  queueKinds.delete("chat");
  t.after(() => {
    queueKinds.add("chat");
  });
  const client = new QueryClient();
  const calls: unknown[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    calls.push([url, init.body]);
    return Promise.resolve(Response.json({ result: "queued", stopped: true }));
  });
  const chat = plain(client);
  const options = client
    .getQueryCache()
    .find({ queryKey: ["chat-queue", "one"] })?.options;
  assert.ok(options && "enabled" in options && options.enabled === false);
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
  assert.deepEqual(bodies[2], bodies[0]);
  assert.ok(bodies[3].holdId);
  client.clear();
});

test("an offline browser can finish a stored localhost send and read the queue", async (t) => {
  const online = onlineManager.isOnline();
  const client = new QueryClient({
    defaultOptions: { mutations: { networkMode: "always" } },
  });
  t.after(() => {
    onlineManager.setOnline(online);
    client.clear();
  });
  onlineManager.setOnline(false);
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string) => {
    calls.push(url);
    return Promise.resolve(
      Response.json(
        url.endsWith("/input") ? { result: "waiting" } : { rows: [] },
      ),
    );
  });
  const chat = plain(client);
  const key = ["chat-queue", "one"];
  assert.equal(
    client.getQueryCache().find({ queryKey: key })?.options.networkMode,
    "always",
  );
  assert.equal(await chat.onSend("offline", []), true);
  assert.deepEqual(calls, ["/api/chats/one/input", "/api/queue?owner=one"]);
  assert.equal(client.getQueryData<QueueRow[]>(key)?.[0].text, "offline");
});

test("a delivered retry completes without putting a second copy in the queue", async (t) => {
  const client = new QueryClient();
  t.after(() => {
    client.clear();
  });
  const ids: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (!url.endsWith("/input"))
      return Promise.resolve(Response.json({ rows: [row] }));
    ids.push((JSON.parse(init.body as string) as { id: string }).id);
    return ids.length === 1
      ? Promise.reject(new Error("lost reply"))
      : Promise.resolve(Response.json({ result: "delivered" }));
  });
  const chat = plain(client);
  assert.equal(await chat.onSend("retry", []), false);
  assert.equal(await chat.onSend("retry", []), true);
  assert.ok(ids[0]);
  assert.equal(ids[0], ids[1]);
  assert.deepEqual(client.getQueryData(["chat-queue", "one"]), [row]);
});

for (const missing of ["failed", "empty", "cancelled"]) {
  test("a stored send survives a " + missing + " list read", async (t) => {
    const client = new QueryClient();
    const key = ["chat-queue", "one"];
    client.setQueryData(key, [row]);
    const ids: string[] = [];
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      if (url.endsWith("/input")) {
        ids.push((JSON.parse(init.body as string) as { id: string }).id);
        return Promise.resolve(Response.json({ result: "waiting" }));
      }
      if (missing === "failed") return Promise.reject(new Error("offline"));
      if (missing === "cancelled") {
        queueMicrotask(() => void client.cancelQueries({ queryKey: key }));
        return new Promise<Response>((_, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(new Error("cancelled")),
          ),
        );
      }
      return Promise.resolve(Response.json({ rows: [row] }));
    });
    t.mock.method(toast, "error", () => 1);
    const chat = plain(client);
    assert.ok(chat.composer.enabled && chat.composer.onStored);
    const files = [{ name: "a.png", data: "iVBORw0KGgo=" }];
    assert.equal(await chat.onSend("hello", files), true);
    chat.composer.onStored();
    const cached = client.getQueryData<QueueRow[]>(key);
    assert.deepEqual(
      cached?.map((r) => r.id),
      [row.id, ids[0]],
    );
    assert.equal(cached?.[1].text, "hello");
    assert.deepEqual(cached?.[1].files, [
      {
        id: "pending-0",
        name: "a.png",
        kind: "image",
        mime: "image/png",
        size: 8,
      },
    ]);
    const picture = cached?.[1].files[0];
    assert.ok(picture);
    assert.equal(queuePicture(picture), "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(await chat.onSend("hello", files), true);
    assert.notEqual(ids[0], ids[1]);
    client.clear();
  });
}

test("retrying a removed message sends it with a fresh id", async (t) => {
  const client = new QueryClient();
  const ids: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (!url.endsWith("/input"))
      return Promise.resolve(Response.json({ rows: [] }));
    ids.push((JSON.parse(init.body as string) as { id: string }).id);
    if (ids.length === 1) return Promise.reject(new Error("lost reply"));
    return Promise.resolve(
      Response.json({ result: ids.length === 2 ? "removed" : "waiting" }),
    );
  });
  const chat = plain(client);
  assert.equal(await chat.onSend("retry", []), false);
  assert.equal(await chat.onSend("retry", []), false);
  assert.equal(ids.length, 2);
  assert.equal(await chat.onSend("retry", []), true);
  assert.equal(ids.length, 3);
  assert.equal(ids[0], ids[1]);
  assert.notEqual(ids[1], ids[2]);
  assert.equal(
    client.getQueryData<QueueRow[]>(["chat-queue", "one"])?.[0].id,
    ids[2],
  );
  client.clear();
});

test("non-queue refusals keep their explanation on sends and row actions", async (t) => {
  const client = new QueryClient();
  const notes: string[] = [];
  t.mock.method(toast, "error", (message: string) => notes.push(message));
  let error = "";
  let reads = 0;
  t.mock.method(globalThis, "fetch", (_url: string, init: RequestInit) => {
    if (!init.method) {
      reads++;
      return Promise.resolve(Response.json({ rows: [] }));
    }
    return Promise.resolve(
      Response.json(
        { error, message: "Server says " + error },
        { status: 409 },
      ),
    );
  });
  const chat = plain(client);
  const mutation = queueMutation(client, "one");
  for (error of [
    "update-installing",
    "worktree-missing",
    "session-busy",
    "terminal-open",
  ]) {
    assert.equal(await chat.onSend("hello", []), false);
    await mutation.onSettled(
      await mutation.mutationFn({ action: "send", row }),
    );
    const message = "Server says " + error;
    assert.deepEqual(
      notes.splice(0),
      error === "session-busy" ? [message] : [message, message],
    );
  }
  assert.equal(reads, 8);
  client.clear();
});

for (const enabled of [false, true]) {
  test("plain /clear follows queue mode " + String(enabled), async (t) => {
    if (!enabled) {
      queueKinds.delete("chat");
      t.after(() => {
        queueKinds.add("chat");
      });
    }
    const client = new QueryClient();
    let done!: () => void;
    const refreshed = new Promise<void>((resolve) => {
      done = resolve;
    });
    t.mock.method(client, "invalidateQueries", () => {
      done();
      return Promise.resolve();
    });
    const urls: string[] = [];
    let body: { text: string; id?: string } | undefined;
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      urls.push(url);
      if (typeof init.body === "string")
        body = JSON.parse(init.body) as { text: string; id?: string };
      return Promise.resolve(Response.json({ result: "waiting", rows: [] }));
    });
    const chat = plain(client, "idle");
    assert.equal(await chat.onSend("/clear", []), true);
    await refreshed;
    assert.equal(body?.text, "/clear");
    assert.equal(!!body?.id, enabled);
    assert.deepEqual(
      urls,
      enabled
        ? ["/api/chats/one/input", "/api/queue?owner=one"]
        : ["/api/chats/one/input"],
    );
    client.clear();
  });
}

for (const delivery of ["steer", "queue"] as const) {
  test(`a manual retry keeps the ${delivery} choice and id`, async (t) => {
    const client = new QueryClient();
    t.after(() => client.clear());
    const sent: { id: string; delivery: string }[] = [];
    t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
      if (!url.endsWith("/input"))
        return Promise.resolve(Response.json({ rows: [] }));
      const body = init.body;
      if (typeof body !== "string") return assert.fail();
      sent.push(JSON.parse(body) as (typeof sent)[number]);
      if (sent.length === 1) return Promise.reject(new Error("lost reply"));
      const result = delivery === "steer" ? "sending" : "waiting";
      return Promise.resolve(Response.json({ result }));
    });
    const chat = plain(client, "running", true);
    assert.ok(chat.composer.enabled && chat.composer.canSteer);
    assert.equal(await chat.onSend("focus", [], delivery), false);
    assert.equal(await chat.onSend("focus", []), true);
    assert.equal(sent[0].delivery, delivery);
    assert.deepEqual(sent[1], sent[0]);
    assert.ok(sent[0].id);
    const rows = client.getQueryData<QueueRow[]>(["chat-queue", "one"]);
    assert.equal(rows?.length, delivery === "steer" ? 0 : 1);
  });
}

test("a sending receipt never creates a waiting row", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  t.mock.method(globalThis, "fetch", (url: string) =>
    Promise.resolve(
      Response.json(
        url.endsWith("/input") ? { result: "sending" } : { rows: [] },
      ),
    ),
  );
  const chat = plain(client, "running", true);
  assert.equal(await chat.onSend("focus", []), true);
  assert.deepEqual(client.getQueryData(["chat-queue", "one"]), []);
});

test("a running chat names the session agent in the model control", (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(modelKeys.session({ chatId: "one" }, "chat:one"), {
    model: "gpt-5.5",
    options: [],
    effort: null,
    busy: false,
    source: "cli",
  });
  const initial = plain(client, null);
  assert.ok(initial.composer.enabled);
  assert.equal(initial.composer.agentLabel, "Codex");
  assert.equal(initial.composer.canSteer, false);
  assert.equal(initial.model?.providers[0].label, "Codex");
  assert.equal(initial.model?.providers[0].icon, "codex");
  const chat = plain(client, "running", true);
  assert.equal(chat.model?.providers[0].label, "Codex");
  assert.equal(
    chat.model?.disabledReason,
    "Codex is working. Change the model after this turn.",
  );
});

test("a refused steer unlocks the draft without retrying", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const ids: string[] = [];
  const errors = t.mock.method(toast, "error", () => undefined);
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (!url.endsWith("/input"))
      return Promise.resolve(Response.json({ rows: [] }));
    const body = init.body;
    if (typeof body !== "string") return assert.fail();
    ids.push((JSON.parse(body) as { id: string }).id);
    return Promise.resolve(
      Response.json({ error: "steer-refused" }, { status: 409 }),
    );
  });
  const chat = plain(client, "running", true);
  assert.equal(await chat.onSend("focus", [], "steer"), false);
  assert.equal(errors.mock.callCount(), 0);
  assert.equal(ids.length, 1);
  assert.equal(await chat.onSend("edited", [], "steer"), false);
  assert.notEqual(ids[0], ids[1]);
});

test("a terminal has no queue even with cached owner rows", (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  client.setQueryData(["chat-queue", "owner"], [row]);
  function Probe() {
    assert.equal(useChatQueue("owner", undefined), undefined);
    return null;
  }
  renderToString(
    createElement(QueryClientProvider, { client }, createElement(Probe)),
  );
  const options = client
    .getQueryCache()
    .find({ queryKey: ["chat-queue", "owner"] })?.options;
  assert.ok(options && "enabled" in options && options.enabled === false);
});

test("an explicit spend cap refusal releases the lock and reports the cap", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  t.mock.method(toast, "error", () => undefined);
  t.mock.method(globalThis, "fetch", (url: string) =>
    Promise.resolve(
      url.endsWith("/input")
        ? Response.json({ error: "cap-reached" }, { status: 409 })
        : Response.json({ rows: [] }),
    ),
  );
  const chat = plain(client);
  assert.equal(await chat.onSend("check", []), false);
  assert.ok(chat.composer.enabled);
  assert.equal(chat.composer.wait?.(), undefined);
});

test("a refused Stop refreshes the queue and explains what was stopped", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const notes: string[] = [];
  t.mock.method(toast, "error", (text: string) => notes.push(text));
  t.mock.method(globalThis, "fetch", (url: string) =>
    Promise.resolve(
      url.endsWith("/interrupt")
        ? Response.json({ error: "session-changed" }, { status: 409 })
        : Response.json({ rows: [row] }),
    ),
  );
  await plain(client).stop?.onStop();
  assert.deepEqual(notes, ["This card changed session. Nothing was stopped."]);
  assert.deepEqual(client.getQueryData(["chat-queue", "one"]), [row]);
});

test("a refused card queue action does not assume a request is open", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const notes: string[] = [];
  t.mock.method(toast, "error", (text: string) => notes.push(text));
  t.mock.method(globalThis, "fetch", () =>
    Promise.resolve(Response.json({ rows: [] })),
  );
  const mutation = queueMutation(client, "card", "Codex", "s1");
  await mutation.refresh({
    ok: false,
    status: 409,
    error: "session-state-refused",
  });
  assert.deepEqual(notes, [
    "The session cannot take this message right now. Open its chat and try again when it is ready.",
  ]);
});

test("still storing keeps the original text, files and id locked for retry", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const bodies: string[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) => {
    if (!url.endsWith("/input"))
      return Promise.resolve(Response.json({ rows: [] }));
    const body = init.body;
    assert.ok(typeof body === "string");
    bodies.push(body);
    return Promise.resolve(
      Response.json({ error: "still-storing" }, { status: 409 }),
    );
  });
  const chat = plain(client);
  assert.equal(
    await chat.onSend("first", [{ name: "note.txt", data: "YQ==" }]),
    false,
  );
  assert.equal(await chat.onSend("other", []), false);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
});
