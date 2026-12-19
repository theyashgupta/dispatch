import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { IDLE_PANE, installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateTmuxEnv } from "../../test-support/fixtures.js";

const env = await isolateTmuxEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { setHooksRuntime, writeHookSettings } =
  await import("../../shared/config/index.js");
const { launchClaude, relaunchStream } = await import("./steps.js");
after(() => {
  delete process.env.FAKE_TMUX_STATE;
  env.cleanup();
});
await store.load();
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await writeHookSettings("accept");

const workspacePath = path.join(env.root, "ws");
const repo = path.join(workspacePath, "repo");
const config = path.join(repo, ".claude");
const probe = path.join(config, "hooks", "probe.mjs");
const rule = "Use the probe for each source file.";

function writeProbe() {
  fs.mkdirSync(path.dirname(probe), { recursive: true });
  fs.mkdirSync(path.join(config, "rules"));
  const command = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/probe.mjs"';
  const group = {
    matcher: "Edit|Write|MultiEdit",
    hooks: [{ type: "command", command }],
  };
  fs.writeFileSync(
    path.join(config, "settings.json"),
    JSON.stringify({ hooks: { PreToolUse: [group] } }),
  );
  fs.writeFileSync(
    probe,
    `import fs from "node:fs";
fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify({
  projectDir: process.env.CLAUDE_PROJECT_DIR,
  stdin: fs.readFileSync(0, "utf8")
}));
`,
  );
  fs.writeFileSync(
    path.join(config, "rules", "probe.md"),
    `---
paths:
  - "src/**"
---
${rule}
`,
  );
}

async function launch(mode: "start" | "resume" | "stream" | "plain") {
  fs.rmSync(workspacePath, { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  if (mode !== "plain") writeProbe();
  const branch = `probe-${mode}`;
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, branch, "");
  const tmuxSession = `dsp-${branch}`;
  await store.completeStart(card.id, undefined, {
    workspacePath,
    branch,
    tmuxSession,
  });
  const sessionId = store.getCard(card.id)?.activeSessionId;
  assert.ok(sessionId);
  if (mode === "stream") {
    await store.setSessionRuntime(card.id, sessionId, "stream");
    return relaunchStream(card.id, sessionId, undefined);
  }

  fake.reset({
    "at-prompt": "",
    [`dead-once.${tmuxSession}`]: "",
    [`next.${tmuxSession}.1`]: "",
    [`next.${tmuxSession}.2`]: IDLE_PANE,
  });
  let argv: string[] | undefined;
  await launchClaude({
    cardId: card.id,
    sessionId,
    tmuxSession,
    cwd: workspacePath,
    leadingArgs: mode === "resume" ? ["--resume", "probe-id"] : [],
    account: { id: "default" },
    onLaunched: (args) => {
      argv = args;
    },
  });
  assert.ok(argv);
  const creation = fs
    .readFileSync(path.join(fake.state, "calls.log"), "utf8")
    .split("\n")
    .find((line) => line.includes("\tnew-session\t"))
    ?.split("\t");
  assert.ok(creation);
  const index = creation.indexOf("-c");
  assert.ok(index >= 0 && creation[index + 1]);
  const variables: Record<string, string> = {};
  for (const [i, arg] of creation.entries()) {
    if (arg !== "-e") continue;
    const entry = creation[i + 1];
    const split = entry.indexOf("=");
    variables[entry.slice(0, split)] = entry.slice(split + 1);
  }
  return { argv, cwd: creation[index + 1], env: variables };
}

function hasHook(argv: readonly string[], cwd: string) {
  return argv.some((arg, i) => {
    const value =
      arg === "--settings"
        ? argv[i + 1]
        : arg.startsWith("--settings=")
          ? arg.slice("--settings=".length)
          : undefined;
    if (!value) return false;
    const json = value.trimStart().startsWith("{")
      ? value
      : fs.readFileSync(path.resolve(cwd, value), "utf8");
    const settings = JSON.parse(json) as {
      hooks?: { PreToolUse?: { hooks: { command?: string }[] }[] };
    };
    return settings.hooks?.PreToolUse?.some((group) =>
      group.hooks.some((hook) => hook.command?.includes(probe)),
    );
  });
}

function hasRule() {
  const dir = path.join(workspacePath, ".claude", "rules");
  return (
    fs.existsSync(dir) &&
    fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .some(
        (name) =>
          name.endsWith(".md") &&
          fs.readFileSync(path.join(dir, name), "utf8").includes(rule),
      )
  );
}

for (const mode of ["start", "resume", "stream"] as const) {
  const action = mode === "stream" ? "stream start" : `tmux ${mode}`;
  void test(
    `The session can use the repository hook and rule at ${action}`,
    {
      todo: "The session starts above the repository without its hook and rule.",
    },
    async () => {
      const { argv, cwd } = await launch(mode);
      const inRepo = cwd === repo || cwd.startsWith(repo + path.sep);
      const settingsHook = hasHook(argv, cwd);
      const workspaceRule = hasRule();
      console.log(
        JSON.stringify({
          action,
          argv,
          cwd,
          inRepo,
          settingsHook,
          workspaceRule,
        }),
      );
      assert.deepEqual(
        { hook: inRepo || settingsHook, rule: inRepo || workspaceRule },
        { hook: true, rule: true },
        "The session must have access to the repository hook and rule at launch.",
      );
    },
  );
}

void test("The session starts when the repository has no .claude folder", async () => {
  const { argv } = await launch("plain");
  assert.ok(argv.length > 0);
});
