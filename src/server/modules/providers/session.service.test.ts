import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  assertTurnRules,
  isTurnEvent,
  turnConformance,
} from "../../test-support/turn-conformance.js";
import {
  fakeStreamArgv,
  writeFakeClaudeStream,
} from "../../test-support/fake-claude-stream.js";
import type { OpenInput, TurnEvent } from "./types/index.js";
import { getProvider } from "./providers.service.js";
import { createSessionProvider } from "./session.service.js";
import {
  controlRequestLine,
  toPendingRequest,
  type PendingRequest,
  type StreamExit,
} from "./utils/index.js";

const adapter = getProvider("claude");
const argv = [
  "fake",
  ...adapter.streamArgs,
  "--permission-mode",
  "manual",
  ...adapter.resume("abc"),
];
const env = { CLAUDE_CONFIG_DIR: "/account" };
const turn = {
  model: "old",
  effort: "low",
  permissionPolicy: argv,
};

async function fixture(
  history = adapter.history,
  hooks: Pick<OpenInput, "onEvent" | "onLine" | "onExit" | "redactTools"> = {},
  sessionId = "dispatch",
) {
  const current = { ...turn };
  const requests = new Map<string, PendingRequest>();
  const writes: string[] = [];
  let exit!: (value: StreamExit) => void;
  const exited = new Promise<StreamExit>((resolve) => {
    exit = resolve;
  });
  let line!: (value: string) => void;
  const provider = createSessionProvider({
    ...adapter,
    history,
    spawnStream(args, options, receive) {
      assert.deepEqual(args, [
        "fake",
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--permission-prompt-tool",
        "stdio",
        "--permission-mode",
        "manual",
        "--resume",
        "abc",
      ]);
      assert.deepEqual(options, {
        cwd: "/repo",
        env: { CLAUDE_CONFIG_DIR: "/account" },
      });
      line = receive;
      return {
        write(value) {
          writes.push(value);
        },
        exited,
        stop() {
          exit({ code: 0, signal: null });
          return exited;
        },
      };
    },
  });
  const session = await provider.open({
    sessionId,
    ...hooks,
    cwd: "/repo",
    nativeId: "abc",
    turn: () => ({ ...current }),
    onModel(model, error) {
      if (error === null) current.model = model;
    },
    onEffortResult(effort, error) {
      if (error === null) current.effort = effort;
    },
    lookup: (id) => requests.get(id),
    onAnswered(id) {
      requests.delete(id);
    },
    claude: {
      argv,
      env,
      terminal: {
        path: "fake",
        args: ["--verbose"],
        settingsPath: "settings",
        hooks: null,
        configDir: "/account",
      },
    },
  });
  const reply = (index: number, error?: string) => {
    const { request_id } = JSON.parse(writes[index]) as { request_id: string };
    line(
      JSON.stringify({
        type: "control_response",
        response: { request_id, subtype: error ? "error" : "success", error },
      }),
    );
  };
  const initial = Number(/dispatch-(\d+)/.exec(writes[0])?.[1]);
  assert.ok(initial > 0);
  return { session, writes, exit, line, reply, initial, requests, current };
}

void test("open preserves the launch and configure cannot override the permission policy", async () => {
  const { session, writes, initial } = await fixture();

  assert.deepEqual(
    await session.configure({
      ...turn,
      effort: null,
      permissionPolicy: [...turn.permissionPolicy],
    }),
    turn,
  );
  assert.deepEqual(
    await session.configure({
      ...turn,
      effort: null,
      permissionPolicy: ["--dangerously-skip-permissions"],
    }),
    turn,
  );
  assert.deepEqual(writes, [
    controlRequestLine(`dispatch-${initial}`, "initialize"),
  ]);
  assert.deepEqual(session.terminal(), {
    argv: ["fake", "--resume", "abc", "--verbose"],
    env,
  });
  await session.close();
});

void test("exit rejects all pending changes and ends the event reader", async () => {
  const { session, writes, exit, line } = await fixture();
  const reader = session.events[Symbol.asyncIterator]();
  const event = reader.next();
  const pending = ["new", "other"].map((model) =>
    assert.rejects(session.configure({ ...turn, model, effort: null }), {
      name: "ConfigureError",
    }),
  );
  assert.equal(writes.length, 3);
  exit({ code: 1, signal: null });
  await Promise.all(pending);
  assert.equal((await event).done, true);
  line('{"type":"system","subtype":"init","session_id":"late"}');
  assert.equal(session.nativeId, "abc");
});

