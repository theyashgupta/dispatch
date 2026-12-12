import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CLAUDE_ARGS } from "../../../../shared/types.js";
import { chatClaudeArgs } from "./chat-launch-args.js";

const ASK = ["--permission-mode", "manual"];

test("an ask chat drops the skip-permissions flag and pins the manual mode", () => {
  assert.deepEqual(chatClaudeArgs([DEFAULT_CLAUDE_ARGS, "--verbose"], "ask"), [
    "--verbose",
    ...ASK,
  ]);
});

test("an ask chat drops a configured permission mode in both forms and the skip flag", () => {
  assert.deepEqual(
    chatClaudeArgs(
      [
        DEFAULT_CLAUDE_ARGS,
        "--permission-mode",
        "bypassPermissions",
        "--verbose",
      ],
      "ask",
    ),
    ["--verbose", ...ASK],
  );
  assert.deepEqual(
    chatClaudeArgs(["--permission-mode=acceptEdits", "--verbose"], "ask"),
    ["--verbose", ...ASK],
  );
});

test("an ask chat drops configured allowed tools in both spellings", () => {
  assert.deepEqual(
    chatClaudeArgs(
      ["--allowedTools", "Edit", "--allowed-tools=Bash", "--verbose"],
      "ask",
    ),
    ["--verbose", ...ASK],
  );
});

test("a skip chat drops a configured permission mode and keeps the skip flag once", () => {
  assert.deepEqual(
    chatClaudeArgs(["--permission-mode", "plan", DEFAULT_CLAUDE_ARGS], "skip"),
    [DEFAULT_CLAUDE_ARGS],
  );
  assert.deepEqual(chatClaudeArgs([], "skip"), [DEFAULT_CLAUDE_ARGS]);
  assert.deepEqual(chatClaudeArgs(["--allowedTools", "Edit"], "skip"), [
    "--allowedTools",
    "Edit",
    DEFAULT_CLAUDE_ARGS,
  ]);
});
