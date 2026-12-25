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

test("only explicit permission choices can widen a launch", () => {
  const args = [
    DEFAULT_CLAUDE_ARGS,
    "--allowedTools",
    "Edit",
    "--allowed-tools=Bash",
    "--permission-mode=bypassPermissions",
  ];
  for (const mode of ["auto", "acceptEdits"] as const) {
    assert.deepEqual(chatClaudeArgs(args, mode), ["--permission-mode", mode]);
  }
  assert.deepEqual(chatClaudeArgs(args, "unknown"), ASK);
});

test("restricted modes remove all configured tool names and the optional bypass switch", () => {
  for (const mode of ["ask", "acceptEdits", "auto"]) {
    assert.deepEqual(
      chatClaudeArgs(
        [
          "--allow-dangerously-skip-permissions",
          "--allowedTools",
          "Edit",
          "Write",
          "--verbose",
        ],
        mode,
      ),
      ["--verbose", "--permission-mode", mode === "ask" ? "manual" : mode],
    );
  }
});