void test("send writes changed options and content in order and waits for model acceptance", async () => {
  const { session, writes, reply, initial, line } = await fixture();
  const next = { ...turn, model: "new", effort: "high" };
  const sent = session.send("hello", next);
  reply(1);
  await Promise.resolve();
  line(success);
  const first = await sent;
  assert.deepEqual(writes.slice(1), [
    adapter.setModel(`dispatch-${initial + 1}`, "new"),
    adapter.send("/effort high"),
    adapter.send("hello"),
  ]);
  assert.deepEqual(await session.configure({ ...next, effort: null }), next);
  const second = await session.send("again", next);
  assert.notEqual(first.turnId, second.turnId);
  assert.deepEqual(await session.cancel(), {
    stopped: true,
    restoreText: null,
  });
  assert.deepEqual(writes.slice(4), [
    adapter.send("again"),
    adapter.interrupt(`dispatch-${initial + 2}`),
  ]);
  const refused = session.configure({ ...next, model: "bad", effort: null });
  reply(6, "unknown model");
  await assert.rejects(refused, {
    name: "ConfigureError",
    message: "unknown model",
  });
  assert.deepEqual(await session.configure({ ...next, effort: null }), next);
  assert.equal(writes.length, 7);
  await session.close();
});

void test("events start with the reader and track the native id", async () => {
  const { session, line } = await fixture();
  line('{"type":"system","subtype":"init","session_id":"early"}');
  const reader = session.events[Symbol.asyncIterator]();
  const event = reader.next();
  line('{"type":"system","subtype":"init","session_id":"latest"}');
  assert.deepEqual((await event).value, {
    kind: "init",
    sessionId: "latest",
    model: null,
  });
  assert.equal(session.nativeId, "latest");
  await session.close();
  assert.equal((await reader.next()).done, true);
});

void test("history reads the native transcript and keeps mapper state across pages", async () => {
  const { session } = await fixture({
    ...adapter.history,
    resolvePath(input) {
      assert.deepEqual(input, {
        cwd: "/repo",
        configDir: "/account",
        claudeSessionId: "abc",
        exact: true,
      });
      return Promise.resolve("/transcript");
    },
    readFrom(file, offset) {
      assert.equal(file, "/transcript");
      const line = JSON.stringify({
        uuid: String(offset),
        type: "user",
        message: { role: "user", content: "text" },
      });
      return Promise.resolve({
        lines: [line],
        starts: [offset],
        nextOffset: offset + 100,
        size: 200,
        ino: 1,
      });
    },
  });
  const first = await session.history();
  assert.equal(first.events[0].type, "user");
  assert.ok(first.cursor);
  const second = await session.history(first.cursor);
  assert.equal(second.events[0].seq, first.events[0].seq + 1);
  assert.equal(second.cursor, null);
  await session.close();
});

void test("detection leaves the version unknown without running the child", async () => {
  const provider = createSessionProvider({
    ...adapter,
    detect: () => Promise.resolve("/bin/fake"),
  });
  assert.deepEqual(await provider.detect(), {
    state: "ready",
    version: null,
    tested: false,
  });
});

void test("the caller removes a request before a second answer in the same tick", async () => {
  const { session, writes, requests } = await fixture();
  const pending = toPendingRequest(
    {
      kind: "request",
      requestId: "r",
      toolName: "Bash",
      input: { command: "ls" },
      suggestions: [],
      description: "",
      toolUseId: "tool",
    },
    "2026-01-01T00:00:00Z",
  );
  requests.set("r", pending);
  const answer = { choice: "allow_once" } as const;
  const first = session.answer("r", answer);
  const second = session.answer("r", answer);
  assert.equal(requests.size, 0);
  assert.deepEqual(writes.slice(1), [adapter.answer(pending, answer)]);
  await assert.rejects(second, {
    name: "NotFoundError",
    message: "unknown-request",
  });
  await first;
  await session.close();
});

void test("two identical model requests before a reply each get a control id", async () => {
  const { session, writes, initial, reply } = await fixture();
  const options = { ...turn, model: "new", effort: null };
  const first = session.configure(options);
  const second = session.configure(options);
  assert.deepEqual(writes.slice(1), [
    adapter.setModel(`dispatch-${initial + 1}`, "new"),
    adapter.setModel(`dispatch-${initial + 2}`, "new"),
  ]);
  reply(1, "refused");
  reply(2);
  await assert.rejects(first, { name: "ConfigureError", message: "refused" });
  assert.equal((await second).model, "new");
  await session.close();
});

const success = '{"type":"result","subtype":"success"}';
const failure =
  '{"type":"result","subtype":"error","is_error":true,"result":"invalid effort"}';

void test("only the effort turn's own result can settle configuration", async () => {
  const { session, line, writes } = await fixture();
  line(success);
  const plain = session.send("first", turn);
  assert.equal(writes[1], adapter.send("first"));
  await plain;
  const sent = session.configure({ ...turn, effort: "high" });
  line(success);
  await Promise.resolve();
  assert.deepEqual(writes.slice(2), [adapter.send("/effort high")]);
  line(failure);
  await assert.rejects(sent, {
    name: "ConfigureError",
    message: "invalid effort",
  });
  assert.equal(writes.length, 3);
  await session.close();
});

