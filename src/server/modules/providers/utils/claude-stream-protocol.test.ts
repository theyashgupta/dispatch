import test from "node:test";
import assert from "node:assert/strict";
import {
  answerLine,
  controlErrorLine,
  controlRequestLine,
  readBackgroundWork,
  parseStreamLine,
  requestState,
  resultState,
  sessionRules,
  setModelLine,
  toPendingRequest,
  turnCost,
  userMessageLine,
} from "./claude-stream-protocol.js";

const AT = "2026-12-09T00:00:00.000Z";

const ADD_RULE = {
  type: "addRules",
  rules: [{ toolName: "Bash", ruleContent: "ls -1" }],
  behavior: "allow",
  destination: "localSettings",
};
const SET_MODE = {
  type: "setMode",
  mode: "acceptEdits",
  destination: "session",
};

function requestFrame(
  toolName: string,
  input: Record<string, unknown>,
  suggestions?: unknown[],
) {
  const frame = parseStreamLine(
    JSON.stringify({
      type: "control_request",
      request_id: "req-1",
      request: {
        subtype: "can_use_tool",
        tool_name: toolName,
        input,
        tool_use_id: "toolu_1",
        ...(suggestions ? { permission_suggestions: suggestions } : {}),
      },
    }),
  );
  assert.equal(frame?.kind, "request");
  return frame;
}

function responseOf(line: string | null): Record<string, unknown> {
  assert.ok(line !== null && line.endsWith("\n"));
  const parsed = JSON.parse(line) as {
    type: string;
    response: {
      subtype: string;
      request_id: string;
      response: Record<string, unknown>;
    };
  };
  assert.equal(parsed.type, "control_response");
  assert.equal(parsed.response.subtype, "success");
  assert.equal(parsed.response.request_id, "req-1");
  return parsed.response.response;
}

void test("an unknown stream frame does not signal an error or stop", () => {
  assert.deepEqual(parseStreamLine('{"type":"sample-frame"}'), {
    kind: "other",
  });
});

void test("parseStreamLine maps the probed frame types", () => {
  assert.equal(parseStreamLine("not json"), null);
  assert.equal(parseStreamLine("[1]"), null);
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "system",
        subtype: "init",
        session_id: "s-1",
        model: "m",
        permissionMode: "default",
      }),
    ),
    { kind: "init", sessionId: "s-1", model: "m" },
  );
  for (const type of [
    "stream_event",
    "assistant",
    "user",
    "control_response",
  ]) {
    assert.deepEqual(parseStreamLine(JSON.stringify({ type })), {
      kind: "other",
    });
  }
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({ type: "system", subtype: "hook_started" }),
    ),
    { kind: "other" },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({ type: "control_cancel_request", request_id: "r" }),
    ),
    { kind: "cancel", requestId: "r" },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "rate_limit_event",
        rate_limit_info: { status: "rejected" },
      }),
    ),
    { kind: "rate_limit", status: "rejected" },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "control_request",
        request_id: "r2",
        request: { subtype: "mcp_message" },
      }),
    ),
    { kind: "unknown_request", requestId: "r2", subtype: "mcp_message" },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "result",
        subtype: "success",
        is_error: false,
        total_cost_usd: 0.25,
      }),
    ),
    {
      kind: "result",
      subtype: "success",
      isError: false,
      totalCostUsd: 0.25,
      text: "",
    },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({ type: "result", subtype: "error_during_execution" }),
    ),
    {
      kind: "result",
      subtype: "error_during_execution",
      isError: true,
      totalCostUsd: null,
      text: "",
    },
  );
  assert.equal(
    (
      parseStreamLine(
        JSON.stringify({
          type: "result",
          subtype: "success",
          is_error: true,
          result: "Not logged in · Please run /login",
        }),
      ) as { text?: string }
    ).text,
    "Not logged in · Please run /login",
  );
});

