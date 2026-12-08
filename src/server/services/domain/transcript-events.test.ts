import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import type { ChatEvent } from "../../../shared/transcript-events.js";
import { createTranscriptMapper } from "./transcript-events.js";

const DIR = new URL(
  "../../test-support/fixtures/transcripts/",
  import.meta.url,
);

/** Map every line of a fixture and return the final state of each event in seq order. */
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

/** The one tool event of a fixture. */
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
  assert.ok(events[0].id.endsWith(":0"));
  assert.ok(events[2].id.endsWith(":1"));
  assert.equal(events[0].at, "2026-12-01T10:00:01.000Z");
  assert.deepEqual(mapper.format(), {
    unknownCount: 0,
    versions: ["2.1.339"],
    testedVersion: "2.1.339",
  });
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
  });
});

void test("a server tool maps to other and its encrypted result is never forwarded", () => {
  const event = tool("server-tool");
  assert.equal(event.name, "advisor");
  assert.equal(event.detail.kind, "other");
  assert.equal(event.result?.text, "(result not shown)");
  assert.ok(!JSON.stringify(event).includes("FAKE-ENCRYPTED"));
});

void test("synthetic TodoWrite maps to todos with a done count", () => {
  const event = tool("tool-todowrite");
  assert.equal(event.summary, "Todos 2/5 done");
  assert.ok(event.detail.kind === "todos");
  assert.deepEqual(event.detail.todos[2], {
    content: "Write tests",
    status: "in_progress",
  });
});

void test("synthetic ExitPlanMode maps to a plan", () => {
  const event = tool("tool-exit-plan-mode");
  assert.equal(event.summary, "Plan ready for approval");
  assert.deepEqual(event.detail, { kind: "plan", plan: "1. Parse\n2. Serve" });
});

void test("synthetic Task maps to a task like Agent", () => {
  const event = tool("tool-task");
  assert.equal(event.summary, "Task Review the diff");
  assert.equal(event.detail.kind, "task");
});

void test("synthetic MultiEdit and NotebookEdit map to edit details", () => {
  assert.equal(tool("tool-multiedit").summary, "MultiEdit src/c.ts +1 -2");
  assert.equal(
    tool("tool-notebookedit").summary,
    "NotebookEdit nb.ipynb +2 -0",
  );
});

void test("compact_boundary maps to compaction and the isCompactSummary entry after it is skipped", () => {
  const { events } = mapFixture("compaction");
  assert.deepEqual(
    events.map(({ type, ...rest }) => ({
      type,
      trigger: "trigger" in rest ? rest.trigger : undefined,
      preTokens: "preTokens" in rest ? rest.preTokens : undefined,
    })),
    [{ type: "compaction", trigger: "auto", preTokens: 160000 }],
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
      { type: "notice", text: "Set model to test" },
      { type: "error", text: "check.sh exited 2" },
      { type: "notice", text: "Auto update installed" },
      { type: "notice", text: "Scheduled task fired" },
      { type: "notice", text: "While you were away: tests passed" },
    ],
  );
});

void test("known metadata entries are skipped silently", () => {
  const { events, mapper } = mapFixture("metadata");
  assert.deepEqual(events, []);
  assert.equal(mapper.format().unknownCount, 0);
});

void test("unknown types, subtypes, parts and bad JSON map to unknown rows without the body", () => {
  const { events, mapper } = mapFixture("unknown");
  assert.deepEqual(
    events.map((e) => [e.type, "entryType" in e && e.entryType]),
    [
      ["unknown", "brand-new-entry"],
      ["unknown", "system:brand_new_subtype"],
      ["unknown", "assistant:hologram"],
      ["unknown", "invalid-json"],
    ],
  );
  assert.ok(!JSON.stringify(events).includes("BODY-MUST-NOT-LEAK"));
  assert.equal(mapper.format().unknownCount, 4);
  assert.deepEqual(mapper.format().versions.sort(), ["2.1.339", "9.9.9"]);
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