void test("a refused model writes neither effort nor message and a retry sends once", async () => {
  const { session, line, writes, reply, initial } = await fixture();
  const next = { ...turn, model: "new", effort: "high" };
  const first = session.send("hello", next);
  reply(1, "refused");
  await assert.rejects(first, { name: "ConfigureError", message: "refused" });
  assert.deepEqual(writes.slice(1), [
    adapter.setModel(`dispatch-${initial + 1}`, "new"),
  ]);
  const retry = session.send("hello", next);
  assert.equal(writes.length, 3);
  reply(2);
  await Promise.resolve();
  assert.deepEqual(writes.slice(3), [adapter.send("/effort high")]);
  line(success);
  await retry;
  assert.deepEqual(writes.slice(4), [adapter.send("hello")]);
  await session.close();
});

void test("a second send is refused while the first waits", async () => {
  const { session, line, writes } = await fixture();
  const first = session.send("one", { ...turn, effort: "high" });
  await assert.rejects(session.send("two", turn), { name: "ConfigureError" });
  assert.deepEqual(writes.slice(1), [adapter.send("/effort high")]);
  line(success);
  await first;
  await session.close();
});

for (const stop of ["cancel", "close", "exit"] as const) {
  void test(`${stop} prevents a waiting send from writing its message`, async () => {
    const { session, writes, line, exit } = await fixture();
    const sent = session.send("held", { ...turn, effort: "high" });
    if (stop === "exit") exit({ code: 1, signal: null });
    else await session[stop]();
    line(success);
    await assert.rejects(sent, { name: "ConfigureError" });
    assert.ok(!writes.includes(adapter.send("held")));
    await session.close();
  });
}

void test("send compares with the caller's current options", async () => {
  const { session, current, writes } = await fixture();
  current.model = "latest";
  current.effort = "high";
  current.permissionPolicy = ["fake", "--permission-mode", "plan"];
  assert.deepEqual(
    await session.configure({ ...turn, model: null, effort: null }),
    current,
  );
  const sent = session.send("plain", { ...current });
  assert.deepEqual(writes.slice(1), [adapter.send("plain")]);
  await sent;
  await session.close();
});

void test("configure writes both options immediately and resolves after both replies", async () => {
  const { session, reply, line, writes, initial, current } = await fixture();
  const options = { ...turn, model: "next", effort: "high" };
  const accepted = session.configure(options);
  assert.deepEqual(writes.slice(1), [
    adapter.setModel(`dispatch-${initial + 1}`, "next"),
    adapter.send("/effort high"),
  ]);
  reply(1);
  assert.equal(current.effort, "low");
  line(success);
  assert.deepEqual(await accepted, options);
  assert.deepEqual(current, options);
  await session.close();
});

void test("a late model reply after cancel cannot release the old send", async () => {
  const { session, reply, writes } = await fixture();
  const sent = session.send("held", { ...turn, model: "new", effort: "high" });
  await session.cancel();
  await assert.rejects(sent, { name: "ConfigureError" });
  reply(1);
  await session.send("next", { ...turn, model: null, effort: null });
  assert.deepEqual(writes.slice(3), [adapter.send("next")]);
  await session.close();
});

void test("cancel after a model reply prevents the effort and message writes", async () => {
  const { session, reply, writes, initial } = await fixture();
  const sent = session.send("held", { ...turn, model: "new", effort: "high" });
  reply(1);
  await session.cancel();
  await assert.rejects(sent, { name: "ConfigureError" });
  assert.deepEqual(writes.slice(2), [
    adapter.interrupt(`dispatch-${initial + 2}`),
  ]);
  await session.close();
});

function messageStart(usage: boolean, child = false, id = "auto") {
  return JSON.stringify({
    type: "stream_event",
    parent_tool_use_id: child ? "tool" : null,
    event: {
      type: "message_start",
      message: { id, usage: usage ? { input_tokens: 1 } : undefined },
    },
  });
}

for (const automatic of ["success", "error"] as const) {
  void test(`an automatic turn's ${automatic} result does not settle a waiting effort`, async () => {
    const { session, line, writes, current } = await fixture();
    const sent = session.send("held", { ...turn, effort: "high" });
    line(messageStart(automatic === "error"));
    line(automatic === "success" ? success : failure);
    await Promise.resolve();
    assert.deepEqual(writes.slice(1), [adapter.send("/effort high")]);
    assert.equal(current.effort, "low");
    line(success);
    await sent;
    assert.equal(current.effort, "high");
    assert.deepEqual(writes.slice(1), [
      adapter.send("/effort high"),
      adapter.send("held"),
    ]);
    await session.close();
  });
}

void test("a child usage start does not hide the effort result", async () => {
  const { session, line, writes } = await fixture();
  const sent = session.send("held", { ...turn, effort: "high" });
  line(messageStart(true, true));
  line(failure);
  await assert.rejects(sent, {
    name: "ConfigureError",
    message: "invalid effort",
  });
  assert.deepEqual(writes.slice(1), [adapter.send("/effort high")]);
  await session.close();
});

