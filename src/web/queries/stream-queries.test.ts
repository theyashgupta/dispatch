import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { modelFailureCopy } from "../../shared/composer-model.js";
import { QueryClient } from "@tanstack/react-query";
import type { StreamStatus } from "../../shared/stream-session.js";
import {
  getSessionModel,
  getStreamStatus,
  postSessionModel,
  postMoveToChat,
  postStreamAnswer,
  postStreamInterrupt,
  postStreamRelease,
  setStreamTerminal,
} from "./stream-api.js";
import {
  canReadSessionModel,
  modelKeys,
  sessionModelQueryOptions,
  STREAM_POLL_MS,
  streamKeys,
  streamStatusQueryOptions,
} from "./stream-queries.js";

const realFetch = globalThis.fetch;
const calls: { url: string; init?: RequestInit }[] = [];

const STATUS: StreamStatus = {
  alive: true,
  turn: "running",
  queued: 1,
  requests: [],
  terminal: false,
  notice: null,
  unsent: null,
};

function serve(status: number, body?: unknown): void {
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    const href =
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    calls.push({ url: href, init });
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
      }),
    );
  };
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
});

test("the status key carries the card and the session, under the card's stream prefix", () => {
  assert.deepEqual(streamKeys.status("c1", "s1"), [
    "detail",
    "card",
    "c1",
    "stream",
    "s1",
  ]);
  assert.deepEqual(
    streamKeys.status("c1", "s1").slice(0, 4),
    streamKeys.card("c1"),
  );
  const options = streamStatusQueryOptions("c1", "s1");
  assert.equal(options.refetchInterval, STREAM_POLL_MS);
  assert.equal(STREAM_POLL_MS, 1_500);
});

test("the status query reads GET /api/sessions/:cardId/stream", async () => {
  serve(200, STATUS);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  assert.deepEqual(
    await client.fetchQuery(streamStatusQueryOptions("a/b", "s1")),
    STATUS,
  );
  assert.equal(calls[0]?.url, "/api/sessions/a%2Fb/stream");
  serve(404, { error: "no-live-session" });
  await assert.rejects(getStreamStatus("c1"), /getStreamStatus failed: 404/);
});

test("an answer posts the body to the request path and resolves 204 as ok", async () => {
  serve(204);
  assert.deepEqual(
    await postStreamAnswer("c1", "r/1", { choice: "deny", message: "no" }),
    { ok: true },
  );
  assert.equal(calls[0]?.url, "/api/sessions/c1/stream/requests/r%2F1");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(
    calls[0]?.init?.body,
    JSON.stringify({ choice: "deny", message: "no" }),
  );
});

test("a release posts to the release path of the request and resolves 404 as data", async () => {
  serve(204);
  assert.deepEqual(await postStreamRelease("c1", "hook:t1"), { ok: true });
  assert.equal(
    calls[0]?.url,
    "/api/sessions/c1/stream/requests/hook%3At1/release",
  );
  assert.equal(calls[0]?.init?.method, "POST");
  serve(404, { error: "unknown-request" });
  assert.deepEqual(await postStreamRelease("c1", "hook:t1"), {
    ok: false,
    status: 404,
    error: "unknown-request",
  });
});

test("a refused or unreachable action resolves as typed data", async () => {
  serve(404, { error: "unknown-request" });
  assert.deepEqual(
    await postStreamAnswer("c1", "r1", { choice: "allow_once" }),
    { ok: false, status: 404, error: "unknown-request" },
  );
  globalThis.fetch = () => Promise.reject(new TypeError("offline"));
  assert.deepEqual(await setStreamTerminal("c1", true), {
    ok: false,
    status: 0,
    error: null,
  });
});

test("interrupt reads the stopped flag and the text to give back", async () => {
  serve(200, { stopped: true, restoreText: "hello" });
  assert.deepEqual(await postStreamInterrupt("c1"), {
    ok: true,
    stopped: true,
    restoreText: "hello",
  });
  assert.equal(calls[0]?.url, "/api/sessions/c1/stream/interrupt");
  assert.equal(calls[0]?.init?.method, "POST");
  serve(200, { stopped: true, restoreText: "" });
  assert.deepEqual(await postStreamInterrupt("c1"), {
    ok: true,
    stopped: true,
    restoreText: "",
  });
  serve(200, { stopped: false, restoreText: null });
  assert.deepEqual(await postStreamInterrupt("c1"), {
    ok: true,
    stopped: false,
    restoreText: null,
  });
});

test("the terminal fork opens with POST and closes with DELETE", async () => {
  serve(204);
  assert.deepEqual(await setStreamTerminal("c1", true), { ok: true });
  assert.deepEqual(await setStreamTerminal("c1", false), { ok: true });
  assert.deepEqual(
    calls.map((c) => [c.url, c.init?.method]),
    [
      ["/api/sessions/c1/stream/terminal", "POST"],
      ["/api/sessions/c1/stream/terminal", "DELETE"],
    ],
  );
  assert.equal(calls[0]?.init?.body, undefined);
});

