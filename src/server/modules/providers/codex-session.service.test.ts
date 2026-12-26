import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import test, { after } from "node:test";
import type {
  CodexCallbacks,
  OpenInput,
  TurnEvent,
  TurnOptions,
} from "./types/index.js";
import { turnConformance } from "../../test-support/turn-conformance.js";

const dir = mkdtempSync(".cx-session-");
process.env.DISPATCH_DIR = join(process.cwd(), dir);
after(() => rmSync(dir, { recursive: true, force: true }));
const { createCodexProvider } = await import("./codex-provider.service.js");
const { fakeCodex } =
  await import("../../test-support/fake-codex-app-server.js");
const { failure, policy, rpcFailure } = await import("./utils/index.js");
const { ValidationError, ConflictError, NotFoundError } =
  await import("../../shared/errors/index.js");
const turn: TurnOptions = { model: "m", effort: "low", permissionPolicy: [] };
const input: OpenInput = {
  sessionId: "dispatch",
  cwd: ".",
  turn: () => turn,
  lookup: () => undefined,
};
function server(socketPath = "") {
  const stops: string[] = [];
  return {
    stops,
    start: () => Promise.resolve({ socketPath }),
    stop: (key: string) => {
      stops.push(key);
      return Promise.resolve();
    },
  };
}

async function memory(
  onEvent: (e: TurnEvent) => void,
  options: {
    cardRepos?: string[];
    fail?: boolean;
    steerError?: string;
    hold?: Promise<void>;
    startError?: Error;
    resume?: boolean;
    staleError?: Error;
    retryHold?: Promise<void>;
    history?: (cursor?: string) => {
      data: { id: string }[];
      nextCursor: string | null;
    };
  } = {},
) {
  const threadId = randomUUID();
  const host = server();
  let callbacks: CodexCallbacks = {};
  const threads: unknown[][] = [];
  const current = { ...turn };
  const reply = { thread: { id: threadId }, model: "thread-default" };
  const interrupts: string[] = [];
  const reverted: string[] = [];
  const calls: unknown[][] = [];
  const models: unknown[] = [];
  const exits: unknown[] = [];
  let id = randomUUID();
  let interrupted = false;
  const provider = createCodexProvider({
    server: host,
    client: (_, events) => {
      callbacks = events;
      return {
        connect: () => Promise.resolve(),
        close: () => {},
        startThread: (...args) => {
          threads.push(args);
          return Promise.resolve(reply);
        },
        resumeThread: () => Promise.resolve(reply),
        listTurns: (_, cursor) =>
          Promise.resolve(
            options.history?.(cursor) ?? {
              data: options.staleError
                ? [{ id: "old", status: "inProgress", items: [] }]
                : [],
              nextCursor: null,
            },
          ),
        revertThread: (_, before) => {
          reverted.push(before);
          return Promise.resolve({});
        },
        async startTurn(...args) {
          calls.push(args);
          id = randomUUID();
          interrupted = false;
          await (calls.length === 1 ? options.hold : options.retryHold);
          if (calls.length === 1 && options.startError)
            throw options.startError;
          const result = { turn: { id } };
          callbacks.onReply?.("turn/start", result, threadId);
          return result;
        },
        steerTurn: () => {
          if (options.steerError === "timeout")
            return Promise.reject(failure("transport", "timeout", "Timeout"));
          if (options.steerError)
            return Promise.reject(
              rpcFailure({ code: -32600, message: options.steerError }),
            );
          return Promise.resolve({ turnId: id });
        },
        interruptTurn: (_, key) => {
          interrupts.push(key);
          if (key === "old" && options.staleError)
            return Promise.reject(options.staleError);
          interrupted = true;
          return options.fail
            ? Promise.reject(new Error("interrupt failed"))
            : Promise.resolve({});
        },
        answer: () => assert.fail("unexpected answer"),
      };
    },
  });
  const session = await provider.open({
    ...input,
    cardRepos: options.cardRepos,
    nativeId: options.resume ? threadId : undefined,
    turn: () => current,
    onEvent(event) {
      if (event.type === "session" && event.model !== undefined)
        current.model = event.model;
      onEvent(event);
    },
    onModel: (...args) => models.push(args),
    onExit: (e) => exits.push(e),
  });
  function notify(method: string, params: Record<string, unknown>) {
    callbacks.onNotification?.({
      method,
      params: { threadId, turnId: id, ...params },
    });
  }
  function end(status: string, code = "failure") {
    notify("turn/completed", {
      turn: { id, status, error: { codexErrorInfo: code, message: "failed" } },
    });
  }
  function exit() {
    callbacks.onFailure?.(failure("transport", "lost", "Socket lost."));
    return session.close();
  }
  return {
    sessionId: input.sessionId,
    session,
    turn,
    host,
    threads,
    calls,
    models,
    interrupts,
    reverted,
    exits,
    partial: (text: string) =>
      notify("item/completed", {
        item: { type: "agentMessage", id: "a", text },
      }),
    ok: () => end("completed"),
    error: (code?: string) => end(interrupted ? "interrupted" : "failed", code),
    limit: () =>
      notify("account/rateLimits/updated", {
        rateLimits: { rateLimitReachedType: "rate_limit_reached" },
      }),
    start: () => notify("turn/started", { turn: { id } }),
    exit,
    spawnError: exit,
  };
}
turnConformance("codex", "sessionBudgetExceeded", memory, true);