void test("a folded pair of messages blocks option changes but allows a plain send", async () => {
  const { session, line, writes } = await fixture();
  await session.send("one", turn);
  await session.send("two", turn);
  line(messageStart(true));
  line(success);
  const changed = session.send("held", { ...turn, effort: "high" });
  assert.equal(writes.length, 3);
  await assert.rejects(changed, { name: "ConfigureError" });
  const plain = session.send("three", turn);
  assert.equal(writes[3], adapter.send("three"));
  await plain;
  await session.close();
});

void test("an unanswered model request prevents a send from changing effort", async () => {
  const { session, writes, reply } = await fixture();
  const configured = session.configure({ ...turn, model: "new", effort: null });
  const sent = session.send("held", { ...turn, effort: "high" });
  assert.equal(writes.length, 2);
  await assert.rejects(sent, { name: "ConfigureError" });
  reply(1);
  await configured;
  await session.close();
});

void test("an unanswered effort prevents a send from changing model", async () => {
  const { session, writes, line } = await fixture();
  const configured = session.configure({ ...turn, effort: "high" });
  const sent = session.send("held", { ...turn, model: "new" });
  assert.equal(writes.length, 2);
  await assert.rejects(sent, { name: "ConfigureError" });
  line(success);
  await configured;
  await session.close();
});

void test("a cancelled effort must settle before a send can rely on the old effort", async () => {
  const { session, writes, line } = await fixture();
  const first = session.send("held", { ...turn, effort: "high" });
  await session.cancel();
  await assert.rejects(first, { name: "ConfigureError" });
  const next = session.send("next", turn);
  assert.equal(writes.length, 3);
  await assert.rejects(next, { name: "ConfigureError" });
  line(success);
  const retry = session.send("next", turn);
  assert.equal(writes[3], adapter.send("/effort low"));
  line(success);
  await retry;
  assert.equal(writes[4], adapter.send("next"));
  await session.close();
});

void test("a late effort result preserves the newer choice after an automatic turn", async () => {
  const { session, current, line } = await fixture();
  const high = session.configure({ ...turn, effort: "high" });
  current.effort = "high";
  line(messageStart(false));
  line(success);
  const low = session.configure({ ...turn, effort: "low" });
  current.effort = "low";
  line(success);
  await high;
  assert.equal(current.effort, "low");
  line(success);
  await low;
  assert.equal(current.effort, "low");
  await session.close();
});

void test("only the first written message starts until its result", async () => {
  const events: TurnEvent[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent: (event) => events.push(event),
  });
  const first = await session.send("one", turn);
  const second = await session.send("two", turn);
  assert.equal(events.length, 1);
  line(success);
  assert.equal(events.length, 3);
  await session.close();
  assert.ok(events.every(isTurnEvent));
  assert.deepEqual(
    events.map((event) =>
      event.type === "turn.started" ? event.source : event.status,
    ),
    ["chat", "completed", "chat", "cancelled"],
  );
  assertTurnRules(events, [first.turnId, second.turnId]);
});

turnConformance("Claude", "error_max_budget_usd", async (onEvent) => {
  const sessionId = "claude-conformance";
  const lines: string[] = [];
  let onExit!: () => void;
  const exited = new Promise<void>((resolve) => {
    onExit = resolve;
  });
  const { session, line, exit } = await fixture(
    {
      ...adapter.history,
      resolvePath: () => Promise.resolve("/transcript"),
      readFrom: () =>
        Promise.resolve({
          lines,
          starts: [0],
          nextOffset: 100,
          size: 100,
          ino: 1,
        }),
    },
    { onEvent, onExit },
    sessionId,
  );
  return {
    sessionId,
    session,
    turn,
    partial(text) {
      const entry = JSON.stringify({
        uuid: "partial",
        type: "assistant",
        message: { role: "assistant", content: [{ type: "text", text }] },
      });
      lines.push(entry);
      line(entry);
    },
    ok: () => line(success),
    error: (subtype = "failure") =>
      line(JSON.stringify({ type: "result", subtype, is_error: true })),
    limit: () =>
      line(
        '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}',
      ),
    start: () => line(messageStart(false)),
    exit() {
      exit({ code: 1, signal: null });
      return exited;
    },
    spawnError() {
      exit({ code: null, signal: null, error: "spawn failed" });
      return exited;
    },
  };
});

async function observed() {
  const events: TurnEvent[] = [];
  const driver = await fixture(undefined, {
    onEvent: (event) => events.push(event),
  });
  return { ...driver, events };
}

void test("an effort ends at its own result and ignores an automatic result", async () => {
  const { session, line, events } = await observed();
  const configured = session.configure({ ...turn, effort: "high" });
  assert.equal(events.length, 1);
  assert.partialDeepStrictEqual(events[0], {
    type: "turn.started",
    source: "auto",
  });
  line(messageStart(true));
  await session.cancel();
  line('{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}');
  line(success);
  assert.equal(events.filter(isTurnEvent).length, 1);
  line(failure);
  await assert.rejects(configured);
  assert.partialDeepStrictEqual(events.filter(isTurnEvent)[1], {
    status: "failed",
    failure: { kind: "other", retry: "now" },
  });
  await session.close();
  assertTurnRules(events, []);
});

