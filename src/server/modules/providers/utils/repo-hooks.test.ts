import test from "node:test";
import assert from "node:assert/strict";
import { repoHooks, repoRule } from "./repo-hooks.js";

test("Commands keep their order, matcher and timeout and use the repository path", () => {
  const repo = "/ws/it's here";
  const dir = "'/ws/it'\\''s here'";
  const group = {
    matcher: "Write",
    hooks: [
      { type: "command", timeout: 5, command: 'node "$CLAUDE_PROJECT_DIR/a"' },
      { type: "command", command: "echo ${CLAUDE_PROJECT_DIR}" },
    ],
  };
  assert.deepEqual(
    repoHooks(JSON.stringify({ hooks: { PreToolUse: [group] } }), repo),
    {
      PreToolUse: [
        {
          matcher: "Write",
          hooks: [
            {
              type: "command",
              timeout: 5,
              command:
                "CLAUDE_PROJECT_DIR=" +
                dir +
                " node " +
                dir.slice(0, -1) +
                "/a'",
            },
            {
              type: "command",
              command: "CLAUDE_PROJECT_DIR=" + dir + " echo " + dir,
            },
          ],
        },
      ],
    },
  );
});

test("Invalid settings supply no hooks", () => {
  for (const source of [
    "{",
    "null",
    "[]",
    '{"hooks":[]}',
    '{"hooks":{"Stop":1}}',
  ])
    assert.throws(() => repoHooks(source, "/repo"));
});

test("Only the paths in the header get a prefix", () => {
  const mark = "<!" + "-".repeat(2) + " dispatch-owned " + "-".repeat(2) + ">";
  const body = "---\npaths:\n  - 'src/**'\n  - test/**\n---\n";
  assert.equal(
    repoRule(body + "test/**", "app"),
    "---\npaths:\n  - 'app/src/**'\n  - app/test/**\n---\n" +
      mark +
      "\ntest/**",
  );
  assert.equal(repoRule("Text", "app"), mark + "\nText");
  assert.match(
    repoRule('---\npaths: ["a/**", "b/**"]\n---\nText', "app"),
    /\["app\/a\/\*\*", "app\/b\/\*\*"\]/,
  );
});

test("A list on several lines keeps the other header fields", () => {
  const text =
    '---\npaths: [\n  "src/**",\n  "test/**"\n]\ndescription: Files\n---\nText';
  assert.ok(
    repoRule(text, "web").includes(
      '  "web/src/**",\n  "web/test/**"\n]\ndescription: Files',
    ),
  );
});
