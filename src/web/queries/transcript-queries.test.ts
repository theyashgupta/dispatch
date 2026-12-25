import assert from "node:assert/strict";
import { afterEach, test, type TestContext } from "node:test";
import { sendFailureCopy } from "../../shared/composer-state.js";
import { InfiniteQueryObserver, QueryClient } from "@tanstack/react-query";
import type {
  ChatEvent,
  TranscriptPage,
} from "../../shared/transcript-events.js";
import {
  getTranscriptPage,
  postSessionInput,
  transcriptStreamUrl,
} from "./transcript-api.js";
import {
  connectTranscriptStream,
  transcriptKeys,
  transcriptActivityKey,
  transcriptQueryOptions,
  transcriptStreamTiming,
} from "./transcript-queries.js";

const realFetch = globalThis.fetch;
const calls: { url: string; init?: RequestInit }[] = [];
const FORMAT = { unknownCount: 0 };

function event(seq: number): ChatEvent {
  return { id: `e${seq}`, seq, type: "user", text: `m${seq}` };
}

function page(
  seqs: number[],
  hasOlder: boolean,
  generation = "g1",
  rev = 4,
): TranscriptPage {
  return {
    found: true,
    sessionId: "claude-1",
    generation,
    rev,
    events: seqs.map(event),
    hasOlder,
    format: FORMAT,
  };
}

function serve(route: (url: string) => [number, unknown]): void {
  globalThis.fetch = (url: string | URL | Request, init?: RequestInit) => {
    const href =
      typeof url === "string" ? url : url instanceof URL ? url.href : url.url;
    calls.push({ url: href, init });
    const [status, body] = route(href);
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  };
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !done(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(done());
}

function newClient(): QueryClient {
  return new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
}

class FakeSource {
  static all: FakeSource[] = [];
  listeners = new Map<string, (event: MessageEvent) => void>();
  closed = false;
  constructor(public url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(data) } as MessageEvent);
  }
}

afterEach(() => {
  globalThis.fetch = realFetch;
  calls.length = 0;
  FakeSource.all = [];
});

test("the transcript key carries the card and the active session", () => {
  assert.deepEqual(transcriptKeys.pages("c1", "s1"), [
    "detail",
    "card",
    "c1",
    "transcript",
    "s1",
  ]);
  assert.notDeepEqual(
    transcriptQueryOptions("c1", "s1").queryKey,
    transcriptQueryOptions("c1", "s2").queryKey,
  );
});

test("older pages load with before set to the oldest loaded seq", async () => {
  serve((url) =>
    url.includes("before=10")
      ? [200, page([5, 9], false)]
      : [200, page([10, 11], true)],
  );
  const client = newClient();
  const observer = new InfiniteQueryObserver(
    client,
    transcriptQueryOptions("a/b", "s1"),
  );
  const unsubscribe = observer.subscribe(() => {});
  await client.fetchInfiniteQuery(transcriptQueryOptions("a/b", "s1"));
  assert.equal(calls[0]?.url, "/api/sessions/a%2Fb/transcript");
  const result = await observer.fetchNextPage();
  assert.equal(calls[1]?.url, "/api/sessions/a%2Fb/transcript?before=10");
  assert.equal(result.hasNextPage, false);
  assert.deepEqual(
    result.data?.pages.map((p) => p.events[0]?.seq),
    [10, 5],
  );
  unsubscribe();
});

test("a refetch rebuilds every loaded page from the newest one", async () => {
  serve((url) =>
    url.includes("before=10")
      ? [200, page([5, 9], false)]
      : [200, page([10, 11], true)],
  );
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  const observer = new InfiniteQueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  await client.fetchInfiniteQuery(options);
  await observer.fetchNextPage();
  calls.length = 0;
  await client.invalidateQueries({ queryKey: options.queryKey });
  assert.deepEqual(
    calls.map((c) => c.url),
    ["/api/sessions/c1/transcript", "/api/sessions/c1/transcript?before=10"],
  );
  unsubscribe();
});