for (const resume of [false, true]) {
  void test(
    resume
      ? "resume keeps the chosen model"
      : "new thread keeps the chosen model",
    async () => {
      const events: TurnEvent[] = [];
      const d = await memory((e) => events.push(e), { resume });
      assert.deepEqual(d.threads, resume ? [] : [[".", "m"]]);
      const initial = events[0];
      assert.ok(initial.type === "session");
      assert.equal(initial.model, "m");
      await d.session.send("first", { ...turn, model: null });
      assert.equal(d.calls[0][4], "m");
      await d.session.close();
    },
  );
}

void test("a stale turn can finish before the interrupt", async () => {
  const events: TurnEvent[] = [];
  const d = await memory((e) => events.push(e), {
    resume: true,
    staleError: rpcFailure({ code: -32000, message: "Already completed" }),
  });
  assert.deepEqual(d.interrupts, ["old"]);
  assert.deepEqual(
    events.map((e) => e.type),
    ["session"],
  );
  await d.session.close();
});

void test("a transport failure during a stale interrupt rejects open", async () => {
  const staleError = failure("transport", "timeout", "Timeout");
  await assert.rejects(
    memory(() => assert.fail("Unexpected event"), { resume: true, staleError }),
    (error: unknown) => error === staleError,
  );
});

void test("a failed start allows an immediate queued send and preserves its pending cancel", async () => {
  let release!: () => void;
  const retryHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  let next: Promise<{ turnId: string }> | undefined;
  const d = await memory(
    (event) => {
      if (event.type === "turn.ended" && event.code === "busy") {
        next = d.session.send("queued", turn);
      }
    },
    { startError: failure("busy", "busy", "Busy"), retryHold },
  );
  await assert.rejects(d.session.send("first", turn), { code: "busy" });
  assert.ok(next);
  await d.session.cancel();
  release();
  const sent = await next;
  assert.deepEqual(d.interrupts, [sent.turnId]);
  await d.session.close();
});

for (const lost of [true, false]) {
  void test(
    lost
      ? "socket loss leaves the queue to exit"
      : "close leaves the queue to exit",
    async () => {
      const events: TurnEvent[] = [];
      const d = await memory((e) => events.push(e));
      await d.session.send("hello", turn);
      if (lost) await d.exit();
      else await d.session.close();
      const end = events.at(-1);
      assert.ok(end?.type === "turn.ended");
      assert.equal("code" in end, false);
      assert.deepEqual(d.exits, [
        {
          code: null,
          signal: null,
          ...(lost ? { reason: "Socket lost." } : {}),
        },
      ]);
    },
  );
}

function checkRejectedTurn(events: TurnEvent[]) {
  assert.equal(events.length, 3);
  const [, start, end] = events;
  assert.ok(start.type === "turn.started");
  assert.equal(start.source, "chat");
  assert.match(
    start.turnId,
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/,
  );
  assert.ok(end.type === "turn.ended");
  assert.equal(end.turnId, start.turnId);
  return end;
}

