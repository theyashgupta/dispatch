import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import { createTranscriptMapper } from "./claude-transcript-events.js";

const DIR = new URL(
  "../../../test-support/fixtures/transcripts/",
  import.meta.url,
);

function mapFixture(name: string) {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const byId = new Map<string, ChatEvent>();
  const changed: ChatEvent[][] = [];
  for (const line of fs
    .readFileSync(new URL(`${name}.jsonl`, DIR), "utf8")
    .split("\n")) {
    const out = mapper.push(line);
    changed.push(out);
    for (const event of out) byId.set(event.id, event);
  }
  const events = [...byId.values()].sort((a, b) => a.seq - b.seq);
  return { mapper, events, changed };
}

function tool(name: string) {
  const { events } = mapFixture(name);
  assert.equal(events.length, 1, JSON.stringify(events));
  const event = events[0];
  assert.equal(event.type, "tool");
  return event;
}

void test("user entries map to messages, commands and notices, and skip meta and sidechain", () => {
  const { events, mapper } = mapFixture("user");
  assert.deepEqual(
    events.map((e) => [e.type, "text" in e ? e.text : null]),
    [
      ["user", "Please fix the failing test in src/a.ts"],
      ["user", "Here is a screenshot"],
      ["user", "[image]"],
      ["user", "/review src/a.ts"],
      ["notice", "Compacted the conversation"],
      ["notice", "The user switched to plan mode."],
      ["notice", "Background task finished"],
    ],
  );
  assert.ok(!JSON.stringify(events).includes("iVBOR"));
  assert.ok(events[4].type === "notice" && events[4].commandOutput);
  assert.ok(events[0].id.endsWith(":0"));
  assert.ok(events[2].id.endsWith(":1"));
  assert.equal(events[0].at, "2026-12-01T10:00:01.000Z");
  assert.deepEqual(mapper.format(), {
    unknownCount: 0,
  });
});

void test("a long paste shows its text and the attached file or image, not the pasted_content tag", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const line = (uuid: string, content: unknown) =>
    JSON.stringify({
      uuid,
      type: "user",
      timestamp: "2026-12-01T10:00:01.000Z",
      message: { role: "user", content },
    });
  const events = [
    ...mapper.push(
      line(
        "p1",
        '\n\n<pasted_content id="3154">\nLine one.\nLine two. Attached files: /work/repo/.dispatch-uploads/shot.png\n</pasted_content id="3154">\n',
      ),
    ),
    ...mapper.push(
      line("p2", [
        {
          type: "text",
          text: '[Image #1] \n\n<pasted_content id="ba22">\nWhy is this red?\n</pasted_content id="ba22">\n',
        },
        {
          type: "image",
          source: { type: "base64", media_type: "image/png", data: "iVBOR" },
        },
      ]),
    ),
  ];
  assert.deepEqual(
    events.map((e) => [e.type, "text" in e ? e.text : null]),
    [
      [
        "user",
        "Line one.\nLine two. Attached files: /work/repo/.dispatch-uploads/shot.png",
      ],
      ["user", "[Image #1] \n\nWhy is this red?"],
      ["user", "[image]"],
    ],
  );
  const quoted = mapper.push(
    line(
      "p3",
      '<pasted_content id="c3">\n[Request interrupted by user]\n</pasted_content id="c3">',
    ),
  );
  assert.deepEqual(
    quoted.map((e) => [e.type, "text" in e ? e.text : null]),
    [["user", "[Request interrupted by user]"]],
  );
});

void test("an empty paste adds no empty user message", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const line = (uuid: string, content: unknown) =>
    JSON.stringify({
      uuid,
      type: "user",
      timestamp: "2026-12-01T10:00:01.000Z",
      message: { role: "user", content },
    });
  const events = [
    ...mapper.push(line("e1", '<pasted_content id="e1">\n</pasted_content>')),
    ...mapper.push(
      line("e2", [
        { type: "text", text: '<pasted_content id="e2">\n\n</pasted_content>' },
        { type: "text", text: "after" },
      ]),
    ),
  ];
  assert.deepEqual(
    events.map((e) => [e.type, "text" in e ? e.text : null]),
    [["user", "after"]],
  );
});

void test("assistant text and thinking keep the text and the thinking duration", () => {
  assert.deepEqual(
    mapFixture("assistant-text").events.map((e) => [
      e.type,
      "text" in e && e.text,
    ]),
    [["assistant", "I will **fix** the test."]],
  );
  const { events } = mapFixture("thinking");
  assert.deepEqual(
    events.map(({ type, ...rest }) => ({
      type,
      text: "text" in rest ? rest.text : undefined,
      durationMs: "durationMs" in rest ? rest.durationMs : undefined,
    })),
    [
      { type: "thinking", text: "", durationMs: 4200 },
      {
        type: "thinking",
        text: "Consider the edge case.",
        durationMs: undefined,
      },
    ],
  );
  assert.ok(!JSON.stringify(events).includes("FAKE-SIGNATURE"));
});

void test("a synthetic or api error assistant message maps to an error", () => {
  const { events } = mapFixture("api-error");
  assert.deepEqual(
    events.map((e) => [e.type, "text" in e && e.text]),
    [["error", "API Error: 529 overloaded"]],
  );
});