test("getTranscriptPage throws on a failure status", async () => {
  serve(() => [404, { error: "unknown-card" }]);
  await assert.rejects(
    getTranscriptPage("c1"),
    /getTranscriptPage failed: 404/,
  );
});

test("the stream opens from the cached cursor and merges deltas", () => {
  const client = newClient();
  const key = transcriptKeys.pages("c1", "s1");
  client.setQueryData(key, {
    pages: [page([1, 2], false, "g 1", 7)],
    pageParams: [undefined],
  });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  const source = FakeSource.all[0];
  assert.equal(source?.url, transcriptStreamUrl("c1", "g 1", 7));
  assert.equal(
    source?.url,
    "/api/sessions/c1/transcript/stream?generation=g%201&since=7",
  );
  source.emit("delta", {
    generation: "g 1",
    rev: 8,
    events: [event(3)],
    format: FORMAT,
  });
  const data = client.getQueryData<{ pages: TranscriptPage[] }>(key);
  assert.deepEqual(
    data?.pages[0].events.map((e) => e.seq),
    [1, 2, 3],
  );
  assert.equal(data?.pages[0].rev, 8);
  assert.equal(
    client.getQueryData<{ liveDelta: boolean }>(key)?.liveDelta,
    true,
  );
  source.emit("delta", {
    generation: "g 1",
    rev: 9,
    events: [event(4)],
    format: FORMAT,
    replay: true,
  });
  assert.equal(
    client.getQueryData<{ liveDelta: boolean }>(key)?.liveDelta,
    false,
  );
  dispose();
  assert.equal(source.closed, true);
});

test("a reset frame refetches and reopens from the new generation", async () => {
  serve(() => [200, page([1], false, "g2", 1)]);
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const observer = new InfiniteQueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  FakeSource.all[0].emit("reset", {});
  assert.equal(FakeSource.all[0].closed, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await client.getQueryCache().find({ queryKey: options.queryKey })?.promise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(FakeSource.all.length, 2);
  assert.match(FakeSource.all[1].url, /generation=g2&since=1$/);
  dispose();
  unsubscribe();
});

test("a reset whose refetch fails retries and reopens once the refetch succeeds", async () => {
  let fail = true;
  serve(() =>
    fail ? [500, { error: "boom" }] : [200, page([1], false, "g2", 1)],
  );
  transcriptStreamTiming.resetRetryMs = 20;
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const observer = new InfiniteQueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  try {
    FakeSource.all[0].emit("reset", {});
    await until(
      () => client.getQueryState(options.queryKey)?.status === "error",
    );
    assert.equal(FakeSource.all.length, 1);
    fail = false;
    await until(() => FakeSource.all.length === 2);
    assert.match(FakeSource.all[1].url, /generation=g2&since=1$/);
  } finally {
    transcriptStreamTiming.resetRetryMs = 5_000;
    dispose();
    unsubscribe();
  }
});

test("a delta of another generation is treated as a reset", async () => {
  serve(() => [500, {}]);
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const observer = new InfiniteQueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  FakeSource.all[0].emit("delta", {
    generation: "g9",
    rev: 1,
    events: [event(5)],
    format: FORMAT,
  });
  assert.equal(FakeSource.all[0].closed, true);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(calls.length, 1);
  assert.equal(
    FakeSource.all.length,
    1,
    "a failed refetch leaves the stream closed",
  );
  dispose();
  unsubscribe();
});

test("an end frame closes the stream without reopening it", async () => {
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  FakeSource.all[0].emit("end", 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(FakeSource.all[0].closed, true);
  assert.equal(FakeSource.all.length, 1);
  dispose();
});

test("no stream opens before the first page is cached", () => {
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: newClient(),
    eventSource: FakeSource,
  });
  assert.equal(FakeSource.all.length, 0);
  dispose();
});