void test("a rejected turn start ends the chat turn and allows a retry", async () => {
  const events: TurnEvent[] = [];
  const startError = rpcFailure({
    code: -32000,
    message: "Busy",
    data: { codexErrorInfo: "serverOverloaded" },
  });
  const d = await memory((e) => events.push(e), { startError });
  await assert.rejects(
    d.session.send("hello", turn),
    (error: unknown) => error === startError,
  );
  const end = checkRejectedTurn(events);
  assert.equal(end.status, "failed");
  assert.equal(end.code, "serverOverloaded");
  assert.deepEqual(end.failure, {
    kind: "busy",
    code: "serverOverloaded",
    message: "Busy",
    retry: "now",
  });
  const next = await d.session.send("retry", turn);
  assert.notEqual(next.turnId, end.turnId);
  d.ok();
  await d.session.close();
});

void test("a turn start timeout ends the turn and stops the server", async () => {
  const events: TurnEvent[] = [];
  const startError = failure("transport", "timeout", "Turn timed out.");
  const d = await memory((e) => events.push(e), { startError });
  await assert.rejects(
    d.session.send("hello", turn),
    (error: unknown) => error === startError,
  );
  const end = checkRejectedTurn(events);
  assert.equal(end.status, "failed");
  assert.equal("code" in end, false);
  assert.equal(end.failure?.code, "timeout");
  assert.equal(end.failure?.kind, "transport");
  assert.deepEqual(d.host.stops, ["dispatch"]);
  assert.deepEqual(d.exits, [
    { code: null, signal: null, reason: "Turn timed out." },
  ]);
  await assert.rejects(d.session.send("late", turn), ConflictError);
});

void test("stop before a rejected turn start gives a cancelled end", async () => {
  const events: TurnEvent[] = [];
  const startError = rpcFailure({ code: -32000, message: "Refused" });
  const d = await memory((e) => events.push(e), { startError });
  const sending = d.session.send("hello", turn);
  await d.session.cancel();
  await assert.rejects(sending, (error: unknown) => error === startError);
  const end = checkRejectedTurn(events);
  assert.equal(end.status, "cancelled");
  assert.equal(end.code, "interrupted");
  assert.equal(end.failure, undefined);
  assert.deepEqual(d.interrupts, []);
  await d.session.close();
});

void test("Stop during card context preparation prevents a turn start", async () => {
  const events: TurnEvent[] = [];
  const d = await memory((e) => events.push(e), { cardRepos: [] });
  const pending = d.session.send("follow up", turn);
  await d.session.cancel();
  await assert.rejects(pending, ConflictError);
  assert.deepEqual(d.calls, []);
  assert.deepEqual(d.interrupts, []);
  const end = events.find((e) => e.type === "turn.ended");
  assert.equal(end?.status, "cancelled");
  assert.equal(end?.undelivered, true);
  await d.session.send("new", turn);
  assert.equal(d.calls.length, 1);
  d.ok();
  await d.session.close();
});

void test("cancel before the reply interrupts once and keeps one copy of the text", async () => {
  const events: TurnEvent[] = [];
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const d = await memory((e) => events.push(e), { hold });
  const sending = d.session.send("hello", turn);
  await d.session.cancel();
  assert.deepEqual(d.interrupts, []);
  release();
  const result = await sending;
  assert.deepEqual(d.interrupts, [result.turnId]);
  d.start();
  d.partial("one");
  d.partial("one");
  d.error();
  d.error();
  await d.session.close();
  assert.deepEqual(
    events.map((e) => e.type),
    ["session", "turn.started", "turn.ended"],
  );
  const { events: history } = await d.session.history();
  assert.deepEqual(
    history.flatMap((e) => (e.type === "assistant" ? [e.text] : [])),
    ["one"],
  );
});
for (const fail of [true, false])
  void test(
    fail ? "failed interrupt closes" : "missing end closes after ten seconds",
    async (t) => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      const events: TurnEvent[] = [];
      const d = await memory((e) => events.push(e), { fail });
      await d.session.send("hello", turn);
      await d.session.cancel();
      if (!fail) {
        t.mock.timers.tick(9999);
        assert.equal(events.length, 2);
        t.mock.timers.tick(1);
      }
      assert.deepEqual(
        events.flatMap((e) => (e.type === "turn.ended" ? [e.status] : [])),
        ["cancelled"],
      );
      assert.deepEqual(d.host.stops, ["dispatch"]);
      await d.session.close();
      assert.equal(d.exits.length, 1);
    },
  );