void test("the stdin builders write one JSON line each", () => {
  const parse = (line: string) => JSON.parse(line) as Record<string, unknown>;
  assert.deepEqual(parse(controlRequestLine("i1", "initialize")), {
    type: "control_request",
    request_id: "i1",
    request: { subtype: "initialize" },
  });
  assert.deepEqual(parse(controlRequestLine("i2", "interrupt")).request, {
    subtype: "interrupt",
  });
  assert.deepEqual(parse(userMessageLine("hi\nthere")), {
    type: "user",
    message: { role: "user", content: "hi\nthere" },
    parent_tool_use_id: null,
    session_id: "",
  });
  assert.equal(userMessageLine("a\nb").split("\n").length, 2);
  assert.deepEqual(parse(controlErrorLine("r", "unsupported")), {
    type: "control_response",
    response: { subtype: "error", request_id: "r", error: "unsupported" },
  });
});

void test("sessionRules keeps allow addRules only and forces the session destination", () => {
  assert.deepEqual(
    sessionRules([
      ADD_RULE,
      SET_MODE,
      { ...ADD_RULE, behavior: "deny" },
      "junk",
      null,
    ]),
    [{ ...ADD_RULE, destination: "session" }],
  );
});

void test("a permission request allows once, for the session, and denies with a message", () => {
  const input = { command: "ls -1", description: "List files" };
  const pending = toPendingRequest(
    requestFrame("Bash", input, [ADD_RULE, SET_MODE]),
    AT,
  );
  assert.equal(pending.view.kind, "permission");
  assert.equal(pending.view.summary, "Bash ls -1");
  assert.equal(pending.view.canAllowSession, true);
  assert.equal(pending.view.sessionRule, "Bash(ls -1)");
  assert.equal(pending.view.input, JSON.stringify(input));
  assert.equal(requestState(pending.view.kind), "permission_prompt");

  assert.deepEqual(responseOf(answerLine(pending, { choice: "allow_once" })), {
    behavior: "allow",
    updatedInput: input,
  });
  assert.deepEqual(
    responseOf(answerLine(pending, { choice: "allow_session" })),
    {
      behavior: "allow",
      updatedInput: input,
      updatedPermissions: [{ ...ADD_RULE, destination: "session" }],
    },
  );
  assert.deepEqual(
    responseOf(
      answerLine(pending, { choice: "deny", message: " Use d.txt instead. " }),
    ),
    { behavior: "deny", message: "Use d.txt instead." },
  );
  assert.deepEqual(responseOf(answerLine(pending, { choice: "deny" })), {
    behavior: "deny",
    message: "The user denied this request.",
  });
  assert.equal(
    answerLine(pending, { choice: "answer", answers: { a: "b" } }),
    null,
  );
});

void test("allow for the session is refused when no allow rule is suggested", () => {
  const pending = toPendingRequest(
    requestFrame("Write", { file_path: "a.txt", content: "x" }, [SET_MODE]),
    AT,
  );
  assert.equal(pending.view.canAllowSession, false);
  assert.equal(pending.view.summary, "Write a.txt");
  assert.equal(answerLine(pending, { choice: "allow_session" }), null);
});

void test("a question keeps its header and the option descriptions", () => {
  const pending = toPendingRequest(
    requestFrame("AskUserQuestion", {
      questions: [
        {
          question: "Which db?",
          header: "Database",
          options: [
            { label: "pg", description: "Postgres, the shared server" },
            { label: "sqlite" },
          ],
          multiSelect: true,
        },
        { question: "Bare?", options: ["yes", "no"] },
      ],
    }),
    AT,
  );
  assert.deepEqual(pending.view.questions, [
    {
      question: "Which db?",
      options: ["pg", "sqlite"],
      id: "0",
      allowOther: true,
      choices: [
        { label: "pg", description: "Postgres, the shared server" },
        { label: "sqlite" },
      ],
      multiSelect: true,
      header: "Database",
      descriptions: ["Postgres, the shared server", ""],
    },
    {
      question: "Bare?",
      options: ["yes", "no"],
      id: "1",
      allowOther: true,
      choices: [{ label: "yes" }, { label: "no" }],
      multiSelect: false,
    },
  ]);
});

