import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CLAUDE_ARGS } from "../../../../shared/types.js";
import { chatClaudeArgs } from "./chat-launch-args.js";

test("an ask chat drops the skip-permissions flag from the configured args", () => {
  assert.deepEqual(chatClaudeArgs([DEFAULT_CLAUDE_ARGS, "--verbose"], "ask"), [
    "--verbose",
  ]);
});

test("a skip chat has the flag once, also when the configured args lack it", () => {
  assert.deepEqual(chatClaudeArgs([], "skip"), [DEFAULT_CLAUDE_ARGS]);
  assert.deepEqual(chatClaudeArgs([DEFAULT_CLAUDE_ARGS], "skip"), [
    DEFAULT_CLAUDE_ARGS,
  ]);
});