test("postSessionInput posts the text and resolves the send result", async () => {
  serve(() => [200, { result: "unconfirmed" }]);
  assert.deepEqual(await postSessionInput("a/b", "hello"), {
    ok: true,
    result: "unconfirmed",
  });
  assert.equal(calls[0]?.url, "/api/sessions/a%2Fb/input");
  assert.equal(calls[0]?.init?.method, "POST");
  assert.equal(calls[0]?.init?.body, JSON.stringify({ text: "hello" }));
});

test("postSessionInput sends the attachments with the text", async () => {
  serve(() => [200, { result: "confirmed" }]);
  const attachments = [{ name: "a.png", data: "iVBO" }];
  assert.deepEqual(await postSessionInput("c1", "", attachments), {
    ok: true,
    result: "confirmed",
  });
  assert.equal(calls[0]?.init?.body, JSON.stringify({ text: "", attachments }));
  serve(() => [
    400,
    { error: "invalid-attachment", reason: "type", file: "a.png" },
  ]);
  assert.deepEqual(await postSessionInput("c1", "", attachments), {
    ok: false,
    status: 400,
    error: "invalid-attachment",
    file: "a.png",
    reason: "type",
  });
});

test("postSessionInput passes a queued result through", async () => {
  serve(() => [200, { result: "queued" }]);
  assert.deepEqual(await postSessionInput("c1", "next"), {
    ok: true,
    result: "queued",
  });
});

test("postSessionInput resolves a refusal as typed data", async () => {
  serve(() => [
    409,
    { error: "session-state-refused", reason: "session is paused" },
  ]);
  assert.deepEqual(await postSessionInput("c1", "x"), {
    ok: false,
    status: 409,
    error: "session-state-refused",
    reason: "session is paused",
  });
  serve(() => [409, { error: "session-busy" }]);
  assert.deepEqual(await postSessionInput("c1", "x"), {
    ok: false,
    status: 409,
    error: "session-busy",
    reason: null,
  });
  globalThis.fetch = () => Promise.reject(new TypeError("offline"));
  assert.deepEqual(await postSessionInput("c1", "x"), {
    ok: false,
    status: 0,
    error: null,
    reason: null,
  });
});

test("a delta merged during a page fetch is replayed by reopening from the restored rev", async () => {
  let release: (response: Response) => void = () => {};
  globalThis.fetch = (url: string | URL | Request) => {
    calls.push({
      url: url instanceof Request ? url.url : url.toString(),
    });
    return new Promise<Response>((resolve) => {
      release = resolve;
    });
  };
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([10, 11], true, "g1", 3)],
    pageParams: [undefined],
  });
  const observer = new InfiniteQueryObserver(client, options);
  const unsubscribe = observer.subscribe(() => {});
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  const older = observer.fetchNextPage();
  FakeSource.all[0].emit("delta", {
    generation: "g1",
    rev: 4,
    events: [event(12)],
    format: FORMAT,
  });
  release(new Response(JSON.stringify(page([5, 9], false, "g1", 4))));
  const result = await older;
  assert.deepEqual(
    result.data?.pages[0].events.map((e) => e.seq),
    [10, 11],
    "the settled fetch wrote the pages it read at its start",
  );
  assert.equal(FakeSource.all[0].closed, true);
  assert.equal(FakeSource.all.length, 2);
  assert.match(FakeSource.all[1].url, /generation=g1&since=3$/);
  dispose();
  unsubscribe();
});

test("a delta with no fetch in flight keeps the stream open", () => {
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  FakeSource.all[0].emit("delta", {
    generation: "g1",
    rev: 4,
    events: [event(2)],
    format: FORMAT,
  });
  assert.equal(FakeSource.all.length, 1);
  assert.equal(FakeSource.all[0].closed, false);
  dispose();
});