void test("Bash maps to a bash detail with the description as summary and attaches the result", () => {
  const { changed } = mapFixture("tool-bash");
  const event = tool("tool-bash");
  assert.equal(event.id, "toolu_fake_bash");
  assert.equal(event.summary, "Bash Run the tests");
  assert.deepEqual(event.detail, {
    kind: "bash",
    command: "npm test\nnpm run lint",
    description: "Run the tests",
  });
  assert.deepEqual(event.result, {
    text: "1 passing",
    isError: false,
    truncated: false,
    at: "2026-12-01T10:00:14.000Z",
  });
  assert.equal(changed[1][0].id, "toolu_fake_bash");
});

void test("Read, Grep, Glob, WebFetch and WebSearch summaries use cwd relative paths", () => {
  assert.equal(tool("tool-read").summary, "Read src/a.ts");
  assert.deepEqual(tool("tool-read").detail, {
    kind: "read",
    path: "src/a.ts",
  });
  assert.equal(tool("tool-grep").summary, 'Grep "TODO" in src');
  assert.deepEqual(tool("tool-grep").detail, {
    kind: "search",
    pattern: "TODO",
    path: "src",
  });
  assert.equal(tool("tool-glob").summary, "Glob **/*.ts");
  assert.equal(tool("tool-webfetch").summary, "WebFetch example.com");
  assert.deepEqual(tool("tool-webfetch").detail, {
    kind: "fetch",
    target: "https://example.com/docs/page",
  });
  assert.equal(tool("tool-websearch").summary, 'WebSearch "node test runner"');
});

void test("Edit takes the structuredPatch of its result and never forwards originalFile", () => {
  const event = tool("tool-edit");
  assert.equal(event.summary, "Edit src/a.ts +2 -1");
  assert.deepEqual(event.detail, {
    kind: "edit",
    path: "src/a.ts",
    added: 2,
    removed: 1,
    truncated: false,
    hunks: [
      {
        oldStart: 1,
        newStart: 1,
        lines: [
          " // head",
          "-export const a = 1;",
          "+export const a = 2;",
          "+export const b = 3;",
        ],
      },
    ],
  });
  assert.ok(!JSON.stringify(event).includes("SECRET-ORIGINAL-FILE"));
});

void test("Edit before its result builds hunks from old_string and new_string", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const line = fs
    .readFileSync(new URL("tool-edit.jsonl", DIR), "utf8")
    .split("\n")[0];
  const [event] = mapper.push(line);
  assert.equal(event?.type, "tool");
  assert.equal(event?.type === "tool" && event.summary, "Edit src/a.ts +2 -1");
});

void test("Write with an empty structuredPatch keeps the content lines", () => {
  const event = tool("tool-write");
  assert.equal(event.summary, "Write src/b.ts +3 -0");
});

void test("a final newline in written content does not count as an extra line", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const [event] = mapper.push(
    JSON.stringify({
      type: "assistant",
      uuid: "u-nl",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t-nl",
            name: "Write",
            input: { file_path: "/work/repo/n.txt", content: "a\nb\n" },
          },
        ],
      },
    }),
  );
  assert.ok(event?.type === "tool" && event.detail.kind === "edit");
  assert.equal(event.summary, "Write n.txt +2 -0");
  assert.deepEqual(event.detail.hunks[0].lines, ["+a", "+b"]);
});

void test("an edit diff is cut at 400 lines and marked truncated, the counts stay whole", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const content = Array.from({ length: 450 }, (_, i) => `l${i}`).join("\n");
  const [event] = mapper.push(
    JSON.stringify({
      type: "assistant",
      uuid: "u-big",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t-big",
            name: "Write",
            input: { file_path: "/work/repo/big.txt", content },
          },
        ],
      },
    }),
  );
  assert.ok(event?.type === "tool" && event.detail.kind === "edit");
  assert.equal(event.detail.added, 450);
  assert.equal(event.detail.truncated, true);
  assert.equal(event.detail.hunks[0].lines.length, 400);
  assert.equal(event.summary, "Write big.txt +450 -0");
});

void test("a tool result over 16 KiB is cut and marked truncated", () => {
  const mapper = createTranscriptMapper({ cwd: "" });
  mapper.push(
    JSON.stringify({
      type: "assistant",
      uuid: "u1",
      message: {
        content: [
          {
            type: "tool_use",
            id: "t1",
            name: "Bash",
            input: { command: "cat x" },
          },
        ],
      },
    }),
  );
  const [event] = mapper.push(
    JSON.stringify({
      type: "user",
      uuid: "u2",
      message: {
        content: [
          {
            type: "tool_result",
            tool_use_id: "t1",
            content: "y".repeat(20_000),
          },
        ],
      },
    }),
  );
  assert.ok(event?.type === "tool" && event.result);
  assert.equal(event.result.truncated, true);
  assert.ok(event.result.text.length < 17_000);
  assert.equal(event.summary, "Bash cat x");
});

