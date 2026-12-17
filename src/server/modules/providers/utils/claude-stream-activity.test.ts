import test from "node:test";
import assert from "node:assert/strict";
import {
  readStreamActivity,
  toolActivityLabel,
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
  assert.equal(
    event({
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "x" },
    }),
    null,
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