void test("a question answers by question text and drops unknown keys", () => {
  const input = {
    questions: [
      {
        question: "Which colour?",
        header: "Colour",
        options: [{ label: "red" }, { label: "blue" }],
        multiSelect: false,
      },
    ],
  };
  const pending = toPendingRequest(requestFrame("AskUserQuestion", input), AT);
  assert.equal(pending.view.kind, "question");
  assert.equal(pending.view.summary, "Question Which colour?");
  assert.deepEqual(pending.view.questions, [
    {
      question: "Which colour?",
      options: ["red", "blue"],
      id: "0",
      allowOther: true,
      choices: [{ label: "red" }, { label: "blue" }],
      multiSelect: false,
      header: "Colour",
    },
  ]);
  assert.equal(pending.view.canAllowSession, false);
  assert.equal(requestState(pending.view.kind), "needs_input");
  assert.deepEqual(
    responseOf(
      answerLine(pending, {
        choice: "answer",
        answers: { "Which colour?": "blue", "Injected?": "yes" },
      }),
    ),
    {
      behavior: "allow",
      updatedInput: { ...input, answers: { "Which colour?": "blue" } },
    },
  );
  assert.equal(
    answerLine(pending, { choice: "answer", answers: { Other: "x" } }),
    null,
  );
  assert.equal(answerLine(pending, { choice: "allow_once" }), null);
  assert.equal(
    (
      responseOf(answerLine(pending, { choice: "deny" })) as {
        behavior: string;
      }
    ).behavior,
    "deny",
  );
});

void test("a plan approves with allow and keeps planning with deny", () => {
  const input = { plan: "Add e.txt containing hello." };
  const pending = toPendingRequest(requestFrame("ExitPlanMode", input), AT);
  assert.equal(pending.view.kind, "plan");
  assert.equal(pending.view.plan, "Add e.txt containing hello.");
  assert.equal(pending.view.summary, "Plan ready for approval");
  assert.equal(requestState(pending.view.kind), "needs_input");
  assert.deepEqual(responseOf(answerLine(pending, { choice: "allow_once" })), {
    behavior: "allow",
    updatedInput: input,
  });
  assert.deepEqual(
    responseOf(
      answerLine(pending, {
        choice: "deny",
        message: "Not yet, plan rejected.",
      }),
    ),
    { behavior: "deny", message: "Not yet, plan rejected." },
  );
  assert.equal(answerLine(pending, { choice: "allow_session" }), null);
});

void test("a permission shows the full command and the offered choices", () => {
  const input = { command: "x".repeat(20 * 1024) };
  const pending = toPendingRequest(requestFrame("Bash", input, [ADD_RULE]), AT);
  assert.equal(pending.view.input, JSON.stringify(input));
  assert.ok(pending.view.summary.length <= 80);
  assert.deepEqual(pending.input, input);
  assert.equal(pending.view.agent, "Claude");
  assert.deepEqual(
    pending.view.options?.map((o) => o.id),
    ["allow_once", "allow_session", "deny"],
  );
});

void test("oversized permission input can only be denied even with a session rule", () => {
  for (const command of ["x".repeat(300 * 1024), "é".repeat(140 * 1024)]) {
    const pending = toPendingRequest(
      requestFrame("Bash", { command }, [ADD_RULE]),
      AT,
    );
    assert.deepEqual(
      pending.view.options?.map((o) => o.id),
      ["deny"],
    );
    assert.equal(pending.view.summary, "");
    assert.equal(
      pending.view.input,
      "Too long to show. Deny it, then ask for a shorter step.",
    );
    assert.equal(answerLine(pending, { choice: "allow_once" }), null);
    assert.equal(answerLine(pending, { choice: "allow_session" }), null);
    assert.equal(
      responseOf(answerLine(pending, { choice: "deny" })).behavior,
      "deny",
    );
  }
});

void test("resultState maps success, interrupt, error and limit", () => {
  const ok = {
    kind: "result" as const,
    subtype: "success",
    isError: false,
    totalCostUsd: 1,
    text: "",
  };
  const failed = {
    kind: "result" as const,
    subtype: "error_during_execution",
    isError: true,
    totalCostUsd: 1,
    text: "",
  };
  const plain = { interrupted: false, limited: false };
  assert.equal(resultState(ok, plain), "idle");
  assert.equal(resultState(failed, plain), "api_error");
  assert.equal(resultState(failed, { ...plain, interrupted: true }), "idle");
  assert.equal(
    resultState(failed, { ...plain, limited: true }),
    "usage_limit_wait",
  );
  assert.equal(resultState(ok, { ...plain, limited: true }), "idle");
  assert.equal(
    resultState(failed, { interrupted: true, limited: true }),
    "idle",
  );
});

