import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { assertTurnRules } from "../../../test-support/turn-conformance.js";
import { createCodexEvents } from "./codex-events.js";
import type { CodexLogLine } from "./codex-log.js";
import { failure } from "./codex-protocol.js";

const fixtures = new URL("../../../test-support/fixtures/", import.meta.url);
const schema = JSON.parse(
  readFileSync(new URL("codex-schema-methods.json", fixtures), "utf8"),
) as Record<string, string[]>;
const at = "2026-01-01T00:00:00.000Z";
type Message = {
  method: string;
  id?: number;
  params: Record<string, unknown> & {
    item?: { id: string; content?: { text: string }[] };
    delta?: string;
    itemId?: string;
    turn?: { id: string; status?: string };
  };
  result?: { thread?: { id: string }; turn?: { id: string } };
};
function fixture(name: string) {
  return readFileSync(
    new URL("codex-turns/" + name + ".jsonl", fixtures),
    "utf8",
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Message);
}
function run(threadId: string, resume = false) {
  const mapper = createCodexEvents(threadId);
  const rows: CodexLogLine[] = [];
  function consume(batch: Iterable<Omit<CodexLogLine, "at" | "n">>) {
    for (const row of batch) {
      const line = { ...row, n: rows.length + 1, at };
      rows.push(line);
      mapper.restore(line);
    }
  }
  function push(m: Message) {
    if (m.result) {
      const method = m.result.turn
        ? "turn/start"
        : m.result.thread
          ? resume
            ? "thread/resume"
            : "thread/start"
          : "thread/turns/list";
      assert.ok(schema.clientRequests.includes(method));
      consume(mapper.reply(method, m.result, threadId));
    } else {
      assert.ok(
        schema[
          m.id === undefined ? "notifications" : "serverRequests"
        ].includes(m.method),
        m.method,
      );
      consume(mapper.push(m));
    }
  }
  function check(sent: string[]) {
    const events = rows.flatMap((r) => (r.event ? [r.event] : []));
    assertTurnRules(
      events.map((event, seq) => ({
        ...event,
        seq,
        at,
        sessionId: "dispatch",
      })) as Parameters<typeof assertTurnRules>[0],
      sent,
    );
    return {
      events,
      chat: rows.flatMap((r) => (r.chat ? [r.chat] : [])),
      usage: rows.flatMap((r) => (r.usage ? [r.usage] : [])),
    };
  }
  return { push, check, mapper, consume };
}
const model = "gpt-6.3-astra";
const contextMax = 258400;
function tokens(input: number, cacheRead: number, output: number) {
  return { input, cacheRead, output, cacheWrite: 0 };
}

