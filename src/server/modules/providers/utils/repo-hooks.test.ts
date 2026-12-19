import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { run } from "../../../shared/exec/index.js";
import { repoHooks, repoRule } from "./repo-hooks.js";

test("Commands keep their order, matcher and timeout and use the repository path", () => {
  const repo = "/ws/it's here";
  const dir = "'/ws/it'\\''s here'";
  const prefix =
    "cd " + dir + " || exit 1; export CLAUDE_PROJECT_DIR=" + dir + "; ";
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
              command: prefix + "node " + dir.slice(0, -1) + "/a'",
            },
            {
              type: "command",
              command: prefix + "echo " + dir,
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

for (const [command, expected] of [
  ['echo "a"$CLAUDE_PROJECT_DIR"/x"', "joined"],
  [`sh -c 'echo "$CLAUDE_PROJECT_DIR"'`, "nested"],
  ["if true; then pwd; fi", "folder"],
  ["( pwd )", "folder"],
  ["true && printenv CLAUDE_PROJECT_DIR", "environment"],
  ["pwd", "folder"],
] as const) {
  test(`The hook runs this command in the repository: ${command}`, async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "command-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const repo = path.join(
      fs.realpathSync(root),
      expected === "joined" ? "$(id)" : "o'brien $(id)",
    );
    fs.mkdirSync(repo);
    const settings = {
      hooks: { Stop: [{ hooks: [{ type: "command", command }] }] },
    };
    const rewritten = repoHooks(JSON.stringify(settings), repo).Stop[0].hooks[0]
      .command;
    assert.ok(rewritten);
    const { stdout } = await run("/bin/sh", ["-c", rewritten], { cwd: root });
    assert.equal(
      stdout,
      (expected === "joined" ? "a" + repo + "/x" : repo) + "\n",
    );
  });
}