void test("turnCost is the delta of the cumulative total", () => {
  assert.equal(turnCost(0, 0.5), 0.5);
  assert.equal(turnCost(0.5, 0.75), 0.25);
  assert.equal(turnCost(0.75, 0.1), 0.1);
});

void test("partial and assistant messages with usage become usage frames", () => {
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: {
          type: "message_start",
          message: {
            id: "msg_1",
            model: "claude-opus-5-5",
            usage: { input_tokens: 10, cache_read_input_tokens: 5, junk: 9 },
          },
        },
      }),
    ),
    {
      kind: "usage",
      from: "start",
      messageId: "msg_1",
      model: "claude-opus-5-5",
      usage: { input_tokens: 10, cache_read_input_tokens: 5 },
    },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "message_delta", usage: { output_tokens: 300 } },
      }),
    ),
    {
      kind: "usage",
      from: "delta",
      messageId: "",
      model: null,
      usage: { output_tokens: 300 },
    },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "assistant",
        message: { id: "msg_2", usage: { output_tokens: 4 } },
      }),
    ),
    {
      kind: "usage",
      from: "message",
      messageId: "msg_2",
      model: null,
      usage: { output_tokens: 4 },
    },
  );
});

void test("a usage frame keeps only finite counts of at least zero, and none is other", () => {
  const delta = (usage: unknown) =>
    parseStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "message_delta", usage },
      }),
    );
  assert.deepEqual(delta({ output_tokens: -1, input_tokens: "9" }), {
    kind: "other",
  });
  assert.deepEqual(delta(null), { kind: "other" });
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "stream_event",
        event: { type: "content_block_delta", delta: { text: "x" } },
      }),
    ),
    { kind: "other" },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "assistant",
        message: { usage: { output_tokens: 4 } },
      }),
    ),
    { kind: "other" },
  );
});

function controlResponse(body: Record<string, unknown>, subtype = "success") {
  return JSON.stringify({
    type: "control_response",
    response: { subtype, request_id: "dispatch-1", response: body },
  });
}

void test("the initialize response becomes the model list, without the default alias or duplicates", () => {
  const all = ["low", "medium", "high", "xhigh", "max"];
  const frame = parseStreamLine(
    controlResponse({
      commands: [],
      models: [
        {
          value: "default",
          resolvedModel: "claude-opus-5-5",
          displayName: "Default (recommended)",
          supportedEffortLevels: all,
        },
        {
          value: "opus",
          resolvedModel: "claude-opus-5-5",
          displayName: "Opus 5.5",
          supportedEffortLevels: [...all, "turbo", 3],
        },
        {
          value: "opus-again",
          resolvedModel: "claude-opus-5-5",
          displayName: "Opus copy",
        },
        { value: "claude-fable-5-1", displayName: "Fable 5.1" },
        { value: "bad value!", displayName: "Bad" },
        { value: "x".repeat(65) },
        "not an object",
        { value: "plain" },
      ],
    }),
  );
  assert.deepEqual(frame, {
    kind: "models",
    models: [
      { value: "claude-opus-5-5", label: "Opus 5.5", efforts: all },
      { value: "claude-fable-5-1", label: "Fable 5.1", efforts: [] },
      { value: "plain", label: "plain", efforts: [] },
    ],
  });
});

void test("the model list is capped at 32 and a response without models stays other", () => {
  const models = Array.from({ length: 40 }, (_, i) => ({ value: `m-${i}` }));
  const frame = parseStreamLine(controlResponse({ models }));
  assert.equal(frame?.kind, "models");
  assert.equal(frame.kind === "models" && frame.models.length, 32);
  assert.deepEqual(parseStreamLine(controlResponse({ model: "m" })), {
    kind: "other",
  });
  assert.deepEqual(parseStreamLine(controlResponse({ models }, "error")), {
    kind: "other",
  });
});