void test("close cancels the second chat after one result for two sends", async () => {
  const { session, events, line } = await observed();
  const first = await session.send("one", turn);
  const second = await session.send("two", turn);
  line(success);
  await session.close();
  assert.ok(events.every(isTurnEvent));
  assert.deepEqual(
    events.map((event) => [
      event.type === "turn.started" ? event.source : event.status,
      event.turnId,
    ]),
    [
      ["chat", first.turnId],
      ["completed", first.turnId],
      ["chat", second.turnId],
      ["cancelled", second.turnId],
    ],
  );
  assertTurnRules(events, [first.turnId, second.turnId]);
});

void test("a chat waits behind a standalone usage start", async () => {
  const { session, events, line } = await observed();
  line(messageStart(true));
  const { turnId } = await session.send("next", turn);
  assert.equal(events.filter(isTurnEvent).length, 1);
  line(success);
  assert.equal(events.filter(isTurnEvent).length, 3);
  line(success);
  await session.close();
  assert.deepEqual(
    events
      .filter(isTurnEvent)
      .map((event) =>
        event.type === "turn.started" ? event.source : event.status,
      ),
    ["auto", "completed", "chat", "completed"],
  );
  assertTurnRules(events, [turnId]);
});

void test("a child usage start opens no turn", async () => {
  const { session, events, line } = await observed();
  line(messageStart(true, true));
  await session.close();
  assert.deepEqual(events.filter(isTurnEvent), []);
  assertTurnRules(events, []);
});

for (const action of ["refused", "cancelled"]) {
  void test(`a ${action} send waiting for a model opens no turn`, async () => {
    const { session, events, reply } = await observed();
    const sent = session.send("held", { ...turn, model: "new" });
    if (action === "refused") reply(1, "refused");
    else await session.cancel();
    await assert.rejects(sent);
    await session.close();
    assert.deepEqual(events, []);
    assertTurnRules(events, []);
  });
}

void test("exit drops messages behind the cancelled head", async () => {
  const { session, events, exit } = await observed();
  const first = await session.send("first", turn);
  await session.send("second", turn);
  await session.cancel();
  exit({ code: 1, signal: null });
  await Promise.resolve();
  assert.equal(events.length, 2);
  assert.partialDeepStrictEqual(events[1], { status: "cancelled" });
  assertTurnRules(events, [first.turnId]);
});

void test("a throwing reader preserves writes, lines, raw frames and exit", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const events: TurnEvent[] = [];
  const calls: string[] = [];
  const { session, writes, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      throw new Error("reader failed");
    },
    onLine: (value) => calls.push(value),
    onExit: () => calls.push("exit"),
  });
  const reader = session.events[Symbol.asyncIterator]();
  const frame = reader.next();
  const first = await session.send("first", turn);
  assert.equal(writes[1], adapter.send("first"));
  line(success);
  assert.deepEqual((await frame).value, adapter.events(success));
  const second = await session.send("second", turn);
  await session.close();
  assert.equal((await reader.next()).done, true);
  assert.deepEqual(calls, [success, "exit"]);
  assert.equal(warn.mock.callCount(), 4);
  assertTurnRules(events, [first.turnId, second.turnId]);
});

void test("a rejected reader promise leaves later events in order", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const unhandled: unknown[] = [];
  function onUnhandled(reason: unknown) {
    unhandled.push(reason);
  }
  process.on("unhandledRejection", onUnhandled);
  t.after(() => {
    process.off("unhandledRejection", onUnhandled);
  });
  const events: TurnEvent[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      if (event.seq === 0) return Promise.reject(new Error("reader failed"));
      return Promise.resolve();
    },
  });
  const { turnId } = await session.send("first", turn);
  await new Promise<void>((resolve) => setImmediate(resolve));
  line(success);
  await session.close();
  assert.deepEqual(unhandled, []);
  assert.equal(warn.mock.callCount(), 1);
  assert.partialDeepStrictEqual(events[1], { status: "completed" });
  assertTurnRules(events, [turnId]);
});

void test("a fake stream crash ends the written turn once", async (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "fake-stream-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const scenario = path.join(cwd, "scenario.json");
  fs.writeFileSync(
    scenario,
    JSON.stringify({ turns: [[{ type: "crash", code: 17 }]] }),
  );
  const events: TurnEvent[] = [];
  let onExit!: (exit: StreamExit) => void;
  const exited = new Promise<StreamExit>((resolve) => {
    onExit = resolve;
  });
  const session = await createSessionProvider(adapter).open({
    sessionId: "dispatch",
    claude: {
      argv: fakeStreamArgv(writeFakeClaudeStream(cwd)),
      env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
    },
    cwd,
    turn: () => turn,
    lookup: () => undefined,
    onEvent: (event) => events.push(event),
    onExit,
  });
  t.after(() => session.close());
  const { turnId } = await session.send("crash", turn);
  assert.equal((await exited).code, 17);
  assert.equal(events.filter(isTurnEvent).length, 2);
  assert.partialDeepStrictEqual(events.filter(isTurnEvent)[1], {
    status: "failed",
    failure: { kind: "transport", retry: "now" },
  });
  assertTurnRules(events, [turnId]);
});

