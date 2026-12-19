import test from "node:test";
import assert from "node:assert/strict";
import { REPO_HOOK_GIT, repoHooks, wrapRepoHooks } from "./repo-hooks.js";

test("The wrapper keeps the exact commands, order, event, matcher and timeout", () => {
  const commands = [
    'node "$CLAUDE_PROJECT_DIR/a"',
    "  echo ${CLAUDE_PROJECT_DIR}\n",
    "echo 'café'",
  ];
  const group = {
    matcher: "Write",
    hooks: commands.map((command) => ({
      type: "command",
      timeout: 5,
      command,
    })),
  };
  const hooks = repoHooks(JSON.stringify({ hooks: { PreToolUse: [group] } }));
  wrapRepoHooks(hooks, "/ws/it's here", "/app's dir/hook.mjs", true);
  assert.deepEqual(hooks, {
    PreToolUse: [
      {
        ...group,
        hooks: group.hooks.map((hook) => ({
          ...hook,
          command:
            "node '/app'\\''s dir/hook.mjs' '/ws/it'\\''s here' " +
            Buffer.from(hook.command).toString("base64url") +
            " scoped",
        })),
      },
    ],
  });
});

test("Invalid settings supply no hooks", () => {
  for (const source of [
    "{",
    "null",
    "[]",
    '{"hooks":[]}',
    '{"hooks":{"Stop":1}}',
  ])
    assert.throws(() => repoHooks(source));
});

test("The Git checks disable repository programs, optional locks and prompts", () => {
  assert.deepEqual(REPO_HOOK_GIT, {
    args: [
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "diff.external=",
      "-c",
      "core.pager=cat",
      "-c",
      "core.sshCommand=false",
      "-c",
      "protocol.ext.allow=never",
      "-c",
      "core.attributesFile=/dev/null",
    ],
    diff: ["--no-ext-diff", "--no-textconv"],
    env: {
      GIT_OPTIONAL_LOCKS: "0",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
});