void test("a control response for a known request id is its result, success or error", () => {
  const known = new Set(["dispatch-1"]);
  assert.deepEqual(parseStreamLine(controlResponse({ model: "m" }), known), {
    kind: "control_result",
    requestId: "dispatch-1",
    error: null,
  });
  const refused = JSON.stringify({
    type: "control_response",
    response: {
      subtype: "error",
      request_id: "dispatch-1",
      error: "bad model",
    },
  });
  assert.deepEqual(parseStreamLine(refused, known), {
    kind: "control_result",
    requestId: "dispatch-1",
    error: "bad model",
  });
  assert.deepEqual(parseStreamLine(refused, new Set(["dispatch-2"])), {
    kind: "other",
  });
  const models = [{ value: "m-1" }];
  assert.equal(
    parseStreamLine(controlResponse({ models }), known)?.kind,
    "models",
  );
});

void test("setModelLine and a content-block user message are one JSON line each", () => {
  const parse = (line: string) => {
    assert.ok(line.endsWith("\n") && !line.slice(0, -1).includes("\n"));
    return JSON.parse(line) as Record<string, unknown>;
  };
  assert.deepEqual(parse(setModelLine("dispatch-7", "claude-sonnet-5-5")), {
    type: "control_request",
    request_id: "dispatch-7",
    request: { subtype: "set_model", model: "claude-sonnet-5-5" },
  });
  const content = [
    { type: "text" as const, text: "look" },
    {
      type: "image" as const,
      source: {
        type: "base64" as const,
        media_type: "image/png",
        data: "iVBO",
      },
    },
  ];
  assert.deepEqual(parse(userMessageLine(content)).message, {
    role: "user",
    content,
  });
});

void test("a request keeps a well-formed tool_use_id and drops any other", () => {
  const frame = requestFrame("Bash", { command: "ls" });
  assert.ok(frame?.kind === "request");
  assert.equal(toPendingRequest(frame, AT).view.toolUseId, "toolu_1");
  for (const bad of ["", "has space", "x".repeat(129), "a/b"]) {
    const view = toPendingRequest({ ...frame, toolUseId: bad }, AT).view;
    assert.equal("toolUseId" in view, false, bad);
  }
});

void test("a background task notice on stdout adds no chat text: the chat reads it from the transcript", () => {
  const notice =
    '<task-notification>\n<task-id>a1b2c3d4e5f60001</task-id>\n<status>completed</status>\n<summary>Agent "Prod fit check of the diff" finished</summary>\n</task-notification>';
  for (const frame of [
    { type: "user", message: { role: "user", content: notice } },
    {
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "text", text: "No response requested." }],
      },
    },
  ])
    assert.deepEqual(parseStreamLine(JSON.stringify(frame)), { kind: "other" });
});

void test("content block events become block frames, and a tool_result user message a result frame", () => {
  const event = (e: unknown) =>
    parseStreamLine(JSON.stringify({ type: "stream_event", event: e }));
  assert.deepEqual(
    event({
      type: "content_block_start",
      index: 2,
      content_block: { type: "server_tool_use", id: "srv_1", name: "advisor" },
    }),
    {
      kind: "block_start",
      index: 2,
      block: "server_tool_use",
      id: "srv_1",
      name: "advisor",
      input: {},
    },
  );
  assert.deepEqual(
    event({
      type: "content_block_start",
      index: 0,
      content_block: { type: "thinking", thinking: "" },
    }),
    {
      kind: "block_start",
      index: 0,
      block: "thinking",
      id: "",
      name: "",
      input: {},
    },
  );
  assert.equal(
    (
      event({
        type: "content_block_start",
        index: 1,
        content_block: { type: "advisor_tool_result" },
      }) as { block: string }
    ).block,
    "other",
  );
  assert.deepEqual(
    event({
      type: "content_block_delta",
      index: 1,
      delta: { type: "input_json_delta", partial_json: '{"a":' },
    }),
    { kind: "block_delta", index: 1, json: '{"a":' },
  );
  assert.deepEqual(event({ type: "content_block_stop", index: 1 }), {
    kind: "block_stop",
    index: 1,
  });
  assert.deepEqual(
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "x" },
    }),
    { kind: "answer", index: 0, text: "x" },
  );
  assert.deepEqual(
    parseStreamLine(
      JSON.stringify({
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "t1", is_error: true },
            { type: "text", text: "x" },
          ],
        },
      }),
    ),
    { kind: "tool_result", toolUseIds: ["t1"] },
  );
});