void test("Agent maps to a task detail", () => {
  const event = tool("tool-agent");
  assert.equal(event.summary, "Agent Find the config loader");
  assert.deepEqual(event.detail, {
    kind: "task",
    description: "Find the config loader",
    prompt: "Search the repo for the config loader.",
    agentType: "Explore",
  });
  assert.equal(event.result?.text, "The loader is in src/config.ts");
});

void test("AskUserQuestion maps to a question detail with option labels", () => {
  const event = tool("tool-ask-user-question");
  assert.equal(event.summary, "Question Which database should we use?");
  assert.deepEqual(event.detail, {
    kind: "question",
    questions: [
      {
        question: "Which database should we use?",
        options: ["Postgres", "SQLite"],
        id: "0",
        allowOther: true,
        choices: [
          { label: "Postgres", description: "Relational" },
          { label: "SQLite", description: "File" },
        ],
        multiSelect: false,
      },
    ],
  });
});

void test("Skill and mcp tools map to other with JSON input capped at 2 KiB and images as a placeholder", () => {
  const { events } = mapFixture("tool-other");
  const [skill, mcp] = events as Extract<ChatEvent, { type: "tool" }>[];
  assert.equal(skill.summary, "Skill");
  assert.deepEqual(skill.detail, {
    kind: "other",
    input: '{"skill":"review"}',
  });
  assert.equal(mcp.summary, "mcp__fake__lookup");
  assert.ok(mcp.detail.kind === "other" && mcp.detail.input.length <= 2049);
  assert.equal(mcp.result?.text, "found\n[image]");
  assert.ok(!JSON.stringify(events).includes("iVBOR"));
});

void test("a tool result with is_error marks the result as an error", () => {
  const event = tool("tool-error");
  assert.deepEqual(event.result, {
    text: "Exit code 1",
    isError: true,
    truncated: false,
    at: "2026-12-01T10:00:38.000Z",
  });
});

void test("a server tool maps to other and its encrypted result is never forwarded", () => {
  const event = tool("server-tool");
  assert.equal(event.name, "advisor");
  assert.equal(event.detail.kind, "other");
  assert.equal(event.result?.text, "(result not shown)");
  assert.ok(!JSON.stringify(event).includes("FAKE-ENCRYPTED"));
});

function toolsOf(name: string) {
  const { events, mapper, changed } = mapFixture(name);
  assert.equal(mapper.format().unknownCount, 0);
  const tools = events.filter(
    (e): e is Extract<ChatEvent, { type: "tool" }> => e.type === "tool",
  );
  return { events, tools, changed, types: events.map((e) => e.type) };
}

void test("TodoWrite maps to todos with statuses and a done count, without activeForm", () => {
  const { tools, types, events } = toolsOf("tool-todowrite");
  assert.deepEqual(types, ["user", "thinking", "tool", "assistant"]);
  const [event] = tools;
  assert.equal(event.name, "TodoWrite");
  assert.equal(event.summary, "Todos 1/3 done");
  assert.deepEqual(event.detail, {
    kind: "todos",
    todos: [
      { content: "Read the form handler", status: "completed" },
      { content: "Add the schema check", status: "in_progress" },
      { content: "Run the tests", status: "pending" },
    ],
  });
  assert.equal(event.result?.isError, false);
  assert.match(
    event.result?.text ?? "",
    /^Todos have been modified successfully/,
  );
  const text = JSON.stringify(events);
  assert.ok(!text.includes("activeForm"));
  assert.ok(!text.includes("FAKE-SIGNATURE"));
});