void test("an automatic head ends before a queued effort", async () => {
  const { session, line, events } = await observed();
  line(messageStart(false));
  const configured = session.configure({ ...turn, effort: "high" });
  assert.equal(events.filter(isTurnEvent).length, 1);
  line(success);
  assert.equal(events.filter(isTurnEvent).length, 3);
  line(success);
  await configured;
  await session.close();
  assert.deepEqual(
    events
      .filter(isTurnEvent)
      .map((event) =>
        event.type === "turn.started" ? event.source : event.status,
      ),
    ["auto", "completed", "auto", "completed"],
  );
  assertTurnRules(events, []);
});

void test("cancel takes precedence over a limit for only the head", async () => {
  const { session, line, events } = await observed();
  const first = await session.send("first", turn);
  const second = await session.send("second", turn);
  line('{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}');
  await session.cancel();
  line(failure);
  line(failure);
  await session.close();
  assert.partialDeepStrictEqual(events[1], { status: "cancelled" });
  assert.partialDeepStrictEqual(events[3], {
    status: "failed",
    failure: { kind: "other", retry: "now" },
  });
  assertTurnRules(events, [first.turnId, second.turnId]);
});

void test("a send from an end reader starts exactly once after its write", async () => {
  const events: TurnEvent[] = [];
  const written: string[] = [];
  let next: Promise<{ turnId: string }> | undefined;
  const { session, writes, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      if (event.type === "turn.started")
        written.push(writes[writes.length - 1]);
      else next ??= session.send("second", turn);
    },
  });
  const first = await session.send("first", turn);
  line(success);
  assert.ok(next);
  const second = await next;
  line(success);
  await session.close();
  assert.deepEqual(written, [adapter.send("first"), adapter.send("second")]);
  assertTurnRules(events, [first.turnId, second.turnId]);
});

void test("three results end a standalone turn, a chat and an effort", async () => {
  const { session, line, events } = await observed();
  line(messageStart(false));
  const { turnId } = await session.send("next", turn);
  const configured = session.configure({ ...turn, effort: "high" });
  line(success);
  line(success);
  await configured;
  line(success);
  await session.close();
  assert.deepEqual(
    events
      .filter(isTurnEvent)
      .map((event) =>
        event.type === "turn.started" ? event.source : event.status,
      ),
    ["auto", "completed", "chat", "completed", "auto", "completed"],
  );
  assertTurnRules(events, [turnId]);
});

void test("cancel from an end reader marks the next queued turn", async () => {
  const events: TurnEvent[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      if (event.type === "turn.ended" && event.status === "completed")
        void session.cancel();
    },
  });
  const first = await session.send("first", turn);
  const second = await session.send("second", turn);
  line(success);
  line(failure);
  await session.close();
  assert.partialDeepStrictEqual(events[3], { status: "cancelled" });
  assertTurnRules(events, [first.turnId, second.turnId]);
});

void test("session events share turn numbering and precede their raw lines", async () => {
  const events: TurnEvent[] = [];
  const order: string[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      order.push(event.type);
    },
    onLine: (_, frame) => order.push(frame!.kind),
  });
  const { turnId } = await session.send("go", turn);
  line(
    '{"type":"system","subtype":"init","session_id":"native","model":"chosen"}',
  );
  line(
    '{"type":"control_response","response":{"subtype":"success","response":{"models":[{"value":"claude-sonnet-5-5","displayName":"Sonnet"}]}}}',
  );
  line(
    '{"type":"control_request","request_id":"r","request":{"subtype":"unsupported"}}',
  );
  line(success);
  await session.close();
  assertTurnRules(events, [turnId]);
  assert.deepEqual(order, [
    "turn.started",
    "session",
    "init",
    "session",
    "models",
    "session",
    "unknown_request",
    "turn.ended",
    "result",
  ]);
  const header = (seq: number) => ({
    seq,
    at: events[seq].at,
    sessionId: "dispatch",
    type: "session",
  });
  assert.deepEqual(events.slice(1, 4), [
    { ...header(1), nativeId: "native", model: "chosen" },
    {
      ...header(2),
      models: [{ value: "claude-sonnet-5-5", label: "Sonnet", efforts: [] }],
    },
    { ...header(3), refusedRequest: "unsupported" },
  ]);
});