void test("a hook ignores session suggestions even on a rule that the stream accepts", () => {
  const pending = toPendingRequest(
    requestFrame("Bash", { command: "ls -1" }, [ADD_RULE]),
    AT,
    "hook",
  );
  assert.deepEqual(
    pending.view.options?.map((o) => o.id),
    ["allow_once", "deny"],
  );
  assert.equal(pending.view.canAllowSession, false);
  assert.equal(pending.view.sessionRule, undefined);
  assert.equal(answerLine(pending, { choice: "allow_session" }), null);
});

void test("permission summaries prefer the command to either description and mark omitted lines", () => {
  const frame = requestFrame("Bash", {
    command: "pwd",
    description: "List files",
  });
  assert.equal(
    toPendingRequest({ ...frame, description: "Inspect" }, AT).view.summary,
    "Bash pwd",
  );
  for (const command of ["pwd\nls", "pwd\r\nls", "pwd\rls"]) {
    const pending = toPendingRequest(requestFrame("Bash", { command }), AT);
    assert.equal(pending.view.summary, "Bash pwd…");
    assert.equal(pending.view.input, JSON.stringify({ command }));
  }
  assert.equal(
    toPendingRequest({ ...frame, input: {}, description: "Inspect" }, AT).view
      .summary,
    "Bash Inspect",
  );
});

void test("stream frames retain their complete parsed shape", () => {
  const cases: [string, unknown][] = [
    [
      '{"type":"system","subtype":"init","session_id":"conv-1","model":"sonnet"}',
      { kind: "init", sessionId: "conv-1", model: "sonnet" },
    ],
    [
      '{"type":"control_request","request_id":"r","request":{"subtype":"can_use_tool","tool_name":"Bash","input":{"command":"pwd"},"description":"where","tool_use_id":"t","permission_suggestions":[{"type":"setMode"}]}}',
      {
        kind: "request",
        requestId: "r",
        toolName: "Bash",
        input: { command: "pwd" },
        description: "where",
        toolUseId: "t",
        suggestions: [{ type: "setMode" }],
      },
    ],
    [
      '{"type":"control_request","request_id":"q","request":{"subtype":"can_use_tool","tool_name":"AskUserQuestion","input":{"questions":[{"question":"Which?"}]}}}',
      {
        kind: "request",
        requestId: "q",
        toolName: "AskUserQuestion",
        input: { questions: [{ question: "Which?" }] },
        description: "",
        toolUseId: "",
        suggestions: [],
      },
    ],
    [
      '{"type":"control_request","request_id":"e","request":{"subtype":"can_use_tool","tool_name":"ExitPlanMode","input":{}}}',
      {
        kind: "request",
        requestId: "e",
        toolName: "ExitPlanMode",
        input: {},
        description: "",
        toolUseId: "",
        suggestions: [],
      },
    ],
    [
      '{"type":"control_request","request_id":"u","request":{"subtype":"future"}}',
      { kind: "unknown_request", requestId: "u", subtype: "future" },
    ],
    [
      '{"type":"control_response","response":{"subtype":"success","request_id":"r"}}',
      { kind: "control_result", requestId: "r", error: null },
    ],
    [
      '{"type":"control_response","response":{"subtype":"success","response":{"models":[]}}}',
      { kind: "models", models: [] },
    ],
    [
      '{"type":"control_cancel_request","request_id":"r"}',
      { kind: "cancel", requestId: "r" },
    ],
    [
      '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed"}}',
      { kind: "rate_limit", status: "allowed" },
    ],
    [
      '{"type":"result","subtype":"success","total_cost_usd":0.2,"result":"done"}',
      {
        kind: "result",
        subtype: "success",
        isError: false,
        totalCostUsd: 0.2,
        text: "done",
      },
    ],
    [
      '{"type":"stream_event","event":{"type":"message_delta","usage":{"output_tokens":4}}}',
      {
        kind: "usage",
        from: "delta",
        messageId: "",
        model: null,
        usage: { output_tokens: 4 },
      },
    ],
    [
      '{"type":"assistant","message":{"id":"m","model":"sonnet","usage":{"input_tokens":7,"output_tokens":3}}}',
      {
        kind: "usage",
        from: "message",
        messageId: "m",
        model: "sonnet",
        usage: { input_tokens: 7, output_tokens: 3 },
      },
    ],
    ['{"type":"future"}', { kind: "other" }],
    ["bad json", null],
  ];
  for (const [line, expected] of cases)
    assert.deepEqual(parseStreamLine(line, new Set(["r"])), expected, line);
});

