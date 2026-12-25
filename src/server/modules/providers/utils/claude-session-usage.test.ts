import assert from "node:assert/strict";
import { test } from "node:test";
import { readContextWindow, readAssistantModel } from "../index.js";
import { readTranscriptUsage } from "./claude-session-usage.js";

test("only main assistant usage contributes tokens", () => {
  const message = {
    model: "x",
    usage: {
      input_tokens: 2,
      cache_read_input_tokens: 120000,
      cache_creation_input_tokens: 3000,
      output_tokens: 900,
    },
  };
  const row = {
    type: "assistant",
    message,
    gitBranch: "feat/a",
    cwd: "/x/repo",
  };
  assert.deepEqual(readTranscriptUsage(JSON.stringify(row)), {
    model: "x",
    branch: "feat/a",
    folder: "/x/repo",
    tokens: { input: 2, cacheRead: 120000, cacheWrite: 3000, output: 900 },
  });
  for (const bad of [
    { ...row, isSidechain: true },
    { ...row, message: { ...message, model: "<synthetic>" } },
    { type: "assistant", message: {} },
  ]) {
    assert.equal(readTranscriptUsage(JSON.stringify(bad)), null);
  }
  assert.equal(
    readAssistantModel(JSON.stringify({ ...row, parent_tool_use_id: "task" })),
    null,
  );
  assert.equal(readAssistantModel(JSON.stringify(row)), "x");
  assert.equal(readTranscriptUsage('{"usage":'), null);
});

test("permission values stay neutral", () => {
  for (const [permissionMode, expected] of Object.entries({
    default: "ask",
    auto: "auto",
    acceptEdits: "acceptEdits",
    plan: "plan",
    bypassPermissions: "skip",
    unknown: null,
  })) {
    assert.equal(
      readTranscriptUsage(
        JSON.stringify({ type: "permission-mode", permissionMode }),
      )?.permissionMode ?? null,
      expected,
    );
  }
});

test("prefer the main model window and otherwise the largest valid window", () => {
  const line = JSON.stringify({
    type: "result",
    modelUsage: { x: { contextWindow: 200000 }, y: { contextWindow: 1000000 } },
  });
  assert.equal(readContextWindow(line, "x"), 200000);
  assert.equal(readContextWindow(line, "z"), 1000000);
  assert.equal(readContextWindow('{"type":"result"}'), null);
});

test("known metadata and partial stream events skip a second parse", (t) => {
  const known = {
    startedAt: "2026-12-18T10:00:00Z",
    folder: "/repo",
    branch: "main",
  };
  const line = JSON.stringify({
    type: "user",
    cwd: "/repo",
    gitBranch: "other",
    timestamp: known.startedAt,
  });
  const partial = JSON.stringify({
    type: "stream_event",
    event: {
      type: "message_start",
      message: { role: "assistant", model: "x", usage: { input_tokens: 1 } },
    },
  });
  const parse = t.mock.method(JSON, "parse");
  readAssistantModel(partial);
  readTranscriptUsage(line, known);
  assert.equal(parse.mock.callCount(), 0);
  assert.equal(
    readTranscriptUsage(line, { ...known, branch: null })?.branch,
    "other",
  );
  assert.equal(
    readTranscriptUsage(
      '{"type":"permission-mode","permissionMode":"plan"}',
      known,
    )?.permissionMode,
    "plan",
  );
  assert.equal(
    readTranscriptUsage(
      '{"type":"assistant","message":{"model":"x","usage":{"input_tokens":7}}}',
      known,
    )?.tokens?.input,
    7,
  );
});
