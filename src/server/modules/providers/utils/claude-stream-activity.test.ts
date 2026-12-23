import { activityView } from "../../../../shared/chat-activity.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  foldStreamActivity,
  liveActivityItems,
  newLiveTurn,
  readStreamActivity,
  toolActivityLabel,
  type StreamBlockKind,
} from "./claude-stream-activity.js";

const event = (e: unknown) =>
  readStreamActivity({ type: "stream_event", event: e });

void test("a content block start names the block kind, id, name and input", () => {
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
  for (const type of ["thinking", "text", "tool_use"])
    assert.equal(
      (
        event({
          type: "content_block_start",
          index: 0,
          content_block: { type },
        }) as { block: string }
      ).block,
      type,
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
});

void test("input deltas, block stops and tool results are read, other lines are null", () => {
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
    readStreamActivity({
      type: "user",
      message: {
        content: [
          { type: "tool_result", tool_use_id: "t1", is_error: true },
          { type: "text", text: "x" },
        ],
      },
    }),
    { kind: "tool_result", toolUseIds: ["t1"] },
  );
  assert.deepEqual(
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "x" },
    }),
    { kind: "answer", index: 0, text: "x" },
  );
  assert.equal(event({ type: "message_delta", usage: {} }), null);
  assert.equal(readStreamActivity({ type: "user", message: {} }), null);
  assert.equal(readStreamActivity("x"), null);
});

void test("a tool label is the name and the first input line, cut at 80 characters", () => {
  assert.equal(toolActivityLabel("Bash", {}), "Bash");
  assert.equal(
    toolActivityLabel("Bash", { command: "ls -1\nmore" }),
    "Bash · ls -1",
  );
  const label = toolActivityLabel("Read", { file_path: "x".repeat(200) });
  assert.equal(label, `Read · ${"x".repeat(79)}…`);
});

void test("the fold maps the advisor to a model line, stamps a tool start and formats tokens", () => {
  const live = newLiveTurn();
  const at = new Date("2026-12-17T10:00:00.000Z");
  const start = (
    block: StreamBlockKind,
    index: number,
    id: string,
    name: string,
  ) =>
    foldStreamActivity(
      live,
      { kind: "block_start", index, block, id, name, input: {} },
      at,
    );
  start("server_tool_use", 0, "s1", "advisor");
  start("tool_use", 1, "t1", "Bash");
  foldStreamActivity(
    live,
    { kind: "block_delta", index: 1, json: '{"command":"ls"}' },
    at,
  );
  foldStreamActivity(live, { kind: "block_stop", index: 1 }, at);
  live.tokens = 1500;
  assert.deepEqual(liveActivityItems(live), [
    { kind: "status", label: "Working", detail: "1.5k tokens" },
    {
      kind: "tool",
      label: "Bash · ls",
      work: { kind: "command", input: "ls" },
      startedAt: at.toISOString(),
    },
  ]);
  start("server_tool_use", 2, "s2", "advisor");
  assert.deepEqual(liveActivityItems(live)[1], {
    kind: "model",
    label: "Advising",
  });
  foldStreamActivity(live, { kind: "tool_result", toolUseIds: ["t1"] }, at);
  assert.equal(liveActivityItems(live).length, 2);
});

void test("stream tools supply plain words before the transcript arrives", () => {
  for (const [name, input, label] of [
    ["Bash", { command: "npm test\nmore" }, "Running npm test"],
    ["Bash", { description: "Check files" }, "Running Check files"],
    ["Read", { file_path: "a.ts" }, "Reading a.ts"],
    ["Edit", { file_path: "a.ts", description: "Fix typo" }, "Editing a.ts"],
    ["Write", { file_path: "b.ts" }, "Editing b.ts"],
    ["Update", { file_path: "src/b.ts" }, "Editing src/b.ts"],
    ["Edit", { file_path: "c.ts" }, "Editing c.ts"],
    ["Grep", { pattern: "abc" }, "Running Grep · abc"],
  ] as const) {
    const live = newLiveTurn();
    foldStreamActivity(
      live,
      {
        kind: "block_start",
        index: 0,
        block: "tool_use",
        id: "t",
        name,
        input,
      },
      new Date(0),
    );
    assert.equal(
      activityView({ items: liveActivityItems(live), at: "" }, [], 0).tool
        ?.label,
      label,
    );
  }
});

void test("a command takes priority over its description", () => {
  assert.equal(
    toolActivityLabel("Bash", {
      command: "npm test",
      description: "Run unit tests",
    }),
    "Bash · npm test",
  );
});

void test("child answers and thinking stay private", () => {
  const delta = {
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text: "child" },
  };
  assert.equal(
    readStreamActivity({
      type: "stream_event",
      parent_tool_use_id: "task",
      event: delta,
    }),
    null,
  );
  assert.equal(
    event({ ...delta, delta: { type: "thinking_delta", thinking: "thought" } }),
    null,
  );
});