void test("stdin writers preserve field order and the final newline", () => {
  assert.equal(
    userMessageLine("hi"),
    '{"type":"user","message":{"role":"user","content":"hi"},"parent_tool_use_id":null,"session_id":""}\n',
  );
  assert.equal(
    setModelLine("r", "sonnet"),
    '{"type":"control_request","request_id":"r","request":{"subtype":"set_model","model":"sonnet"}}\n',
  );
  assert.equal(
    controlRequestLine("r", "interrupt"),
    '{"type":"control_request","request_id":"r","request":{"subtype":"interrupt"}}\n',
  );
  assert.equal(
    controlErrorLine("r", "bad"),
    '{"type":"control_response","response":{"subtype":"error","request_id":"r","error":"bad"}}\n',
  );
  const pending = toPendingRequest(
    requestFrame("Bash", { command: "pwd" }),
    AT,
  );
  assert.equal(
    answerLine(pending, { choice: "allow_once" }),
    '{"type":"control_response","response":{"subtype":"success","request_id":"req-1","response":{"behavior":"allow","updatedInput":{"command":"pwd"}}}}\n',
  );
});

void test("a message start identifies a main response even before token counts arrive", () => {
  const line = (parent_tool_use_id: string | null) =>
    JSON.stringify({
      type: "stream_event",
      parent_tool_use_id,
      event: { type: "message_start", message: { id: "m" } },
    });
  assert.deepEqual(parseStreamLine(line(null)), {
    kind: "message_start",
    messageId: "m",
  });
  assert.deepEqual(parseStreamLine(line("task")), { kind: "other" });
});

void test("an agent cannot include a mode change in a session permission", () => {
  assert.deepEqual(
    sessionRules([
      SET_MODE,
      { ...ADD_RULE, mode: "skip", permissionMode: "auto" },
    ]),
    [{ ...ADD_RULE, destination: "session" }],
  );
});

void test("background changes distinguish native jobs from tool replies", () => {
  const read = (frame: unknown) => readBackgroundWork(JSON.stringify(frame));
  assert.deepEqual(
    read({ type: "system", subtype: "task_started", task_id: "a" }),
    [{ id: "task:a", running: true }],
  );
  assert.deepEqual(
    read({ type: "system", subtype: "task_progress", task_id: "a" }),
    [{ id: "task:a", running: true }],
  );
  assert.deepEqual(
    read({ type: "system", subtype: "task_notification", task_id: "a" }),
    [{ id: "task:a", running: false }],
  );
  assert.deepEqual(
    read({
      type: "assistant",
      message: { content: [{ type: "tool_use", id: "a", name: "Agent" }] },
    }),
    [{ id: "tool:a", running: true }],
  );
  assert.deepEqual(
    read({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "a" }] },
    }),
    [{ id: "tool:a", running: false }],
  );
  assert.deepEqual(
    read({ type: "user", message: { content: "task_started" } }),
    [],
  );
});

test("only terminal task updates retire live work", () => {
  for (const status of [
    "killed",
    "completed",
    "failed",
    "running",
    undefined,
  ]) {
    const frame = {
      type: "system",
      subtype: "task_updated",
      task_id: "job",
      patch: { status },
    };
    assert.deepEqual(
      readBackgroundWork(JSON.stringify(frame)),
      status === "running" || status === undefined
        ? []
        : [{ id: "task:job", running: false }],
    );
  }
});
