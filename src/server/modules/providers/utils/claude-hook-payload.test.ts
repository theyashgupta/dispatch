import assert from "node:assert/strict";
import test from "node:test";
import { ingestClaudeHook } from "./claude-hook-payload.js";

void test("non-object inputs yield empty payloads", () => {
  for (const raw of [null, undefined, 1, "Stop", false, []])
    assert.deepEqual(ingestClaudeHook(raw), {});
});

void test("prompt and pending work keep only bounded fields", () => {
  const entry = { id: "x".repeat(201), command: "private", prompt: "private" };
  const body = ingestClaudeHook({
    prompt: "  " + "a".repeat(65),
    background_tasks: Array(51).fill(entry),
    session_crons: [false],
    extra: true,
  });
  assert.deepEqual(body, {
    prompt: "a".repeat(64),
    background_tasks: Array(50).fill({ id: "x".repeat(200) }),
    session_crons: [{}],
  });
});

void test("only malformed Stop messages warn once without logging content", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  ingestClaudeHook({ hook_event_name: "Stop", last_assistant_message: "ok" });
  ingestClaudeHook({ hook_event_name: "StopFailure" });
  assert.equal(warn.mock.callCount(), 0);
  ingestClaudeHook({ hook_event_name: "Stop" });
  ingestClaudeHook({
    hook_event_name: "Stop",
    last_assistant_message: ["private"],
  });
  assert.deepEqual(
    warn.mock.calls.map((call) => call.arguments),
    [
      [
        "[hooks] Stop payload without a string last_assistant_message; degrading to the pane watcher",
      ],
    ],
  );
});