test("the model key carries the card and the session, apart from the stream key", () => {
  assert.deepEqual(modelKeys.session("c1", "s1"), [
    "detail",
    "card",
    "c1",
    "model",
    "s1",
  ]);
  assert.deepEqual(
    modelKeys.session("c1", "s1").slice(0, 4),
    modelKeys.card("c1"),
  );
  assert.notDeepEqual(modelKeys.card("c1"), streamKeys.card("c1"));
});

test("a new account on the session reads the model state again, a prefix refresh still reaches it", async () => {
  const state = (model: string) => ({
    model,
    effort: "high",
    options: [],
    source: "cli",
    busy: false,
  });
  const client = new QueryClient();
  serve(200, state("opus"));
  await client.fetchQuery(sessionModelQueryOptions("c1", "s1", "a1"));
  serve(200, { ...state("sonnet"), note: "opus is not on Team." });
  const moved = sessionModelQueryOptions("c1", "s1", "a2");
  assert.equal(client.getQueryData(moved.queryKey), undefined);
  assert.equal((await client.fetchQuery(moved)).note, "opus is not on Team.");
  assert.equal(calls.length, 2);
  assert.deepEqual(moved.queryKey.slice(0, 4), modelKeys.card("c1"));
  assert.deepEqual(
    sessionModelQueryOptions("c1", "s1").queryKey,
    modelKeys.session("c1", "s1"),
  );
});

test("a stopped card session reads its model state, a stopped review or chat does not", () => {
  const stopped = {
    activeSessionId: "s1",
    tmuxSession: "dsp-1",
    sessionLost: true,
  };
  assert.equal(canReadSessionModel(stopped, "c1"), true);
  assert.equal(canReadSessionModel(stopped, { reviewId: "r1" }), false);
  assert.equal(canReadSessionModel(stopped, { chatId: "x1" }), false);
  assert.equal(
    canReadSessionModel({ ...stopped, sessionLost: false }, { chatId: "x1" }),
    true,
  );
  assert.equal(
    canReadSessionModel({ activeSessionId: undefined }, "c1"),
    false,
  );
});

test("the model query polls only while the session is busy", () => {
  const interval = sessionModelQueryOptions("c1", "s1").refetchInterval;
  assert.equal(typeof interval, "function");
  const at = (busy: boolean) =>
    (interval as (q: unknown) => number | false)({
      state: { data: { busy } },
    });
  assert.equal(at(true), STREAM_POLL_MS);
  assert.equal(at(false), false);
});

test("the model query reads GET /api/sessions/:cardId/model", async () => {
  const state = {
    model: "opus",
    effort: "high",
    options: [],
    source: "cli",
    busy: false,
  };
  serve(200, state);
  const client = new QueryClient();
  assert.deepEqual(
    await client.fetchQuery(sessionModelQueryOptions("a/b", "s1")),
    state,
  );
  assert.equal(calls[0]?.url, "/api/sessions/a%2Fb/model");
  serve(409, { error: "no-live-session" });
  await assert.rejects(getSessionModel("c1"), /getSessionModel failed: 409/);
});

test("a model choice posts the body and reads the result", async () => {
  serve(200, { result: "sent" });
  assert.deepEqual(await postSessionModel("c1", { effort: "high" }), {
    ok: true,
    result: "sent",
  });
  assert.equal(calls[0]?.url, "/api/sessions/c1/model");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ effort: "high" }));
});

test("a refused model choice resolves as typed data", async () => {
  serve(409, { error: "turn-running" });
  assert.deepEqual(await postSessionModel("c1", { model: "opus" }), {
    ok: false,
    status: 409,
    error: "turn-running",
  });
  globalThis.fetch = () => Promise.reject(new TypeError("offline"));
  assert.deepEqual(await postSessionModel("c1", { model: "opus" }), {
    ok: false,
    status: 0,
    error: null,
  });
});

test("move to chat posts whenIdle and reads 204 as moved and 202 as queued", async () => {
  serve(204);
  assert.deepEqual(await postMoveToChat("a/b", false), {
    ok: true,
    queued: false,
  });
  assert.equal(calls[0]?.url, "/api/sessions/a%2Fb/move-to-chat");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ whenIdle: false }));
  serve(202, { queued: true });
  assert.deepEqual(await postMoveToChat("c1", true), {
    ok: true,
    queued: true,
  });
  assert.equal(calls[1]?.init?.body, JSON.stringify({ whenIdle: true }));
  serve(409, { error: "move-turn-running" });
  assert.deepEqual(await postMoveToChat("c1", false), {
    ok: false,
    status: 409,
    error: "move-turn-running",
  });
});