test("a review chat reads its transcript, streams and sends under /api/pr-reviews, keyed outside pr-reviews", async () => {
  const owner = { reviewId: "acme__api__12" };
  assert.deepEqual(transcriptKeys.pages(owner, "review:acme__api__12"), [
    "pr-review-chat",
    "acme__api__12",
    "transcript",
    "review:acme__api__12",
  ]);
  assert.equal(
    transcriptStreamUrl(owner, "g1", 4),
    "/api/pr-reviews/acme__api__12/transcript/stream?generation=g1&since=4",
  );
  serve(() => [200, page([1], false)]);
  await getTranscriptPage(owner, 7);
  assert.equal(
    calls[0]?.url,
    "/api/pr-reviews/acme__api__12/transcript?before=7",
  );

  serve(() => [
    409,
    { error: "cap-reached", message: "This run reached its $3.00 spend cap." },
  ]);
  assert.deepEqual(await postSessionInput(owner, "x"), {
    ok: false,
    status: 409,
    error: "cap-reached",
    reason: null,
    message: "This run reached its $3.00 spend cap.",
  });
  assert.equal(calls[1]?.url, "/api/pr-reviews/acme__api__12/input");
});

test("a chat reads its transcript, streams and sends under /api/chats, keyed outside chats", async () => {
  const owner = { chatId: "c 1" };
  assert.deepEqual(transcriptKeys.pages(owner, "chat:c 1"), [
    "chat-session",
    "c 1",
    "transcript",
    "chat:c 1",
  ]);
  assert.equal(
    transcriptStreamUrl(owner, "g1", 4),
    "/api/chats/c%201/transcript/stream?generation=g1&since=4",
  );
  serve(() => [200, page([1], false)]);
  await getTranscriptPage(owner);
  assert.equal(calls[0]?.url, "/api/chats/c%201/transcript");
  serve(() => [409, { error: "memory-pressure", reason: "low memory" }]);
  assert.deepEqual(await postSessionInput(owner, "x"), {
    ok: false,
    status: 409,
    error: "memory-pressure",
    reason: "low memory",
  });
  assert.equal(calls[1]?.url, "/api/chats/c%201/input");
});

