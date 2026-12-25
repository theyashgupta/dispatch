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
  options: { fail?: boolean; hold?: Promise<void>; startError?: Error } = {},
) {
  const threadId = randomUUID();
  const host = server();
  let callbacks: CodexCallbacks = {};
  const interrupts: string[] = [];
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
        startThread: () =>
          Promise.resolve({ thread: { id: threadId }, model: "m" }),
        resumeThread: () => Promise.reject(new Error("unexpected resume")),
        listTurns: () => Promise.reject(new Error("unexpected fill")),
        async startTurn(...args) {
          calls.push(args);
          id = randomUUID();
          interrupted = false;
          await options.hold;
          if (calls.length === 1 && options.startError)
            throw options.startError;
          const result = { turn: { id } };
          callbacks.onReply?.("turn/start", result, threadId);
          return result;
        },
        interruptTurn: (_, key) => {
          interrupts.push(key);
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
    onEvent,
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
    calls,
    models,
    interrupts,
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
  assert.equal(end.code, "timeout");
  assert.equal(end.failure?.kind, "transport");
  assert.deepEqual(d.host.stops, ["dispatch"]);
  assert.deepEqual(d.exits, [
    { code: null, signal: null, error: startError.message },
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
    { code: null, signal: null, error: "Socket lost." },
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