void test("ExitPlanMode maps to a plan, a rejected plan is an error and the approved plan is not", () => {
  const { tools, types } = toolsOf("tool-exit-plan-mode");
  assert.deepEqual(types, [
    "user",
    "assistant",
    "tool",
    "user",
    "tool",
    "assistant",
  ]);
  const [rejected, approved] = tools;
  assert.equal(rejected.name, "ExitPlanMode");
  assert.equal(rejected.summary, "Plan ready for approval");
  assert.deepEqual(rejected.detail, {
    kind: "plan",
    plan: "# Plan\n\n1. Move parsing into `src/config/parse.ts`\n2. Keep the loader as a thin wrapper\n3. Add tests for both files",
  });
  assert.equal(rejected.result?.isError, true);
  assert.match(
    rejected.result?.text ?? "",
    /^The user doesn't want to proceed/,
  );
  assert.ok(approved.detail.kind === "plan");
  assert.match(approved.detail.plan, /^# Plan\n\n1\. Keep parsing/);
  assert.deepEqual(approved.result, {
    text: "User has approved your plan. You can now start coding. Start with updating your todo list if applicable",
    isError: false,
    truncated: false,
    at: "2026-12-02T12:00:07.000Z",
  });
});

void test("Task maps to a task detail, joins the text parts of its result and skips sidechain lines", () => {
  const { tools, types, events, changed } = toolsOf("tool-task");
  assert.deepEqual(types, ["user", "assistant", "tool", "assistant"]);
  const [event] = tools;
  assert.equal(event.name, "Task");
  assert.equal(event.summary, "Task Find retry limit");
  assert.deepEqual(event.detail, {
    kind: "task",
    description: "Find retry limit",
    prompt:
      "Search the repo for where the HTTP retry limit is configured. Report the file and the line number. Do not change any file.",
    agentType: "general-purpose",
    agent: {
      id: "fakeagent01",
      state: "done",
      endedAt: "2026-12-02T13:00:07.000Z",
    },
  });
  assert.deepEqual(event.result, {
    at: "2026-12-02T13:00:07.000Z",
    text: "The retry limit is set in src/http.ts on line 12: RETRY_LIMIT = 3.\nagentId: fakeagent01 (for resuming to continue this agent's work if needed)",
    isError: false,
    truncated: false,
  });
  assert.deepEqual(changed.slice(3, 6), [[], [], []]);
  assert.ok(!events.some((e) => e.id === "toolu_fake_side_grep"));
  assert.ok(!JSON.stringify(events).includes("SIDECHAIN-ONLY"));
});

void test("MultiEdit builds hunks from its edits, then takes the structuredPatch and never forwards originalFile", () => {
  const before = createTranscriptMapper({ cwd: "/work/repo" });
  const [pending] = before.push(
    fs
      .readFileSync(new URL("tool-multiedit.jsonl", DIR), "utf8")
      .split("\n")[2],
  );
  assert.ok(pending?.type === "tool");
  assert.equal(pending.summary, "MultiEdit src/a.ts +2 -2");

  const { tools, types, events } = toolsOf("tool-multiedit");
  assert.deepEqual(types, ["user", "assistant", "tool", "assistant"]);
  const [event] = tools;
  assert.equal(event.name, "MultiEdit");
  assert.equal(event.summary, "MultiEdit src/a.ts +2 -2");
  assert.deepEqual(event.detail, {
    kind: "edit",
    path: "src/a.ts",
    added: 2,
    removed: 2,
    truncated: false,
    hunks: [
      {
        oldStart: 1,
        newStart: 1,
        lines: [
          ' import { log } from "./log.js";',
          "-const TIMEOUT_MS = 1000;",
          "+const TIMEOUT_MS = 5000;",
          " ",
          "-export function oldName() {",
          "+export function newName() {",
          '   log("call");',
          "   return TIMEOUT_MS;",
          " }",
        ],
      },
    ],
  });
  assert.equal(event.result?.isError, false);
  assert.match(
    event.result?.text ?? "",
    /^Applied 2 edits to \/work\/repo\/src\/a\.ts/,
  );
  assert.ok(!JSON.stringify(events).includes("ORIGINAL-FILE-MARKER"));
});

void test("synthetic NotebookEdit maps to an edit detail", () => {
  assert.equal(
    tool("tool-notebookedit").summary,
    "NotebookEdit nb.ipynb +2 -0",
  );
});

void test("compact_boundary maps to compaction and the isCompactSummary entry after it becomes its summary", () => {
  const { events, changed } = mapFixture("compaction");
  assert.deepEqual(
    events.map(({ type, ...rest }) => ({
      type,
      trigger: "trigger" in rest ? rest.trigger : undefined,
      preTokens: "preTokens" in rest ? rest.preTokens : undefined,
      summary: "summary" in rest ? rest.summary : undefined,
    })),
    [
      {
        type: "compaction",
        trigger: "auto",
        preTokens: 160000,
        summary:
          "This session is being continued from a previous conversation.",
      },
    ],
  );
  assert.equal(
    changed[1][0],
    events[0],
    "the summary line returns the changed event",
  );
});

void test("a summary entry in parts sets the summary, and one with no compaction before it adds nothing", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const summary = (uuid: string) =>
    JSON.stringify({
      type: "user",
      uuid,
      isCompactSummary: true,
      message: {
        role: "user",
        content: [{ type: "text", text: "Short summary" }],
      },
    });
  assert.deepEqual(mapper.push(summary("s0")), []);
  const [boundary] = mapper.push(
    JSON.stringify({
      type: "system",
      subtype: "compact_boundary",
      uuid: "b1",
      compactMetadata: { trigger: "manual", preTokens: 10, postTokens: 2 },
    }),
  );
  const [same] = mapper.push(summary("s1"));
  assert.equal(same, boundary);
  assert.equal(same.type === "compaction" && same.summary, "Short summary");
  assert.deepEqual(mapper.push(summary("s2")), []);
});

void test("a mapper resumed between a boundary and its summary emits the summary with the seq of the boundary", () => {
  const first = createTranscriptMapper({ cwd: "/work/repo" });
  const [boundary] = first.push(
    JSON.stringify({
      type: "system",
      subtype: "compact_boundary",
      uuid: "b1",
      compactMetadata: { trigger: "auto", preTokens: 10 },
    }),
  );
  const resumed = createTranscriptMapper({
    cwd: "/work/repo",
    from: first.state(),
  });
  const [same] = resumed.push(
    JSON.stringify({
      type: "user",
      uuid: "s1",
      isCompactSummary: true,
      message: { role: "user", content: "Short summary" },
    }),
  );
  assert.equal(same.seq, boundary.seq);
  assert.equal(same.type === "compaction" && same.summary, "Short summary");
  assert.equal(resumed.state().compaction, undefined);
});