void test("send validates content and uses the current options", async () => {
  const events: TurnEvent[] = [];
  const d = await memory((e) => events.push(e));
  assert.equal(d.session.terminal(), null);
  await d.session.configure({ ...turn, model: "updated" });
  assert.deepEqual(d.models, [["updated", null]]);
  await assert.rejects(
    d.session.send(
      [
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "" },
        },
      ],
      turn,
    ),
    ValidationError,
  );
  assert.deepEqual(d.calls, []);
  const end = checkRejectedTurn(events);
  assert.equal(end.status, "failed");
  assert.equal(end.code, "invalid-content");
  await d.session.send([{ type: "text", text: "hello" }], {
    ...turn,
    model: null,
    effort: null,
  });
  assert.deepEqual(d.calls, [
    [d.session.nativeId, "hello", "ask", ".", "m", "low"],
  ]);
  await assert.rejects(d.session.send("busy", turn));
  await d.exit();
  assert.deepEqual(d.exits, [
    { code: null, signal: null, reason: "Socket lost." },
  ]);
});
void test("a failed open stops the server", async () => {
  const host = server();
  const provider = createCodexProvider({
    server: host,
    client: () => {
      throw new Error("open failed");
    },
  });
  await assert.rejects(provider.open(input), /open failed/);
  assert.deepEqual(host.stops, ["dispatch"]);
});
void test("resume restores policy and interrupts stale work before publishing the session", async (t) => {
  const nativeId = randomUUID();
  const fake = await fakeCodex({
    approval: true,
    turns: [{ id: "old", status: "inProgress", items: [] }],
  });
  t.after(() => fake.close());
  const events: string[] = [];
  const answered: string[] = [];
  const session = await createCodexProvider({ server: server(fake.path) }).open(
    {
      ...input,
      nativeId,
      onOpen: () => {
        assert.equal(fake.received.at(-1)?.method, "turn/interrupt");
        events.push("open");
      },
      onEvent: (e) =>
        events.push(e.type === "turn.started" ? e.source : e.type),
      onAnswered: (id) => answered.push(id),
    },
  );
  t.after(() => session.close());
  assert.equal(session.nativeId, nativeId);
  assert.deepEqual(events, ["open", "session"]);
  assert.deepEqual(
    fake.received.slice(2).map((c) => c.method),
    [
      "thread/resume",
      "thread/settings/update",
      "thread/turns/list",
      "turn/interrupt",
    ],
  );
  assert.equal(fake.received[2].params?.sandbox, "read-only");
  assert.deepEqual(fake.received[3].params, {
    threadId: nativeId,
    ...policy("ask", "."),
  });
  assert.deepEqual(fake.received[5].params, {
    threadId: nativeId,
    turnId: "old",
  });
  fake.broadcast({
    method: "turn/completed",
    params: { threadId: nativeId, turn: { id: "old", status: "interrupted" } },
  });
  const { turnId: eventsTurnId } = await session.send("hello", turn);
  assert.deepEqual(events, ["open", "session", "chat", "request.opened"]);
  await assert.rejects(
    session.answer("1", { choice: "allow_session" }),
    ConflictError,
  );
  await assert.rejects(session.answer("2", { choice: "deny" }), NotFoundError);
  await fake.ping();
  assert.deepEqual(fake.answers, []);
  await session.answer("1", { choice: "deny" });
  await fake.ping();
  assert.deepEqual(fake.answers, [{ id: 1, result: { decision: "decline" } }]);
  assert.deepEqual(answered, ["1"]);

  fake.broadcast({
    method: "item/fileChange/requestApproval",
    id: "file",
    params: { threadId: nativeId, turnId: eventsTurnId, itemId: "change" },
  });
  await fake.ping();
  await session.answer("file", { choice: "allow_once" });
  await fake.ping();
  assert.deepEqual(fake.answers.at(-1), {
    id: "file",
    result: { decision: "accept" },
  });
});