test("a review chat polls its status and reads its model under /api/pr-reviews, keyed outside pr-reviews", async () => {
  const owner = { reviewId: "acme__api__12" };
  assert.deepEqual(streamKeys.status(owner, "review:acme__api__12"), [
    "pr-review-chat",
    "acme__api__12",
    "stream",
    "review:acme__api__12",
  ]);
  assert.deepEqual(modelKeys.card(owner), [
    "pr-review-chat",
    "acme__api__12",
    "model",
  ]);
  serve(200, STATUS);
  await getStreamStatus(owner);
  assert.equal(calls[0]?.url, "/api/pr-reviews/acme__api__12/stream");
  serve(200, { stopped: true, restoreText: null });
  assert.deepEqual(await postStreamInterrupt(owner), {
    ok: true,
    stopped: true,
    restoreText: null,
  });
  assert.equal(calls[1]?.url, "/api/pr-reviews/acme__api__12/stream/interrupt");
  serve(204);
  await postStreamAnswer(owner, "req-1", { choice: "allow_once" });
  assert.equal(
    calls[2]?.url,
    "/api/pr-reviews/acme__api__12/stream/requests/req-1",
  );
  serve(200, { result: "applied" });
  await postSessionModel(owner, { effort: "low" });
  assert.equal(calls[3]?.url, "/api/pr-reviews/acme__api__12/model");
  serve(200, {
    model: null,
    effort: null,
    options: [],
    source: "settings",
    busy: false,
  });
  await getSessionModel(owner);
  assert.equal(calls[4]?.url, "/api/pr-reviews/acme__api__12/model");
});

test("a chat polls its status, answers and reads its model under /api/chats, keyed outside chats", async () => {
  const owner = { chatId: "c1" };
  assert.deepEqual(streamKeys.status(owner, "chat:c1"), [
    "chat-session",
    "c1",
    "stream",
    "chat:c1",
  ]);
  serve(200, STATUS);
  await getStreamStatus(owner);
  assert.equal(calls[0]?.url, "/api/chats/c1/stream");
  serve(204);
  await postStreamAnswer(owner, "req-1", { choice: "allow_once" });
  assert.equal(calls[1]?.url, "/api/chats/c1/stream/requests/req-1");
  serve(200, { stopped: true, restoreText: null });
  await postStreamInterrupt(owner);
  assert.equal(calls[2]?.url, "/api/chats/c1/stream/interrupt");
  serve(200, { result: "applied" });
  await postSessionModel(owner, { effort: "low" });
  assert.equal(calls[3]?.url, "/api/chats/c1/model");
});

test("a busy review shows the server message for model and effort picks", async () => {
  const owner = { reviewId: "acme__api__12" };
  const message = "The review is starting. Try again in a moment.";
  for (const choice of [{ model: "opus" }, { effort: "low" }] as const) {
    serve(409, { error: "session-busy", message });
    const result = await postSessionModel(owner, choice);
    assert.ok(!result.ok);
    assert.equal(modelFailureCopy(result), message);
    assert.equal(
      modelFailureCopy({ ...result, error: "invalid-model" }),
      "This model or effort is not available.",
    );
    serve(409, { error: "session-busy" });
    const fallback = await postSessionModel(owner, choice);
    assert.ok(!fallback.ok);
    assert.equal(
      modelFailureCopy(fallback),
      "Couldn't change the model. Try again.",
    );
  }
});

test("status from another session cannot replace the cached turn", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const options = streamStatusQueryOptions("card", "a");
  client.setQueryData(options.queryKey, STATUS);
  serve(200, { ...STATUS, sessionId: "b" });
  await assert.rejects(client.fetchQuery(options), /session-changed/);
  assert.deepEqual(client.getQueryData(options.queryKey), STATUS);
});

for (const action of ["answer", "model"]) {
  test(action + " names the session only for cards", async () => {
    serve(200, { result: "applied" });
    for (const owner of ["card", { chatId: "chat" }, { reviewId: "review" }]) {
      if (action === "answer")
        await postStreamAnswer(owner, "r", { choice: "deny" }, "a");
      else await postSessionModel(owner, { effort: "low" }, "a");
      const body = calls.at(-1)?.init?.body;
      assert.ok(typeof body === "string");
      assert.deepEqual(JSON.parse(body), {
        ...(action === "answer" ? { choice: "deny" } : { effort: "low" }),
        ...(typeof owner === "string" ? { sessionId: "a" } : {}),
      });
    }
  });
}

test("force targets the same session and run on all three interrupt routes", async () => {
  serve(200, { stopped: true, restoreText: null });
  for (const owner of ["card", { chatId: "one" }, { reviewId: "two" }]) {
    await postStreamInterrupt(owner, "session", undefined, "run");
    const body = calls.at(-1)?.init?.body;
    assert.equal(typeof body, "string");
    assert.deepEqual(typeof body === "string" && JSON.parse(body), {
      sessionId: "session",
      force: true,
      runId: "run",
    });
  }
});

test("a second tab settles from its next poll after force", async () => {
  const options = streamStatusQueryOptions("card", "session");
  const second = new QueryClient();
  second.setQueryData(options.queryKey, STATUS);
  serve(200, { stopped: true, restoreText: null });
  await postStreamInterrupt("card", "session", undefined, "run");
  serve(200, { ...STATUS, alive: false, turn: "idle" });
  assert.equal(
    (await second.fetchQuery({ ...options, staleTime: 0 })).turn,
    "idle",
  );
  second.clear();
});