void test("a derived-from line with via clear maps to one context_cleared event, other derived-from lines to none", () => {
  const clearedFrom = (entry: object): string | null => {
    const sessions = (entry as { sessions?: unknown }).sessions;
    const first = Array.isArray(sessions)
      ? (sessions[0] as { via?: string; id?: string })
      : undefined;
    return first?.via === "clear" && first.id !== "../x"
      ? (first.id ?? null)
      : null;
  };
  const onUnknownType = (type: string) => assert.fail(type);
  const mapper = createTranscriptMapper({
    cwd: "/work/repo",
    clearedFrom,
    onUnknownType,
  });
  const derived = (sessions: unknown) =>
    JSON.stringify({
      type: "derived-from",
      v: 1,
      sessionId: "new-1",
      sessions,
    });
  assert.deepEqual(
    mapper.push(
      derived([{ type: "claude_code_session", id: "old-1", via: "fork" }]),
    ),
    [],
  );
  assert.deepEqual(mapper.push(derived("bad")), []);
  assert.deepEqual(
    mapper.push(
      derived([{ type: "claude_code_session", id: "../x", via: "clear" }]),
    ),
    [],
  );
  const out = mapper.push(
    derived([{ type: "claude_code_session", id: "old-1", via: "clear" }]),
  );
  assert.deepEqual(out, [
    { type: "context_cleared", id: "cleared:old-1", seq: 0 },
  ]);
  assert.equal(mapper.format().unknownCount, 0);
  const side = createTranscriptMapper({
    cwd: "/work/repo",
    sidechain: true,
    clearedFrom,
    onUnknownType,
  });
  assert.deepEqual(
    side.push(
      derived([{ type: "claude_code_session", id: "old-1", via: "clear" }]),
    ),
    [],
  );
});

void test("a stop marker maps to a quiet notice, not a user message", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const line = (uuid: string, content: unknown) =>
    JSON.stringify({
      type: "user",
      uuid,
      timestamp: "2026-12-01T10:00:00.000Z",
      version: "2.1.339",
      message: { role: "user", content },
    });
  const events = [
    ...mapper.push(line("u1", "[Request interrupted by user]")),
    ...mapper.push(
      line("u2", [
        { type: "text", text: "[Request interrupted by user for tool use]" },
      ]),
    ),
    ...mapper.push(line("u3", "[Request interrupted by user] but also this")),
  ];
  assert.deepEqual(
    events.map((e) => [e.type, "text" in e ? e.text : null]),
    [
      ["notice", "Stopped by you"],
      ["notice", "Stopped by you"],
      ["user", "[Request interrupted by user] but also this"],
    ],
  );
});

void test("system entries map to turns with cost deltas, errors and notices", () => {
  const { events } = mapFixture("system");
  assert.deepEqual(
    events.map((e) =>
      Object.fromEntries(
        Object.entries(e).filter(([k]) => !["id", "seq", "at"].includes(k)),
      ),
    ),
    [
      { type: "turn", durationMs: 12000, costUsd: 0.5 },
      { type: "turn", durationMs: 3000, costUsd: 0.25 },
      { type: "turn", durationMs: 1000 },
      { type: "error", text: "Request failed: overloaded" },
      { type: "notice", text: "Set model to test", commandOutput: true },
      { type: "error", text: "check.sh exited 2" },
      { type: "notice", text: "Auto update installed" },
      { type: "notice", text: "Scheduled task fired" },
      { type: "notice", text: "While you were away: tests passed" },
    ],
  );
});

void test("terminal commands map like user commands and only their output is a notice", () => {
  const mapper = createTranscriptMapper({ cwd: "" });
  const local = (uuid: string, content: string) =>
    mapper.push(
      JSON.stringify({
        type: "system",
        subtype: "local_command",
        uuid,
        content,
      }),
    );
  const [model] = local(
    "model",
    "<command-name>/model</command-name><command-args>test</command-args>",
  );
  assert.deepEqual(model, {
    type: "user",
    text: "/model test",
    id: "model:0",
    seq: 0,
  });
  const [output] = local(
    "out",
    "<local-command-stdout>Updated</local-command-stdout>",
  );
  assert.ok(output.type === "notice" && output.commandOutput);
  for (const name of ["compact", "clear"]) {
    const [command] = local(name, "<command-name>/" + name + "</command-name>");
    assert.ok(command.type === "user" && command.changesContext);
  }
});

void test("known metadata entries are skipped silently", () => {
  const { events, mapper } = mapFixture("metadata");
  assert.deepEqual(events, []);
  assert.equal(mapper.format().unknownCount, 0);
});

void test("known bookkeeping types do not call onUnknownType", () => {
  const mapper = createTranscriptMapper({
    cwd: "",
    onUnknownType: (type) => assert.fail(type),
  });
  for (const type of ["attachment", "queue-operation", "ai-title", "summary"]) {
    assert.deepEqual(mapper.push(JSON.stringify({ type })), []);
  }
});

void test("a new type calls onUnknownType with only its name", () => {
  const types: string[] = [];
  const mapper = createTranscriptMapper({
    cwd: "",
    onUnknownType: (type) => types.push(type),
  });
  assert.deepEqual(mapper.push('{"type":"sample-ledger","id":"a"}'), []);
  assert.deepEqual(types, ["sample-ledger"]);
});