void test("only clientId confirms a live steer", async (t) => {
  const fake = await fakeCodex();
  const events: TurnEvent[] = [];
  const session = await createCodexProvider({ server: server(fake.path) }).open(
    { ...input, onEvent: (event) => events.push(event) },
  );
  t.after(async () => {
    await session.close();
    fake.close();
  });
  const results: string[] = [];
  const steer = () =>
    session.steer!("message", "focus", (r) => results.push(r));
  assert.throws(steer, ConflictError);
  const { turnId } = await session.send("first", turn);
  const threadId = session.nativeId;
  steer();
  await fake.ping();
  assert.equal(fake.received.at(-1)?.method, "turn/steer");
  assert.deepEqual(fake.received.at(-1)?.params, {
    threadId,
    expectedTurnId: turnId,
    clientUserMessageId: "message",
    input: [{ type: "text", text: "focus", text_elements: [] }],
  });
  const item = {
    type: "userMessage",
    id: "message",
    content: [{ type: "text", text: "focus" }],
  };
  fake.broadcast({
    method: "item/started",
    params: { threadId, turnId, item },
  });
  await fake.ping();
  assert.deepEqual(results, []);
  fake.broadcast({
    method: "item/completed",
    params: { threadId, turnId, item: { ...item, clientId: "message" } },
  });
  fake.broadcast({
    method: "turn/completed",
    params: { threadId, turn: { id: turnId, status: "completed" } },
  });
  await fake.ping();
  assert.deepEqual(results, ["delivered"]);
  const history = await session.history();
  assert.equal(history.events.filter((e) => e.type === "user").length, 1);
  assert.equal(events.filter((e) => e.type === "turn.ended").length, 1);
});

void test("only explicit Codex refusals allow a steer to be queued", async () => {
  for (const [steerError, expected] of [
    ["expected active turn id `X` but found `Y`", "declined"],
    ["no active turn to steer", "declined"],
    ["cannot steer a review turn", "declined"],
    ["cannot steer a compact turn", "declined"],
    ["unexpected server error", "unknown"],
  ] as const) {
    const d = await memory(() => {}, { steerError });
    await d.session.send("first", turn);
    const results: string[] = [];
    d.session.steer!("second", "focus", (r) => results.push(r));
    await Promise.resolve();
    d.ok();
    assert.deepEqual(results, [expected], steerError);
    assert.equal(d.calls.length, 1);
    await d.session.close();
  }
});

void test("a refusal arriving after Stop cannot requeue a steer", async () => {
  const d = await memory(() => {}, { steerError: "no active turn to steer" });
  await d.session.send("first", turn);
  const results: string[] = [];
  d.session.steer!("second", "focus", (r) => results.push(r));
  await d.session.cancel();
  d.error();
  assert.deepEqual(results, ["unknown"]);
  await d.session.close();
});

for (const outcome of ["complete", "failed", "stop", "crash", "timeout"]) {
  void test(`unread steer on ${outcome}`, async () => {
    const d = await memory(() => {}, {
      steerError: outcome === "timeout" ? outcome : undefined,
    });
    await d.session.send("first", turn);
    const results: string[] = [];
    const send = () =>
      d.session.steer!("second", "focus", (r) => results.push(r));
    send();
    await Promise.resolve();
    if (outcome === "stop") {
      await d.session.cancel();
      assert.throws(send, ConflictError);
      d.error();
    } else if (outcome === "complete") d.ok();
    else if (outcome === "failed") d.error();
    else if (outcome === "crash") await d.exit();
    assert.deepEqual(results, ["unknown"]);
    assert.equal(d.calls.length, 1);
    await d.session.close();
  });
}

