import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../../shared/board-key.js";
import { IDLE_PANE, installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateTmuxEnv } from "../../test-support/fixtures.js";

const env = await isolateTmuxEnv();
const fake = installFakeTmux(env);
const { run } = await import("../../shared/exec/index.js");
const { initMainRepository, commitEmpty } =
  await import("../../shared/git/index.js");
const { store } = await import("../../store/board.store.js");
const { installHookArtifacts } = await import("../../modules/vault/index.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { launchClaude, relaunchStream, steps } =
  await import("../../services/orchestration/steps.js");
after(() => {
  delete process.env.FAKE_TMUX_STATE;
  env.cleanup();
});
await store.load();
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await installHookArtifacts("accept");

const workspacePath = path.join(env.root, "ws");
const repo = path.join(workspacePath, "repo");
const config = path.join(repo, ".claude");
const probe = path.join(config, "hooks", "probe.mjs");

function writeProbe() {
  fs.mkdirSync(path.dirname(probe), { recursive: true });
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
}

const output = path.join(workspacePath, ".claude");
const mark = path.join(output, ".dispatch-owned");
const settingsFile = path.join(output, "settings.json");
async function launch(
  mode: "start" | "resume" | "stream" | "plain",
  enabled = true,
  multi = false,
) {
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...defaultBoardPolicy(DEFAULT_BOARD_KEY),
    repoHooks: enabled,
    sessionRuntime: mode === "stream" ? "stream" : "tmux",
  });
  fs.rmSync(workspacePath, { recursive: true, force: true });
  fs.mkdirSync(repo, { recursive: true });
  if (mode !== "plain") writeProbe();
  const branch = `probe-${mode}`;
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, branch, "");
  const repos = [repo];
  if (multi) {
    const second = path.join(workspacePath, "second's repo");
    fs.cpSync(repo, second, { recursive: true });
    repos.push(second);
  }
  for (const cwd of repos) {
    await initMainRepository(cwd);
    await run("git", ["config", "user.name", "Test"], { cwd });
    await run("git", ["config", "user.email", "test@example.com"], { cwd });
    await run("git", ["add", "-f", "."], { cwd });
    await commitEmpty(cwd);
  }
  await store.setCardWorkspace(card.id, {
    folder: workspacePath,
    repos: repos.map((p) => ({ path: p, base: "main" })),
  });
  const tmuxSession = `dsp-${branch}`;
  if (mode === "stream") {
    const ctx = {
      card,
      workspacePath,
      warnings: [],
      requestedAccountId: "default",
    } as unknown as import("../../services/orchestration/steps.js").SagaContext;
    const start = steps.find((step) => step.name === "starting claude");
    assert.ok(start);
    await start.run(ctx);
    assert.ok(ctx.stream);
    await store.completeStart(card.id, undefined, {
      workspacePath,
      branch,
      tmuxSession: undefined,
    });
    return {
      ...ctx.stream.launch,
      cardId: card.id,
      sessionId: ctx.stream.sessionId,
    };
  }
  await store.completeStart(card.id, undefined, {
    workspacePath,
    branch,
    tmuxSession,
  });
  const sessionId = store.getCard(card.id)?.activeSessionId;
  assert.ok(sessionId);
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
  return { cardId: card.id, sessionId, argv, cwd: creation[index + 1] };
}

function checkSingleCommand() {
  const [command] = commands();
  assert.match(command, /^node .*repo-hook\.mjs/);
  assert.ok(!command.endsWith(" scoped"));
  assert.equal(
    Buffer.from(command.split(" ").at(-1)!, "base64url").toString(),
    'node "$CLAUDE_PROJECT_DIR/.claude/hooks/probe.mjs"',
  );
}

function commands(): string[] {
  assert.doesNotMatch(
    fs.readFileSync(settingsFile, "utf8"),
    /CLAUDE_PROJECT_DIR/,
  );
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8")) as {
    hooks: { PreToolUse: { hooks: { command: string }[] }[] };
  };
  return settings.hooks.PreToolUse.flatMap((group) =>
    group.hooks.map((h) => h.command),
  );
}

for (const mode of ["start", "resume", "stream"] as const) {
  const action = mode === "stream" ? "stream start" : `tmux ${mode}`;
  void test(`The session can use the repository hook at ${action}`, async () => {
    const { cwd } = await launch(mode);
    assert.equal(cwd, workspacePath);
    checkSingleCommand();
    assert.ok(fs.existsSync(mark));
  });
}

void test("A review card keeps its pull request on resume and gets no files", async () => {
  const { resumeSession } =
    await import("../../services/orchestration/resume-session.js");
  const { withMemoryFakes } =
    await import("../../test-support/memory-fixtures.js");
  const { killTtyd } = await import("../../adapters/ttyd.js");
  const { cardId, sessionId } = await launch("start", false);
  const card = store.getCard(cardId);
  assert.ok(card?.tmuxSession);
  const name = card.tmuxSession;
  const reviewPr = {
    repo: "org/repo",
    number: 3,
    head: "feature",
    base: "main",
    url: "https://example.com/3",
  };
  card.reviewPr = { ...reviewPr };
  await store.markSessionLost(cardId, sessionId);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...defaultBoardPolicy(DEFAULT_BOARD_KEY),
    repoHooks: true,
  });
  fake.reset({ "at-prompt": "", sticky: "", [`dead.${name}`]: "" });
  try {
    await withMemoryFakes([2048], () => resumeSession(cardId));
    assert.deepEqual(store.getCard(cardId)?.reviewPr, reviewPr);
    assert.match(
      fs.readFileSync(path.join(fake.state, "calls.log"), "utf8"),
      /new-session/,
    );
    assert.equal(fs.existsSync(output), false);
  } finally {
    killTtyd(name);
  }
});