void test("unknown top-level types do not add events or increase the count", () => {
  const mapper = createTranscriptMapper({ cwd: "" });
  for (const type of [
    "call-started",
    "frame-link",
    "artifact-comment-monitor",
    "declined-call",
    "fork-context-ref",
    "isolation-latch",
    "sample-ledger",
  ]) {
    assert.deepEqual(mapper.push(JSON.stringify({ type })), []);
    assert.equal(mapper.format().unknownCount, 0);
  }
});

void test("an unknown system subtype shows its content as a notice", () => {
  const mapper = createTranscriptMapper({ cwd: "" });
  const entry = { type: "system", subtype: "sample", content: "  Ready  " };
  const [event] = mapper.push(JSON.stringify(entry));
  assert.equal(event.type, "notice");
  assert.equal(event.text, "Ready");
  assert.equal(mapper.format().unknownCount, 0);
});

void test("a system entry without text, invalid content and bad JSON keep quiet rows", () => {
  const { events, mapper } = mapFixture("unknown");
  assert.deepEqual(
    events.map((e) => [e.type, "entryType" in e && e.entryType]),
    [
      ["unknown", "system:brand_new_subtype"],
      ["unknown", "assistant:hologram"],
      ["unknown", "user"],
      ["unknown", "user:hologram"],
      ["unknown", "invalid-json"],
    ],
  );
  assert.ok(!JSON.stringify(events).includes("BODY-MUST-NOT-LEAK"));
  assert.equal(mapper.format().unknownCount, 5);
});

void test("the full session maps every kind with no unknown entry and unique ids in seq order", () => {
  const { events, mapper } = mapFixture("full-session");
  assert.equal(mapper.format().unknownCount, 0);
  assert.equal(new Set(events.map((e) => e.id)).size, events.length);
  assert.deepEqual(
    events.map((e) => e.seq),
    events.map((_, i) => i),
  );
  const types = new Set(events.map((e) => e.type));
  for (const type of [
    "user",
    "assistant",
    "thinking",
    "tool",
    "error",
    "notice",
    "compaction",
    "turn",
  ])
    assert.ok(types.has(type as ChatEvent["type"]), type);
  const text = JSON.stringify(events);
  for (const secret of [
    "FAKE-SIGNATURE",
    "FAKE-ENCRYPTED",
    "SECRET-ORIGINAL-FILE",
    "FAKE-CREDENTIAL",
    "iVBOR",
  ])
    assert.ok(!text.includes(secret), secret);
});

void test("a repeated line does not emit its event twice", () => {
  const mapper = createTranscriptMapper({ cwd: "" });
  const line = JSON.stringify({
    type: "user",
    uuid: "u1",
    message: { content: "hi" },
  });
  assert.equal(mapper.push(line).length, 1);
  assert.deepEqual(mapper.push(line), []);
  assert.deepEqual(mapper.push(""), []);
});

void test("long diff lines and long tool input fields are cut", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const use = (id: string, name: string, input: object) =>
    JSON.stringify({
      type: "assistant",
      uuid: `u-${id}`,
      message: {
        id: `m-${id}`,
        content: [{ type: "tool_use", id, name, input }],
      },
    });
  const [edit] = mapper.push(
    use("t-edit", "Write", {
      file_path: "/work/repo/min.js",
      content: "x".repeat(5000),
    }),
  );
  assert.ok(edit.type === "tool" && edit.detail.kind === "edit");
  assert.equal(edit.detail.truncated, true);
  assert.ok(edit.detail.hunks[0].lines[0].length <= 2048);
  const [grep] = mapper.push(
    use("t-grep", "Grep", { pattern: "p".repeat(20_000) }),
  );
  assert.ok(grep.type === "tool" && grep.detail.kind === "search");
  assert.ok(grep.detail.pattern.length < 9000);
});

void test("a person's permission choice on a tool result becomes its decision and automatic ones give none", () => {
  const { tools } = toolsOf("tool-decisions");
  assert.deepEqual(
    tools.map((t) => [t.id, t.result?.decision, t.result?.isError]),
    [
      ["toolu_fake_once", "allow_once", false],
      ["toolu_fake_session", "allow_session", false],
      ["toolu_fake_reject", "deny", true],
      ["toolu_fake_config", undefined, false],
      ["toolu_fake_hook", undefined, true],
      ["toolu_fake_rule", undefined, false],
    ],
  );
  assert.equal(tools[2].result?.text, "Use npm ci instead of npm install");
  assert.equal(tools[0].result?.at, "2026-12-09T09:00:02.000Z");
});

void test("sidechain mode keeps a subagent's tool calls, results, thinking and text and drops its user prompt", () => {
  const main = createTranscriptMapper({ cwd: "/work/repo" });
  const side = createTranscriptMapper({ cwd: "/work/repo", sidechain: true });
  const byId = new Map<string, ChatEvent>();
  for (const line of fs
    .readFileSync(new URL("subagent-steps.jsonl", DIR), "utf8")
    .split("\n")) {
    assert.deepEqual(main.push(line), []);
    for (const event of side.push(line)) byId.set(event.id, event);
  }
  const events = [...byId.values()];
  assert.deepEqual(
    events.map((e) => e.type),
    ["thinking", "tool", "assistant"],
  );
  const grep = events[1];
  assert.ok(grep.type === "tool");
  assert.equal(grep.summary, 'Grep "loadConfig" in src');
  assert.equal(
    grep.result?.text,
    "src/config.ts:4:export function loadConfig()",
  );
  assert.ok(!JSON.stringify(events).includes("Search the repo"));
  assert.equal(side.format().unknownCount, 0);
});