test("an activity frame is cached, and a reset, end or dispose clears it", () => {
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  client.setQueryData(options.queryKey, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  const key = transcriptActivityKey("c1", "s1");
  const frame = {
    at: "2026-01-01T00:00:00.000Z",
    items: [{ kind: "status", label: "Effecting" }],
  };
  FakeSource.all[0].emit("activity", frame);
  assert.deepEqual(client.getQueryData(key), frame);
  FakeSource.all[0].emit("end", 1);
  assert.equal(client.getQueryData(key), null);
  FakeSource.all[0].emit("activity", frame);
  dispose();
  assert.equal(client.getQueryData(key), null);
});

test("a send that cannot resume keeps the server text", async () => {
  serve(() => [
    409,
    { error: "resume-refused", reason: "resume-failed", text: "Still parked." },
  ]);
  assert.deepEqual(await postSessionInput("c", "hello"), {
    ok: false,
    status: 409,
    error: "resume-refused",
    reason: "resume-failed",
    message: "Still parked.",
  });
});

test("chat updates one assistant item without advancing the transcript cursor", () => {
  const client = newClient();
  const key = transcriptKeys.pages("c1", "s1");
  client.setQueryData(key, {
    pages: [page([1], false, "g1", 3)],
    pageParams: [undefined],
  });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  const source = FakeSource.all[0];
  const current = () =>
    client.getQueryData<{ pages: TranscriptPage[] }>(key)!.pages[0];
  const chat = {
    type: "assistant",
    id: "live",
    seq: 2,
    text: "Hello",
    partial: true,
  };
  source.emit("chat", chat);
  assert.deepEqual(current().events, [event(1), chat]);
  source.emit("chat", { ...chat, text: "Hello world", extra: "ignored" });
  for (const data of [
    null,
    { ...chat, type: "future" },
    { ...chat, text: 0 },
    { ...chat, partial: "unknown" },
  ])
    source.emit("chat", data);
  assert.deepEqual(current().events, [
    event(1),
    { ...chat, text: "Hello world" },
  ]);
  assert.equal(current().rev, 3);
  const final = {
    type: "assistant",
    id: "file",
    seq: 2,
    text: "Hello  world!",
  };
  source.emit("delta", {
    generation: "g1",
    rev: 4,
    format: FORMAT,
    events: [final],
  });
  source.emit("chat", { ...chat, text: "Hello world" });
  assert.deepEqual(current().events, [event(1), final]);
  source.emit("chat", { ...chat, id: "second", text: "Another" });
  source.emit("chat", { ...chat, id: "second", text: "" });
  assert.deepEqual(current().events, [event(1), final]);
  dispose();
});

test("a refetch after stop keeps a partial answer until the transcript contains it", async () => {
  const client = newClient();
  const options = transcriptQueryOptions("c1", "s1");
  const initial = page([1], false);
  client.setQueryData(options.queryKey, {
    pages: [initial],
    pageParams: [undefined],
  });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  FakeSource.all[0].emit("chat", {
    type: "assistant",
    partial: true,
    id: "live",
    seq: 0,
    text: "Stopped",
  });
  dispose();
  serve(() => [200, initial]);
  const refetch = () => client.fetchInfiniteQuery({ ...options, staleTime: 0 });
  assert.equal((await refetch()).pages[0].events.at(-1)?.id, "live");
  const saved = {
    type: "assistant",
    seq: 2,
    id: "saved",
    text: "Stopped here",
  };
  serve(() => [200, { ...initial, events: [event(1), saved] }]);
  assert.deepEqual((await refetch()).pages[0].events, [event(1), saved]);
});

test("a connection keeps only the announced live id and a restart keeps none", () => {
  const client = newClient();
  const key = transcriptKeys.pages("c1", "s1");
  const head = page([1], false);
  head.events.push(
    ...["stale", "live"].map((id, i) => ({
      type: "assistant" as const,
      id,
      seq: i + 2,
      text: id,
      partial: true,
    })),
  );
  client.setQueryData(key, { pages: [head], pageParams: [undefined] });
  const dispose = connectTranscriptStream({
    cardId: "c1",
    sessionId: "s1",
    queryClient: client,
    eventSource: FakeSource,
  });
  const ids = () =>
    client
      .getQueryData<{ pages: TranscriptPage[] }>(key)!
      .pages[0].events.map((e) => e.id);
  FakeSource.all[0].emit("chat-live", "live");
  assert.deepEqual(ids(), ["e1", "live"]);
  FakeSource.all[0].emit("chat-live", null);
  assert.deepEqual(ids(), ["e1"]);
  dispose();
});

test("a busy review shows the server message for a refused send", async () => {
  const owner = { reviewId: "acme__api__12" };
  const message = "The review is starting. Try again in a moment.";
  serve(() => [409, { error: "session-busy", message }]);
  const result = await postSessionInput(owner, "check again");
  assert.ok(!result.ok);
  assert.equal(sendFailureCopy(result), message);
  assert.equal(
    sendFailureCopy({ ...result, error: "no-live-session" }),
    "This session has no live terminal.",
  );
  serve(() => [409, { error: "session-busy" }]);
  const fallback = await postSessionInput(owner, "check again");
  assert.ok(!fallback.ok);
  assert.equal(
    sendFailureCopy(fallback),
    "Another message is still being typed. Try again in a moment.",
  );
});

function fakeUpload(t: TestContext) {
  const original = globalThis.XMLHttpRequest;
  t.after(() => {
    if (original) globalThis.XMLHttpRequest = original;
    else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
  });
  class Request extends EventTarget {
    upload = new EventTarget();
    timeout = 0;
    url = "";
    status = 200;
    statusText = "";
    responseText = "";
    body?: File;
    open(method: string, url: string) {
      assert.equal(method, "POST");
      this.url = url;
    }
    setRequestHeader(key: string, value: string) {
      assert.deepEqual(
        [key, value],
        ["Content-Type", "application/octet-stream"],
      );
    }
    getResponseHeader() {
      return null;
    }
    send(file: File) {
      this.body = file;
    }
    abort() {
      this.dispatchEvent(new Event("abort"));
    }
    finish(status: number, body: unknown) {
      this.status = status;
      this.responseText = JSON.stringify(body);
      this.dispatchEvent(new Event("load"));
    }
  }
  const requests: Request[] = [];
  Object.assign(globalThis, {
    XMLHttpRequest: class extends Request {
      constructor() {
        super();
        requests.push(this);
      }
    },
  });
  return (index = requests.length - 1) => requests[index];
}

test("G2 concurrent uploads can be answered in reverse order", async (t) => {
  const xhr = fakeUpload(t);
  const { uploadAttachment } = await import("./transcript-api.js");
  const signal = new AbortController().signal;
  const a = uploadAttachment(new File(["a"], "one"), signal);
  const b = uploadAttachment(new File(["b"], "two"), signal);
  xhr(1).finish(200, { uploadId: "second", kind: "text" });
  xhr(0).finish(200, { uploadId: "first", kind: "text" });
  assert.deepEqual(
    (await Promise.all([a, b])).map((item) => item.uploadId),
    ["first", "second"],
  );
});

test("F2 progress extends the stall deadline and abort cancels the request", async (t) => {
  const { uploadAttachment } = await import("./transcript-api.js");
  const xhr = fakeUpload(t);
  let now = 12;
  t.mock.method(performance, "now", () => now);
  const controller = new AbortController();
  const pending = uploadAttachment(
    new File(["data"], "one"),
    controller.signal,
  );
  assert.equal(xhr().timeout, 300000);
  now += 250000;
  xhr().upload.dispatchEvent(new Event("progress"));
  assert.equal(xhr().timeout, 550000);
  controller.abort();
  await assert.rejects(pending, /interrupted/i);
  const stalled = uploadAttachment(
    new File(["x"], "two"),
    new AbortController().signal,
  );
  xhr().dispatchEvent(new Event("timeout"));
  await assert.rejects(stalled, /interrupted/i);
  const success = uploadAttachment(
    new File(["x"], "three"),
    new AbortController().signal,
  );
  xhr().finish(200, {
    name: "three",
    size: 1,
    kind: "text",
    mime: "text/plain",
    uploadId: "ok",
  });
  assert.equal((await success).uploadId, "ok");
});

test("upload sends raw bytes without a session and handles server failures", async (t) => {
  const xhr = fakeUpload(t);
  const { uploadAttachment } = await import("./transcript-api.js");
  const file = new File(["data"], "one & two");
  for (const code of [413, 500]) {
    const pending = uploadAttachment(file, new AbortController().signal);
    xhr().finish(code, {});
    await assert.rejects(pending);
    assert.equal(xhr().url, "/api/chat-uploads?name=one%20%26%20two");
    assert.equal(xhr().body, file);
  }
});

test("only the unavailable upload needs another transfer", async () => {
  const { uploadReference, uploadExpired, attachmentDraft } =
    await import("../../shared/session-attachments.js");
  const files = ["here", "gone"].map((uploadId) =>
    uploadReference(
      { name: "same.gif", uploadId, kind: "image", mime: "image/gif", size: 6 },
      "blob:" + uploadId,
    ),
  );
  assert.equal(attachmentDraft(files).previews["pending-0"], "blob:here");
  serve(() => [400, { error: "invalid-attachment", expiredUploadId: "gone" }]);
  await postSessionInput("one", "", files);
  assert.deepEqual(files.map(uploadExpired), [false, true]);
});

test("S5 a full staging folder gives the user a next step", async (t) => {
  const { uploadAttachment } = await import("./transcript-api.js");
  const xhr = fakeUpload(t);
  const pending = uploadAttachment(
    new File(["x"], "one"),
    new AbortController().signal,
  );
  xhr().finish(409, { error: "upload-storage-full" });
  await assert.rejects(pending, /24 hours/);
});