void test("an early item records one user message", async (t) => {
  const threadId = randomUUID();
  const turnId = randomUUID();
  const clientId = randomUUID();
  const events: TurnEvent[] = [];
  const results: string[] = [];
  let resolve!: (value: { turnId: string }) => void;
  const reply = new Promise<{ turnId: string }>((done) => {
    resolve = done;
  });
  const thread = { thread: { id: threadId }, model: "model" };
  let callbacks: CodexCallbacks = {};
  const calls: string[][] = [];
  const provider = createCodexProvider({
    server: {
      start: () => Promise.resolve({ socketPath: "" }),
      stop: () => Promise.resolve(),
    },
    client: (_, handlers) => {
      callbacks = handlers;
      return {
        connect: () => Promise.resolve(),
        close() {},
        startThread: () => Promise.resolve(thread),
        resumeThread: () => Promise.resolve(thread),
        listTurns: () => Promise.resolve({ data: [], nextCursor: null }),
        startTurn: () => Promise.resolve({ turn: { id: turnId } }),
        interruptTurn: () => Promise.resolve({}),
        answer: () => assert.fail(),
        steerTurn: (...args) => {
          calls.push(args);
          return reply;
        },
      };
    },
  });
  const turn = { model: null, effort: null, permissionPolicy: [] };
  const session = await provider.open({
    sessionId: "s",
    cwd: dir,
    lookup: () => undefined,
    turn: () => turn,
    onEvent: (event) => events.push(event),
  });
  t.after(() => session.close());
  await session.send("first", turn);
  assert.ok(session.canSteer);
  const send = () =>
    session.steer!(clientId, "focus", (result) => results.push(result));
  send();
  send();
  assert.deepEqual(calls, [[threadId, turnId, "focus", clientId]]);
  const item = {
    id: randomUUID(),
    type: "userMessage",
    content: [{ type: "text", text: "focus" }],
  };
  const notify = (method: string, value: object) =>
    callbacks.onNotification?.({
      method,
      params: { threadId, turnId, item: value },
    });
  notify("item/started", { ...item, clientId: "different" });
  assert.deepEqual(results, []);
  notify("item/completed", { ...item, clientId });
  assert.deepEqual(results, ["delivered"]);
  resolve({ turnId });
  await reply;
  callbacks.onNotification?.({
    method: "turn/completed",
    params: { threadId, turn: { id: turnId, status: "completed" } },
  });
  assert.equal(session.canSteer, false);
  assert.equal(events.filter((e) => e.type === "turn.ended").length, 1);
  assert.deepEqual(results, ["delivered"]);
  const history = await session.history();
  assert.deepEqual(
    history.events.flatMap((e) => (e.type === "user" ? [e.text] : [])),
    ["focus"],
  );
});

test("a new paginated session reverts the selected native turn", async (t) => {
  const turns = [{ id: "first-omitted", status: "completed", items: [] }];
  const fake = await fakeCodex({ turns });
  const session = await createCodexProvider({ server: server(fake.path) }).open(
    input,
  );
  t.after(async () => {
    await session.close();
    fake.close();
  });
  assert.equal(session.paginated, true);
  assert.ok(typeof session.revert === "function");
  await session.revert("first-omitted");
  assert.equal(fake.received.at(-1)?.method, "thread/revert");
  assert.deepEqual(fake.received.at(-1)?.params, {
    threadId: session.nativeId,
    beforeTurnId: "first-omitted",
  });
  turns.pop();
  await session.revert("first-omitted");
  assert.equal(fake.received.at(-1)?.method, "thread/turns/list");
  assert.equal(
    fake.received.filter((r) => r.method === "thread/revert").length,
    1,
  );
});

void test("a revert searches later pages and refuses a repeated cursor", async (t) => {
  const d = await memory(() => {}, {
    history: (cursor) => ({
      data: cursor === "next" ? [{ id: "target" }] : [],
      nextCursor: "next",
    }),
  });
  t.after(() => d.session.close());
  assert.ok(typeof d.session.revert === "function");
  await d.session.revert("target");
  await assert.rejects(d.session.revert("missing"), /full turn history/);
  assert.deepEqual(d.reverted, ["target"]);
});