function taskAfter(result: object) {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  mapper.push(
    JSON.stringify({
      type: "assistant",
      uuid: "a1",
      message: {
        content: [
          {
            type: "tool_use",
            id: "toolu_t",
            name: "Agent",
            input: { description: "Look", prompt: "Look around" },
          },
        ],
      },
    }),
  );
  const [event] = mapper.push(
    JSON.stringify({ type: "user", uuid: "u1", timestamp: "T1", ...result }),
  );
  assert.ok(event?.type === "tool" && event.detail.kind === "task");
  return event.detail;
}

void test("a Task result sets the subagent run from its status and error flag", () => {
  const content = (isError: boolean) => ({
    message: {
      content: [
        {
          type: "tool_result",
          tool_use_id: "toolu_t",
          content: "x",
          is_error: isError,
        },
      ],
    },
  });
  assert.deepEqual(
    taskAfter({
      ...content(false),
      toolUseResult: { status: "async_launched", agentId: "ag1" },
    }).agent,
    { id: "ag1", state: "running" },
  );
  assert.deepEqual(
    taskAfter({
      ...content(false),
      toolUseResult: { status: "completed", agentId: "ag2" },
    }).agent,
    { id: "ag2", state: "done", endedAt: "T1" },
  );
  assert.deepEqual(
    taskAfter({
      ...content(true),
      toolUseResult: { status: "completed", agentId: "ag3" },
    }).agent,
    { id: "ag3", state: "failed", endedAt: "T1" },
  );
  assert.equal(
    taskAfter({
      ...content(false),
      toolUseResult: { status: "completed", agentId: "../bad" },
    }).agent,
    undefined,
  );
  assert.equal(
    taskAfter({ ...content(true), toolUseResult: "Error: no agent" }).agent,
    undefined,
  );
});

void test("a background task notice maps to one quiet notice per block, with no tags, ids or paths", () => {
  const { events } = mapFixture("task-notification");
  const shown = events.map((e) => [e.type, "text" in e ? e.text : null]);
  assert.deepEqual(shown, [
    ["user", "Review the diff with three background agents"],
    ["notice", 'Agent "Prod fit check of the diff" finished · 2m 45s'],
    ["thinking", ""],
    ["error", "No response requested."],
    ["turn", null],
    ["notice", 'Background command "npm test" failed with exit code 1'],
    [
      "notice",
      'Background agent "Docs pass" didn\'t finish before the previous session ended · stopped',
    ],
    ["thinking", "Nothing to do."],
    ["assistant", ""],
    ["assistant", "No response requested."],
    ["turn", null],
    ["user", "<div>Why does this</div> render raw?"],
    [
      "assistant",
      "Both reviews are in. The diff fits prod; `npm test` needs a rerun.",
    ],
  ]);
  const json = JSON.stringify(events);
  for (const raw of [
    "task-id",
    "toolu_",
    "/tmp/dispatch-fixture",
    "<note>",
    "opaque",
  ])
    assert.ok(!json.includes(raw), raw);
  const notices = events.filter((e) => e.type === "notice");
  assert.equal(new Set(notices.map((e) => e.id)).size, notices.length);
});

void test("a notice entry with text before its first block still maps to notices only", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const events = mapper.push(
    JSON.stringify({
      type: "user",
      uuid: "n1",
      origin: { kind: "task-notification" },
      message: {
        role: "user",
        content:
          'Queued <summary>Fake</summary>\n<task-notification>\n<task-id>a1</task-id>\n<status>completed</status>\n<summary>Agent "A" finished</summary>\n</task-notification>',
      },
    }),
  );
  assert.deepEqual(
    events.map((e) => ["text" in e ? e.text : null, e.id]),
    [['Agent "A" finished', "n1:0"]],
  );
});

void test("a notice whose only summary sits inside its result gives no event", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const content =
    "<task-notification>\n<task-id>a2</task-id>\n<result>quoted <summary>Fake</summary></result>\n</task-notification>";
  const line = JSON.stringify({
    type: "user",
    uuid: "n2",
    origin: { kind: "task-notification" },
    message: { role: "user", content },
  });
  assert.deepEqual(mapper.push(line), []);
});

void test("typed text that starts with a wrapper tag stays visible, and a quoted duration is ignored", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const push = (uuid: string, kind: string, content: string) =>
    mapper.push(
      JSON.stringify({
        type: "user",
        uuid,
        origin: { kind },
        message: { role: "user", content },
      }),
    );
  assert.deepEqual(
    push("h1", "human", "<system-reminder>see <b>x</b></system-reminder>").map(
      (e) => e.type,
    ),
    ["notice"],
  );
  assert.deepEqual(
    push(
      "q1",
      "task-notification",
      '<task-notification>\n<summary>Agent "A" finished</summary>\n<result>took <duration_ms>5000</duration_ms></result>\n</task-notification>',
    ).map((e) => ("text" in e ? e.text : null)),
    ['Agent "A" finished'],
  );
});