void test("The policy keeps the same arguments and folder", async () => {
  const off = await launch("start", false);
  assert.equal(fs.existsSync(output), false);
  const on = await launch("start");
  assert.deepEqual(on.argv, off.argv);
  assert.equal(on.cwd, off.cwd);
});

void test("Two repositories supply separate commands", async () => {
  await launch("start", true, true);
  const hooks = commands();
  assert.equal(hooks.length, 2);
  assert.ok(hooks.every((hook) => hook.endsWith(" scoped")));
  for (const projectDir of [repo, path.join(workspacePath, "second's repo")]) {
    const input = JSON.stringify({
      tool_input: { file_path: path.join(projectDir, "file") },
    });
    const out = path.join(env.root, "probe.json");
    for (const command of hooks) {
      const script = path.join(env.root, "probe.sh");
      fs.writeFileSync(script, command);
      await run("/bin/sh", ["-c", '. "$REPO_HOOK_TEST_SCRIPT"'], {
        input,
        cwd: workspacePath,
        env: { PROBE_OUT: out, REPO_HOOK_TEST_SCRIPT: script },
      });
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")), {
      projectDir,
      stdin: input,
    });
  }
});

void test("A stream reads the files again after an account move", async () => {
  const { cardId, sessionId } = await launch("stream");
  const id = await addAccount();
  await store.setPendingAccount(cardId, sessionId, id);
  fs.rmSync(output, { recursive: true, force: true });
  const moved = await relaunchStream(cardId, sessionId, "probe-id");
  assert.equal(moved.accountId, id);
  assert.equal(moved.cwd, workspacePath);
  checkSingleCommand();
  assert.ok(fs.existsSync(mark));
});

void test("The session starts when the repository has no .claude folder", async () => {
  const { argv } = await launch("plain");
  assert.ok(argv.length > 0);
  assert.equal(fs.existsSync(output), false);
});

async function addAccount() {
  const accounts =
    await import("../../services/orchestration/claude-accounts.js");
  const id = "b2b2b2b2-0000-4000-8000-000000000002";
  await accounts.upsertAccount({
    id,
    email: "test@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  await accounts.materializeConfigDir(id);
  return id;
}

for (const action of ["terminal resume", "terminal account move"]) {
  for (const enabled of [true, false]) {
    void test(`A ${action} ${enabled ? "adds" : "removes"} the workspace hooks`, async () => {
      const { cardId, sessionId } = await launch("start", !enabled);
      assert.equal(fs.existsSync(settingsFile), !enabled);
      assert.equal(fs.existsSync(mark), !enabled);
      await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
        ...defaultBoardPolicy(DEFAULT_BOARD_KEY),
        repoHooks: enabled,
      });
      await store.setClaudeSessionId(cardId, sessionId, "conv-1");
      if (action === "terminal resume") {
        const { resumeSession } =
          await import("../../services/orchestration/resume-session.js");
        await store.setSessionStateIfSession(cardId, sessionId, "released");
        fake.reset({ "at-prompt": "", sticky: "" });
        await resumeSession(cardId);
      } else {
        const { moveSessionAccount } =
          await import("../../services/orchestration/session-account-move.js");
        fake.reset();
        assert.equal(
          await moveSessionAccount(cardId, await addAccount()),
          "moved",
        );
      }
      assert.equal(fs.existsSync(settingsFile), enabled);
      assert.equal(fs.existsSync(mark), enabled);
      if (enabled) checkSingleCommand();
    });
  }
}

void test("Only repositories with trusted hooks count for the path check", async (t) => {
  const { cardId, sessionId } = await launch("stream", true, true);
  fs.appendFileSync(probe, " ");
  const warn = t.mock.method(console, "warn", () => {});
  await relaunchStream(cardId, sessionId, undefined);
  assert.equal(warn.mock.callCount(), 1);
  assert.equal(commands().length, 1);
  checkSingleCommand();
});

void test("An inherited session checks the branch of its stored parent", async () => {
  const { syncWorkspace } =
    await import("../../services/orchestration/steps.js");
  const { cardId, sessionId } = await launch("stream");
  const card = store.getCard(cardId);
  assert.ok(card?.branch);
  const child = await store.reserveNewSession(
    cardId,
    card.identifier,
    sessionId,
  );
  assert.ok(child);
  assert.equal(card.branch, "probe-stream");
  await run("git", ["checkout", "-b", "probe-stream"], { cwd: repo });
  fs.appendFileSync(probe, "\n");
  await run("git", ["add", "-f", ".claude"], { cwd: repo });
  await commitEmpty(repo);
  fs.rmSync(output, { recursive: true });
  await syncWorkspace(store.getCard(cardId), child.sessionId, workspacePath);
  checkSingleCommand();
});