void test("reader warnings identify the event type without exposing payloads or errors", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const lines: string[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      if (event.type === "turn.started")
        return Promise.reject(new Error("private rejection"));
      throw new Error("private error");
    },
    onLine: (value) => lines.push(value),
  });
  await session.send("private message", turn);
  const init =
    '{"type":"system","subtype":"init","session_id":"private id","model":"private model"}';
  const reader = session.events[Symbol.asyncIterator]();
  const raw = reader.next();
  line(init);
  assert.deepEqual((await raw).value, adapter.events(init));
  line(success);
  await session.close();
  assert.deepEqual(lines, [init, success]);
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [
      ["Provider event reader failed: turn.started"],
      ["Provider event reader failed: session"],
      ["Provider event reader failed: turn.ended"],
    ],
  );
});

void test("request events precede raw delivery and a throwing reader sends no answer", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const events: TurnEvent[] = [];
  const order: string[] = [];
  const { session, writes, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      order.push(event.type);
      if (!isTurnEvent(event)) throw new Error("private input");
    },
    onLine: (_, frame) => order.push(frame!.kind),
  });
  const { turnId } = await session.send("go", turn);
  const input = { command: "pwd" };
  const suggestions = [{ type: "setMode", mode: "acceptEdits" }];
  const opened = JSON.stringify({
    type: "control_request",
    request_id: "r",
    request: {
      subtype: "can_use_tool",
      tool_name: "Bash",
      input,
      permission_suggestions: suggestions,
      description: "working directory",
      tool_use_id: "toolu_1",
    },
  });
  const cancelled = '{"type":"control_cancel_request","request_id":"r"}';
  const reader = session.events[Symbol.asyncIterator]();
  const raw = reader.next();
  line(opened);
  line(cancelled);
  assert.deepEqual((await raw).value, adapter.events(opened));
  assert.deepEqual((await reader.next()).value, adapter.events(cancelled));
  line(success);
  await session.close();
  assertTurnRules(events, [turnId]);
  assert.deepEqual(order, [
    "turn.started",
    "request.opened",
    "request",
    "request.resolved",
    "cancel",
    "turn.ended",
    "result",
  ]);
  assert.deepEqual(events.slice(1, 3), [
    {
      seq: 1,
      at: events[1].at,
      sessionId: "dispatch",
      type: "request.opened",
      requestId: "r",
      toolName: "Bash",
      input,
      suggestions,
      description: "working directory",
      toolUseId: "toolu_1",
    },
    {
      seq: 2,
      at: events[2].at,
      sessionId: "dispatch",
      type: "request.resolved",
      requestId: "r",
    },
  ]);
  assert.deepEqual(writes.slice(1), [adapter.send("go")]);
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [
      ["Provider event reader failed: request.opened"],
      ["Provider event reader failed: request.resolved"],
    ],
  );
});

void test("chat starts and indexed text precede raw frames even when the chat reader throws", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const events: TurnEvent[] = [];
  const order: string[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      if (event.type !== "chat") return;
      order.push(
        "id" in event
          ? "chat " + event.id
          : "text " + String(event.index) + " " + event.text,
      );
      throw new Error("private text");
    },
    onLine: (_, frame) => order.push(frame!.kind),
  });
  line(messageStart(true, true));
  line(messageStart(true));
  line(
    JSON.stringify({
      type: "stream_event",
      event: {
        type: "content_block_delta",
        index: 3,
        delta: { type: "text_delta", text: "reply" },
      },
    }),
  );
  line(success);
  line(messageStart(false));
  line(success);
  await session.close();
  assertTurnRules(events, []);
  assert.deepEqual(order, [
    "usage",
    "chat auto",
    "usage",
    "text 3 reply",
    "answer",
    "result",
    "chat auto",
    "message_start",
    "result",
  ]);
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [
      ["Provider event reader failed: chat"],
      ["Provider event reader failed: chat"],
      ["Provider event reader failed: chat"],
    ],
  );
});

void test("usage follows chat and precedes raw delivery even when either reader throws", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const events: TurnEvent[] = [];
  const order: string[] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      events.push(event);
      order.push(event.type);
      if (event.type === "chat" || event.type === "usage")
        throw new Error("private input");
    },
    onLine: (_, frame) => order.push("raw " + frame!.kind),
  });
  const reader = session.events[Symbol.asyncIterator]();
  const raw = reader.next();
  line(messageStart(true));
  assert.deepEqual((await raw).value, adapter.events(messageStart(true)));
  line(messageStart(true, true));
  line(
    '{"type":"assistant","message":{"id":"auto","model":"chosen","usage":{"input_tokens":7}}}',
  );
  line(
    '{"type":"stream_event","event":{"type":"message_delta","usage":{"output_tokens":12}}}',
  );
  line(success);
  await session.close();
  assertTurnRules(events, []);
  assert.deepEqual(order, [
    "turn.started",
    "chat",
    "usage",
    "raw usage",
    "usage",
    "raw usage",
    "usage",
    "raw usage",
    "usage",
    "raw usage",
    "turn.ended",
    "raw result",
  ]);
  const header = (seq: number) => ({
    seq,
    type: "usage",
    sessionId: "dispatch",
    at: events[seq].at,
  });
  const start = {
    from: "start",
    messageId: "auto",
    model: null,
    usage: { input_tokens: 1 },
  };
  assert.deepEqual(events.slice(2, 6), [
    { ...header(2), ...start },
    { ...header(3), ...start, child: true },
    {
      ...header(4),
      from: "message",
      messageId: "auto",
      model: "chosen",
      usage: { input_tokens: 7 },
    },
    {
      ...header(5),
      from: "delta",
      messageId: "",
      model: null,
      usage: { output_tokens: 12 },
    },
  ]);
  assert.equal(warn.mock.callCount(), 5);
  assert.deepEqual(warn.mock.calls[1].arguments, [
    "Provider event reader failed: usage",
  ]);
});