void test("notice limits apply after terminal colors are removed", () => {
  const mapper = createTranscriptMapper({ cwd: "/work/repo" });
  const full = "a".repeat(500);
  const local = (content: string) =>
    JSON.stringify({ type: "system", subtype: "local_command", content });
  const events = [
    ...mapper.push(
      local(
        "<local-command-stdout>\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m</local-command-stdout>",
      ),
    ),
    ...mapper.push(local(`\u001b[1;32m${full}\u001b[0m!`)),
    ...mapper.push(
      JSON.stringify({
        type: "user",
        origin: { kind: "task-notification" },
        message: {
          role: "user",
          content: `<task-notification><summary>\u001b[32m${full}\u001b[m</summary></task-notification>`,
        },
      }),
    ),
  ];
  assert.deepEqual(
    events.map((e) => [e.type, "text" in e && e.text]),
    [
      ["notice", "Compacted (ctrl+o to see full summary)"],
      ["notice", full + "…"],
      ["notice", full],
    ],
  );
});

const userLine = (uuid: string, text: string): string =>
  JSON.stringify({
    type: "user",
    uuid,
    message: { role: "user", content: text },
  });
const stopLine = (uuid: string): string =>
  userLine(uuid, "[Request interrupted by user]");

test("a hidden user line and the stop marker after it map to no event, other lines stay", () => {
  const hidden = new Set(["u2"]);
  const mapper = createTranscriptMapper({ cwd: "", hidden });
  const lines = [
    userLine("u1", "first"),
    stopLine("m1"),
    userLine("u2", "taken back"),
    stopLine("m2"),
    userLine("u3", "third"),
    stopLine("m3"),
  ];
  const texts = lines
    .flatMap((l) => mapper.push(l))
    .map((e) => (e.type === "user" || e.type === "notice" ? e.text : e.type));
  assert.deepEqual(texts, [
    "first",
    "Stopped by you",
    "third",
    "Stopped by you",
  ]);
});

test("a marker that follows other work stays when the line before it is hidden elsewhere", () => {
  const mapper = createTranscriptMapper({ cwd: "", hidden: new Set(["u2"]) });
  const events = [userLine("u1", "first"), stopLine("m1")].flatMap((l) =>
    mapper.push(l),
  );
  assert.equal(events.length, 2);
});

void test("each saved text block has its own row and a bounded prefix", () => {
  const mapper = createTranscriptMapper({ cwd: "" });
  const text = "a".repeat(65537);
  const rows = mapper.push(
    JSON.stringify({
      type: "assistant",
      uuid: "reply",
      message: {
        content: [
          { type: "text", text: "First" },
          { type: "text", text },
        ],
      },
    }),
  );
  assert.deepEqual(
    rows.map((row) => row.id),
    ["reply:0", "reply:1"],
  );
  const last = rows[1];
  assert.equal(last.type, "assistant");
  assert.equal(last.text, text.slice(0, 65536) + "\n[truncated]");
});

test("an inline image joins its typed caption and file in a single sequence slot", () => {
  const ref = {
    id: "a",
    name: "pic",
    kind: "image" as const,
    mime: "image/png",
    size: 3,
  };
  const mapper = createTranscriptMapper({
    cwd: "",
    matchAttachments: (text, digests) => {
      assert.equal(text, "caption\n\nAttached files: /work/note");
      assert.deepEqual(digests, [
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      ]);
      return { text: "caption", attachments: [ref] };
    },
  });
  const content = [
    { type: "text", text: "caption\n\nAttached files: /work/note" },
    { type: "image", source: { type: "base64", data: "YWJj" } },
  ];
  const line = JSON.stringify({
    uuid: "u",
    type: "user",
    message: { role: "user", content },
  });
  assert.deepEqual(mapper.push(line), [
    { type: "user", text: "caption", id: "u:0", seq: 0, attachments: [ref] },
  ]);
  assert.equal(createTranscriptMapper({ cwd: "" }).push(line).length, 2);
});

test("a pasted tmux caption is unwrapped before looking up its saved path", () => {
  const file = {
    id: "one",
    name: "note.txt",
    kind: "text" as const,
    mime: "text/plain",
    size: 1,
  };
  const caption = "Line one.\nLine two.";
  const body = caption + " Attached files: /work/.dispatch-uploads/note.txt";
  const mapper = createTranscriptMapper({
    cwd: "",
    matchAttachments: (text) =>
      text === body ? { text: caption, attachments: [file] } : undefined,
  });
  const content =
    '\n\n<pasted_content id="3154">\n' +
    body +
    '\n</pasted_content id="3154">\n';
  assert.deepEqual(
    mapper.push(
      JSON.stringify({
        type: "user",
        uuid: "paste",
        message: { role: "user", content },
      }),
    ),
    [
      {
        type: "user",
        id: "paste:0",
        seq: 0,
        text: caption,
        attachments: [file],
      },
    ],
  );
});
