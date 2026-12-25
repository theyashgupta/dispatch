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
    item?: { [key: string]: unknown; id: string; content?: { text: string }[] };
    delta?: string;
    itemId?: string;
    turn?: { id: string; status?: string; error?: unknown };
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
  ["a-late", 8496],
  ["b-deny", 6236],
  ["c-cancel", 3069],
  ["d-resume", 3517],
  ["e2-tools", 10547],
  ["e3-cancel", 10309],
] as const) {
  void test(name + " maps the recorded events and records", () => {
    const messages = fixture(name);
    const nativeId = messages[0].result?.thread?.id;
    const turnId = messages.find((m) => m.method === "turn/completed")?.params
      .turn?.id;
    assert.ok(nativeId && turnId);
    const { push, check, mapper } = run(
      nativeId,
      ["a-chat", "a-late", "c-cancel", "d-resume"].includes(name),
    );
    if (name === "c-cancel") {
      const prior = fixture("a-chat")
        .filter((m) => m.method === "thread/tokenUsage/updated")
        .at(-1);
      const usage = prior?.params.tokenUsage as {
        total: NonNullable<Parameters<typeof mapper.restore>[0]["total"]>;
      };
      mapper.restore({ at, n: 1, total: usage.total });
    }
    messages.forEach(push);
    const events: object[] = [];
    const chat: object[] = [];
    const usage: object[] = [];
    const session = { type: "session", nativeId, model };
    events.push(session);
    usage.push({ model });
    if (name === "d-resume")
      usage.push({ model, contextMax, tokens: tokens(85, 12170, 13) });
    if (name !== "a-chat" && name !== "a-late") {
      events.push(session);
      usage.push({ model });
    }
    const terminal = name === "c-cancel" || name === "a-late";
    events.push({
      type: "turn.started",
      turnId,
      source: terminal ? "terminal" : "chat",
    });
    const items = messages
      .filter((m) => m.method === "item/started")
      .map((m) => m.params.item);
    const user = items[0];
    if (name !== "a-late")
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
      case "a-late":
        tool(0, "Bash", "", "1");
        meter(56, 12117, 37);
        assistant(1, "The command was rejected and did not run.");
        meter(141, 24287, 50, tokens(85, 12170, 13));
        break;
      case "a-chat":
      case "b-deny": {
        const a = name === "a-chat";
        assistant(1, a ? "I’ll run it once." : "I’ll run the command once.");
        tool(2, "Bash", "", a ? "1" : "0");
        if (a) meter(56, 12117, 37);
        else meter(2181, 9856, 38);
        assistant(3, "The command was rejected and did not run.");
        if (a) meter(141, 24287, 50, tokens(85, 12170, 13));
        else meter(2267, 21890, 51, tokens(86, 12034, 13));
        break;
      }
      case "c-cancel":
        assistant(1);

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
void test("hand written from schema rate limit windows apply to one failed turn", () => {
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
    failure: {
      kind: "limit",
      code: "other",
      message: "Error",
      retry: "at",
      retryAt: "1970-01-01T00:00:01.000Z",
    },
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

const threadId = "thread";
const turnId = "t";
const complete = {
  method: "turn/completed",
  params: { threadId, turn: { id: turnId, status: "completed" } },
};
const start = {
  method: "turn/started",
  params: { threadId, turn: { id: turnId } },
};
const delta = {
  method: "item/agentMessage/delta",
  params: { threadId, turnId, itemId: "m", delta: "hi" },
};
const terminal = { type: "turn.started", turnId, source: "terminal" };
const success = {
  type: "turn.ended",
  turnId,
  status: "completed",
  code: "success",
};
void test("a late client adopts a turn on its first live message", () => {
  for (const first of [
    {
      method: "item/started",
      params: {
        threadId,
        turnId,
        item: { type: "agentMessage", id: "m", text: "" },
      },
    },
    {
      method: "item/commandExecution/requestApproval",
      id: 0,
      params: { threadId, turnId, itemId: "b", command: "example" },
    },
    delta,
    complete,
  ]) {
    const { push, check } = run(threadId);
    push(first);
    push(complete);
    const { events } = check([]);
    assert.deepEqual([events[0], events.at(-1)], [terminal, success]);
    if (first !== complete) assert.equal(events.length, 3);
  }
});
void test("a delta without a start creates an assistant record", () => {
  const { push, check } = run(threadId);
  [start, delta, delta, complete].forEach(push);
  assert.deepEqual(check([]).chat.slice(0, 2), [
    { type: "assistant", op: "new", id: "m:0", text: "hi" },
    { op: "append", id: "m:0", text: "hi" },
  ]);
});
void test("a socket end still permits later transcript updates", () => {
  const { push, check, consume, mapper } = run(threadId);
  push(start);
  consume(mapper.onFailure(failure("transport", "closed", "Lost")));
  push(delta);
  push({
    method: "item/completed",
    params: {
      threadId,
      turnId,
      item: { type: "agentMessage", id: "m", text: "hi!" },
    },
  });
  push(complete);
  const { events, chat } = check([]);
  assert.equal(events.length, 2);
  assert.deepEqual(chat.slice(1), [
    { type: "assistant", id: "m:0", text: "hi", op: "new" },
    { type: "assistant", id: "m:0", text: "hi!", op: "set" },
  ]);
});
void test("a new start retires the stale turn once even after a cancel", () => {
  const { push, check, mapper } = run(threadId);
  push({ method: "turn/started", params: { threadId, turn: { id: "old" } } });
  mapper.cancel();
  [start, start, complete].forEach(push);
  const { events } = check([]);
  assert.deepEqual(events, [
    { ...terminal, turnId: "old" },
    {
      type: "turn.ended",
      turnId: "old",
      status: "failed",
      code: "lost",
      failure: {
        kind: "transport",
        code: "lost",
        retry: "now",
        message: "The Codex turn was lost.",
      },
    },
    terminal,
    success,
  ]);
});
void test("a gap adds final results and longer reasoning only once", () => {
  const { consume, mapper, check, push } = run(threadId);
  push(start);
  for (const item of [
    {
      id: "b",
      type: "commandExecution",
      command: "example",
      status: "inProgress",
    },
    { id: "r", type: "reasoning", summary: ["a"] },
  ])
    push({ method: "item/started", params: { threadId, turnId, item } });
  function gap(output: string, summary: string) {
    consume(
      mapper.gap({
        id: turnId,
        status: "completed",
        items: [
          {
            id: "b",
            type: "commandExecution",
            command: "example",
            status: "completed",
            aggregatedOutput: output,
          },
          { id: "r", type: "reasoning", summary: [summary] },
        ],
      }),
    );
  }

  gap("answer", "abc");
  gap("answer", "abc");
  gap("no", "ab");
  const { chat, events } = check([]);
  assert.deepEqual(
    chat.map((c) => [c.id, c.op]),
    [
      ["b", "new"],
      ["r", "new"],
      ["b", "set"],
      ["r", "set"],
      ["t:turn", "new"],
    ],
  );
  const bash = { kind: "tool", label: "Bash", detail: "example" };
  assert.deepEqual(events, [
    terminal,
    { type: "activity", turnId, items: [bash] },
    {
      type: "activity",
      turnId,
      items: [bash, { kind: "model", label: "Thinking", thinking: true }],
    },
    success,
  ]);
});
void test("null limit fields preserve the window and failure kind", () => {
  const { push, check } = run(threadId);
  push(start);
  for (const rateLimits of [
    {
      rateLimitReachedType: "rate_limit_reached",
      secondary: { usedPercent: 99, windowDurationMins: 10080, resetsAt: null },
    },
    { rateLimitReachedType: null, secondary: null },
  ]) {
    push({ method: "account/rateLimits/updated", params: { rateLimits } });
  }
  push({
    method: "turn/completed",
    params: {
      threadId,
      turn: {
        id: turnId,
        status: "failed",
        error: { message: "Error", codexErrorInfo: "other" },
      },
    },
  });
  const { events, usage } = check([]);
  assert.deepEqual(usage.at(-1), {
    windows: [{ label: "Week", percent: 99, resetsAt: null }],
  });
  assert.deepEqual(events[1], {
    type: "turn.ended",
    turnId,
    status: "failed",
    code: "other",
    failure: { kind: "limit", code: "other", message: "Error", retry: "at" },
  });
});
void test("raw file additions and deletions count all lines", () => {
  const { push, check } = run(threadId);
  push(start);
  push({
    method: "item/completed",
    params: {
      threadId,
      turnId,
      item: {
        id: "f",
        type: "fileChange",
        changes: [
          { kind: { type: "add" }, diff: "a\n\nb\n" },
          { kind: { type: "delete" }, diff: "c\nd" },
          { kind: { type: "update" }, diff: "+new\n-old" },
        ],
      },
    },
  });
  push(complete);
  const [file] = check([]).chat;
  assert.ok(
    file.op === "new" && file.type === "tool" && file.detail.kind === "edit",
  );
  assert.deepEqual([file.detail.added, file.detail.removed], [4, 3]);
});

void test("running history only supplies user input and finished items", () => {
  const { mapper, consume, check, push } = run(threadId);
  consume(
    mapper.gap({
      id: turnId,
      status: "inProgress",
      items: [
        { id: "u", type: "userMessage", content: [] },
        { id: "m", type: "agentMessage", text: "draft", completedAtMs: null },
        { id: "a", type: "agentMessage", text: "done", completedAtMs: 1 },
        { id: "b", type: "reasoning", summary: ["done"], completedAtMs: 0 },
        { id: "r", type: "reasoning", summary: ["draft"] },
        { id: "tool", type: "commandExecution", status: "inProgress" },
        {
          id: "done",
          type: "commandExecution",
          status: "completed",
          aggregatedOutput: "ok",
        },
      ],
    }),
  );
  push(delta);
  push(complete);
  assert.deepEqual(
    check([]).chat.map((c) => [c.id, c.op]),
    [
      ["u", "new"],
      ["a:0", "new"],
      ["b", "new"],
      ["done", "new"],
      ["m:0", "new"],
      ["t:turn", "new"],
    ],
  );
});
void test("a failed socket cannot adopt another live or listed turn", () => {
  for (const listed of [true, false]) {
    const { mapper, consume, push, check } = run(threadId);
    consume(mapper.onFailure(failure("transport", "closed", "Lost")));
    if (listed)
      consume(mapper.gap({ id: turnId, status: "inProgress", items: [] }));
    push(delta);
    push(complete);
    assert.deepEqual(check([]).events, []);
  }
});
void test("an approval can still open for the disconnected turn", () => {
  const { mapper, consume, push, check } = run(threadId);
  push(start);
  consume(mapper.onFailure(failure("transport", "closed", "Lost")));
  push({
    method: "item/commandExecution/requestApproval",
    id: 1,
    params: { turnId, threadId, itemId: "b", command: "example" },
  });
  assert.deepEqual(check([]).events.at(-1), {
    type: "request.opened",
    turnId,
    toolUseId: "b",
    requestId: "1",
    toolName: "Bash",
    input: { command: "example" },
    description: "",
    suggestions: [],
  });
});
void test("live messages retire a stale turn before its successor", () => {
  for (const first of [
    delta,
    complete,
    {
      method: "item/commandExecution/requestApproval",
      id: 2,
      params: { threadId, turnId, itemId: "b" },
    },
  ]) {
    const { check, push } = run(threadId);
    push({ method: "turn/started", params: { threadId, turn: { id: "old" } } });
    push(first);
    push(complete);
    const { events } = check([]);
    assert.deepEqual(events[1], {
      type: "turn.ended",
      turnId: "old",
      status: "failed",
      code: "lost",
      failure: {
        kind: "transport",
        code: "lost",
        message: "The Codex turn was lost.",
        retry: "now",
      },
    });
    assert.deepEqual(events.at(-1), success);
  }
});
void test("each turn starts counting from its first changed call", () => {
  const { check, push } = run(threadId);
  const count = (n: number) => ({
    inputTokens: n,
    cachedInputTokens: 0,
    outputTokens: 0,
  });
  for (const [id, totals] of [
    ["a", [10]],
    ["b", [10, 80, 85]],
  ] as const) {
    push({ method: "turn/started", params: { threadId, turn: { id } } });
    for (const n of totals)
      push({
        method: "thread/tokenUsage/updated",
        params: {
          threadId,
          turnId: id,
          tokenUsage: { total: count(n), last: count(5) },
        },
      });
    push({
      method: "turn/completed",
      params: { threadId, turn: { id, status: "completed" } },
    });
  }
  const { events } = check([]);
  assert.deepEqual(
    events
      .filter((e) => e.type === "usage")
      .map(
        (e) =>
          (e as { type: string; usage: { input_tokens: number } }).usage
            .input_tokens,
      ),
    [5, 5, 10],
  );
});
void test("hand written from schema known errors beat a remembered rate limit", () => {
  const { check, push } = run(threadId);
  const [begin, error, end] = fixture("hand-from-schema-failures").slice(3, 6);
  push(begin);
  push({
    method: "account/rateLimits/updated",
    params: { rateLimits: { rateLimitReachedType: "rate_limit_reached" } },
  });
  push(error);
  push(end);
  assert.deepEqual(check([]).events.at(-1), {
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
});

void test("older usage and rerouting before fill leave the logged turn open", () => {
  const { mapper, push, check, consume } = run(threadId);
  mapper.restore({ n: 1, at, turnId: "t2", event: { type: "turn.started" } });
  const counts = { inputTokens: 10, cachedInputTokens: 0, outputTokens: 2 };
  push({
    method: "thread/tokenUsage/updated",
    params: {
      threadId,
      turnId: "t1",
      tokenUsage: { total: counts, last: counts },
    },
  });
  push({
    method: "model/rerouted",
    params: { threadId, turnId: "t1", toModel: "m" },
  });
  consume(mapper.gap({ id: "t2", status: "inProgress", items: [] }));
  assert.deepEqual(check([]), {
    events: [{ type: "session", nativeId: threadId, model: "m" }],
    chat: [],
    usage: [{ model: "m" }],
  });
});
for (const resume of [true, false]) {
  void test(
    "a " +
      (resume ? "resume reply" : "new turn start") +
      " restores recording after socket failure",
    () => {
      const { mapper, push, check, consume } = run(threadId);
      consume(mapper.onFailure(failure("transport", "closed", "Lost")));
      if (resume)
        consume(
          mapper.reply("thread/resume", {
            thread: { id: threadId },
            model: "m",
          }),
        );
      else push(start);
      push(delta);
      push(complete);
      assert.deepEqual(check([]).events.slice(-3), [
        terminal,
        { type: "chat", turnId, text: "hi", index: 0 },
        success,
      ]);
    },
  );
}

void test("the exhausted window supplies the reset even when another window resets later", () => {
  for (const resetsAt of [2, null, 1e20, undefined]) {
    const { push, check } = run("thread");
    const [first, error, end] = fixture("hand-from-schema-failures").slice(
      21,
      24,
    );
    push(first);
    push({
      method: "account/rateLimits/updated",
      params: {
        rateLimits: {
          rateLimitReachedType: "rate_limit_reached",
          primary: { windowDurationMins: 300, usedPercent: 20, resetsAt: 100 },
          secondary: { windowDurationMins: 10080, usedPercent: 100, resetsAt },
        },
      },
    });
    push(error);
    push(end);
    assert.deepEqual(check([]).events[1], {
      type: "turn.ended",
      turnId: "7",
      status: "failed",
      code: "other",
      failure: {
        kind: "limit",
        code: "other",
        message: "Error",
        retry: "at",
        ...(resetsAt === 2 ? { retryAt: "1970-01-01T00:00:02.000Z" } : {}),
      },
    });
  }
});