void test("each result line has one matching end before onLine except an automatic result skipped during effort", async () => {
  const ends: TurnEvent[] = [];
  const lines: [string, TurnEvent[]][] = [];
  const { session, line } = await fixture(undefined, {
    onEvent(event) {
      if (event.type === "turn.ended") ends.push(event);
    },
    onLine(_, frame) {
      if (frame?.kind === "result") lines.push([frame.subtype, ends.splice(0)]);
    },
  });
  line(success);
  await session.send("first", turn);
  await session.send("second", turn);
  line(success);
  await session.cancel();
  line(failure);
  line(messageStart(false));
  const behindAuto = session.configure({ ...turn, effort: "high" });
  line(failure);
  line(success);
  await behindAuto;
  const pending = session.configure(turn);
  line(messageStart(true, false, "second-auto"));
  line(success);
  line(messageStart(false, false, "third-auto"));
  line(failure);
  line(failure);
  await assert.rejects(pending);
  await session.send("unfinished", { ...turn, effort: null });
  await session.close();

  assert.deepEqual(
    lines.map(([code]) => code),
    [
      "success",
      "success",
      "error",
      "error",
      "success",
      "success",
      "error",
      "error",
    ],
  );
  assert.deepEqual(
    lines.map(([, events]) =>
      events.map((event) => ("code" in event ? event.code : undefined)),
    ),
    [
      ["success"],
      ["success"],
      ["error"],
      ["error"],
      ["success"],
      [],
      [],
      ["error"],
    ],
  );
  assert.equal(ends.length, 1);
  assert.equal("code" in ends[0], false);
});

void test("result metadata preserves zero cost and the main model window and is absent on child exit", async () => {
  const { session, events, line, exit } = await observed();
  const first = await session.send("first", turn);
  line('{"type":"assistant","message":{"model":"main"}}');
  line(
    '{"type":"assistant","parent_tool_use_id":"task","message":{"model":"child"}}',
  );
  line(
    JSON.stringify({
      type: "result",
      subtype: "error_max_budget_usd",
      is_error: true,
      total_cost_usd: 0,
      modelUsage: {
        main: { contextWindow: 200000 },
        child: { contextWindow: 1000000 },
      },
    }),
  );
  line(success);
  const last = await session.send("unfinished", turn);
  exit({ code: 3, signal: null });
  await Promise.resolve();
  const ends = events.filter((event) => event.type === "turn.ended");
  assert.equal(ends.length, 3);
  assert.partialDeepStrictEqual(ends[0], {
    code: "error_max_budget_usd",
    status: "failed",
    costTotalUsd: 0,
    contextMax: 200000,
  });
  assert.equal(ends[1].code, "success");
  assert.equal(ends[2].failure?.kind, "transport");
  assert.equal("code" in ends[2], false);
  for (const end of ends.slice(1)) {
    assert.equal("costTotalUsd" in end, false);
    assert.equal("contextMax" in end, false);
  }
  assertTurnRules(events, [first.turnId, last.turnId]);
});

for (const when of ["before", "after"]) {
  void test(`a repeated usage start ${when} /effort cannot steal its result`, async () => {
    const { session, line, events, current } = await observed();
    const first = await session.send("first", turn);
    line(messageStart(false));
    line(success);
    if (when === "before") line(messageStart(true));
    const configured = session.configure({ ...turn, effort: "high" });
    if (when === "after") line(messageStart(true));
    line(success);
    assert.equal(current.effort, "high");
    await configured;
    assert.deepEqual(
      events
        .filter(isTurnEvent)
        .map((event) =>
          event.type === "turn.started" ? event.source : event.status,
        ),
      ["chat", "completed", "auto", "completed"],
    );
    await session.close();
    assertTurnRules(events, [first.turnId]);
  });
}

test("remove echoed credentials before reading Claude output or reporting an exit", async () => {
  const seen: unknown[] = [];
  const f = await fixture(adapter.history, {
    redactTools: (text) => text.replaceAll("Bearer sample", "[redacted]"),
    onLine: (text) => seen.push(text),
    onExit: (exit) => seen.push(exit),
  });
  f.line(JSON.stringify({ type: "result", result: "Bearer sample" }));
  f.exit({ code: 1, signal: null, stderr: "Bearer sample" });
  await f.session.close();
  assert.equal(seen.length, 2);
  assert.doesNotMatch(JSON.stringify(seen), /Bearer sample/);
});