for (const [name, durationMs] of [
  ["a-chat", 8496],
  ["b-deny", 6236],
  ["c-cancel", 3069],
  ["d-resume", 3517],
  ["e2-tools", 10547],
  ["e3-cancel", 10309],
] as const) {
  void test(name + " maps the recorded events and records", () => {
    const messages = fixture(name);
    const nativeId = messages[0].result?.thread?.id;
    const turnId = messages.find((m) => m.method === "turn/started")?.params
      .turn?.id;
    assert.ok(nativeId && turnId);
    const { push, check } = run(
      nativeId,
      ["a-chat", "c-cancel", "d-resume"].includes(name),
    );
    messages.forEach(push);
    const events: object[] = [];
    const chat: object[] = [];
    const usage: object[] = [];
    const session = { type: "session", nativeId, model };
    events.push(session);
    usage.push({ model });
    if (name === "d-resume")
      usage.push({ model, contextMax, tokens: tokens(85, 12170, 13) });
    if (name !== "a-chat") {
      events.push(session);
      usage.push({ model });
    }
    const terminal = name === "c-cancel";
    events.push({
      type: "turn.started",
      turnId,
      source: terminal ? "terminal" : "chat",
    });
    const items = messages
      .filter((m) => m.method === "item/started")
      .map((m) => m.params.item);
    const user = items[0];
    chat.push({
      op: "new",
      id: user?.id,
      type: "user",
      text: user?.content?.[0].text,
    });
    function assistant(index: number, final?: string) {
      const key = items[index]?.id;
      const id = key + ":0";
      events.push({ type: "chat", turnId, id: key });
      chat.push({ type: "assistant", op: "new", id, text: "" });
      for (const m of messages)
        if (m.method === "item/agentMessage/delta" && m.params.itemId === key) {
          events.push({ type: "chat", turnId, index: 0, text: m.params.delta });
          chat.push({ op: "append", id, text: m.params.delta });
        }
      if (final) chat.push({ type: "assistant", op: "set", id, text: final });
    }
    function meter(
      input: number,
      read: number,
      output: number,
      last = tokens(input, read, output),
    ) {
      events.push({
        type: "usage",
        turnId,
        model,
        from: "message",
        messageId: turnId,
        usage: {
          input_tokens: input,
          cache_read_input_tokens: read,
          cache_creation_input_tokens: 0,
          output_tokens: output,
        },
      });
      usage.push({ model, contextMax, tokens: last });
    }
    function tool(
      index: number,
      label: string,
      output?: string,
      requestId?: string,
    ) {
      const id = items[index]?.id;
      const bash = label === "Bash";
      const summary = bash ? "example" : label;
      const body = {
        type: "tool",
        id,
        name: label,
        summary,
        detail: bash
          ? { kind: "bash", command: summary }
          : {
              kind: "other",
              input: JSON.stringify({
                task: output === undefined ? "HOLD" : "say your word",
              }),
            },
      };
      events.push({
        type: "activity",
        turnId,
        items: [{ kind: "tool", label, detail: summary }],
      });
      chat.push({ ...body, op: "new" });
      if (requestId) {
        events.push(
          {
            type: "request.opened",
            turnId,
            requestId,
            toolUseId: id,
            toolName: label,
            input: { command: summary },
            description: "",
            suggestions: [],
          },
          { type: "request.resolved", turnId, requestId },
        );
      }
      if (output !== undefined) {
        events.push({ type: "activity", turnId, items: [] });
        chat.push({
          ...body,
          op: "set",
          result: {
            text: output,
            truncated: false,
            isError: !!requestId,
            ...(requestId && { decision: "deny" }),
          },
        });
      }
    }
    switch (name) {
      case "a-chat":
      case "b-deny": {
        const a = name === "a-chat";
        assistant(1, a ? "I’ll run it once." : "I’ll run the command once.");
        tool(2, "Bash", "", a ? "1" : "0");
        if (a) meter(2323, 34007, 88, tokens(56, 12117, 37));
        else meter(2181, 9856, 38);
        assistant(3, "The command was rejected and did not run.");
        if (a) meter(2408, 46177, 101, tokens(85, 12170, 13));
        else meter(2267, 21890, 51, tokens(86, 12034, 13));
        break;
      }
      case "c-cancel":
        assistant(1);
        meter(2408, 46177, 101, tokens(85, 12170, 13));
        break;
      case "d-resume":
        assistant(1, "denied-file.txt\nsecond-file.txt");
        meter(362, 12295, 12);
        break;
      case "e2-tools":
        assistant(1, "I’ll read the README, then call both tools in order.");
        tool(2, "Bash", "# Spike repo\n");
        meter(12855, 0, 62);
        tool(3, "delegate", "stub-claude: word sampleA");
        tool(4, "dispatch_delegate", "stub-dynamic: word sampleB");
        meter(13020, 12852, 102, tokens(165, 12852, 40));
        assistant(5, "Spike repo - sampleA-a - sampleB-b");
        meter(13115, 25866, 116, tokens(95, 13014, 14));
        break;
      case "e3-cancel":
        assistant(
          1,
          "I’ll call `dispatch.delegate` once with `HOLD` and wait for its result.",
        );
        meter(2910, 9856, 53);
        tool(2, "delegate");
        meter(3062, 22619, 79, tokens(152, 12763, 26));
        break;
    }
    events.push({
      type: "turn.ended",
      turnId,
      ...(name.endsWith("cancel")
        ? { status: "cancelled", code: "interrupted" }
        : { status: "completed", code: "success", contextMax }),
    });
    chat.push({ type: "turn", op: "new", id: turnId + ":turn", durationMs });
    assert.deepEqual(check(terminal ? [] : [turnId]), { events, chat, usage });
  });
}
void test("hand written from schema maps each failure kind and retry", () => {
  const { push, check } = run("thread");
  fixture("hand-from-schema-failures").forEach(push);
  const events: object[] = [];
  const chat: object[] = [];
  for (const [i, [code, kind, retry]] of [
    ["usageLimitExceeded", "limit", "at"],
    ["unauthorized", "auth", "now"],
    ["contextWindowExceeded", "context", "now"],
    ["serverOverloaded", "busy", "now"],
    ["cyberPolicy", "policy", "now"],
    ["responseStreamDisconnected", "transport", "now"],
    ["sandboxError", "sandbox", "now"],
    ["other", "other", "now"],
    ["sessionBudgetExceeded", "other", "no"],
    ["apiKeySpendLimitExceeded", "other", "no"],
    ["projectSpendLimitExceeded", "other", "no"],
    ["organizationSpendLimitExceeded", "other", "no"],
    ["gatewaySpendLimitExceeded", "other", "no"],
  ].entries()) {
    const turnId = String(i);
    events.push(
      { type: "turn.started", turnId, source: "terminal" },
      {
        type: "turn.ended",
        turnId,
        status: "failed",
        code,
        failure: { kind, code, message: "Error", retry },
      },
    );
    chat.push(
      { op: "new", id: turnId + ":error", type: "error", text: "Error" },
      { op: "new", id: turnId + ":turn", type: "turn" },
    );
  }
  assert.deepEqual(check([]), { events, chat, usage: [] });
});
void test("socket failure ends only the current turn once", () => {
  for (const cancel of [true, false]) {
    const { push, check, mapper, consume } = run("a");
    push({
      method: "turn/started",
      params: { threadId: "b", turn: { id: "foreign" } },
    });
    push({
      method: "turn/started",
      params: { threadId: "a", turn: { id: "t" } },
    });
    if (cancel) mapper.cancel();
    consume(mapper.onFailure(failure("transport", "closed", "Lost")));
    push({
      method: "turn/completed",
      params: { threadId: "a", turn: { id: "t", status: "completed" } },
    });
    const { events, chat } = check([]);
    assert.deepEqual(chat, [
      { id: "t:error", op: "new", type: "error", text: "Lost" },
    ]);
    assert.deepEqual(events.at(-1), {
      type: "turn.ended",
      turnId: "t",
      ...(cancel
        ? { status: "cancelled", code: "interrupted" }
        : {
            status: "failed",
            code: "closed",
            failure: {
              kind: "transport",
              code: "closed",
              message: "Lost",
              retry: "now",
            },
          }),
    });
  }
});
void test("hand written from schema maps concurrent activities, approval and rerouting", () => {
  const { push, check } = run("thread");
  fixture("hand-from-schema-items").forEach(push);
  const turnId = "t";
  const thinking = { kind: "model", label: "Thinking", thinking: true };
  const search = { kind: "tool", label: "WebSearch", detail: "example" };
  const edit = { kind: "tool", label: "Edit", detail: "/repo" };
  const activity = (...items: object[]) => ({
    type: "activity",
    turnId,
    items,
  });
  const web = {
    type: "tool",
    id: "s",
    summary: "example",
    name: "WebSearch",
    detail: { kind: "search", pattern: "example" },
  };
  const file = {
    type: "tool",
    id: "f",
    summary: "/repo",
    name: "Edit",
    detail: {
      kind: "edit",
      path: "/repo",
      added: 1,
      removed: 0,
      hunks: [],
      truncated: true,
    },
  };
  const result = { text: "", truncated: false, isError: false };
  assert.deepEqual(check([]), {
    events: [
      { type: "turn.started", turnId, source: "terminal" },
      { type: "session", model: "m2", nativeId: "thread" },
      activity(thinking),
      activity(thinking, search),
      activity(search),
      activity(),
      activity(edit),
      {
        type: "request.opened",
        turnId,
        toolName: "Edit",
        requestId: "3",
        toolUseId: "f",
        input: { path: "/repo" },
        description: "edit",
        suggestions: [],
      },
      { type: "request.resolved", turnId, requestId: "3" },
      activity(),
      { type: "turn.ended", turnId, status: "completed", code: "success" },
    ],
    chat: [
      { type: "thinking", id: "r", op: "new", text: "" },
      { ...web, op: "new" },
      { type: "thinking", id: "r", op: "set", text: "summary" },
      { ...web, op: "set", result },
      { ...file, op: "new" },
      { ...file, op: "set", result: { ...result, text: "+text" } },
      { type: "compaction", op: "new", id: "c" },
      { type: "unknown", op: "new", id: "p", entryType: "plan" },
      { type: "turn", op: "new", id: "t:turn" },
    ],
    usage: [{ model: "m2" }],
  });
});
void test("rate limit windows apply to one failed turn", () => {
  const { push, check } = run("thread");
  const [start, error, end] = fixture("hand-from-schema-failures").slice(
    21,
    24,
  );
  push(start);
  push({
    method: "account/rateLimits/updated",
    params: {
      rateLimits: {
        rateLimitReachedType: "rate_limit_reached",
        primary: { windowDurationMins: 300, usedPercent: 100, resetsAt: 1 },
      },
    },
  });
  push(error);
  push(end);
  fixture("hand-from-schema-failures").slice(3, 6).forEach(push);
  const { events, usage } = check([]);
  assert.deepEqual(events[1], {
    type: "turn.ended",
    turnId: "7",
    status: "failed",
    code: "other",
    failure: { kind: "limit", code: "other", message: "Error", retry: "at" },
  });
  assert.deepEqual(events[3], {
    type: "turn.ended",
    turnId: "1",
    status: "failed",
    code: "unauthorized",
    failure: {
      kind: "auth",
      code: "unauthorized",
      message: "Error",
      retry: "now",
    },
  });
  assert.deepEqual(usage, [
    {
      windows: [
        { label: "5h", percent: 100, resetsAt: "1970-01-01T00:00:01.000Z" },
      ],
    },
  ]);
});
