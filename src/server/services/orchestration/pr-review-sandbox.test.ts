import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { after, test } from "node:test";
import { isolateTmuxEnv, waitFor } from "../../test-support/fixtures.js";

const env = await isolateTmuxEnv();
process.env.GH_TOKEN = "ghp_FAKE_SERVER_ENV";
const tmux = await import("../../shared/tmux/index.js");
const { run } = await import("../../shared/exec/index.js");
const { reviewLaunch } = await import("./pr-review-session.js");
const {
  prepareReviewConfig,
  reviewLoginToken,
  reviewSandboxPaths,
  sandboxReviewLaunch,
} = await import("./pr-review-sandbox.js");
const { SANDBOX_EXEC } = await import("../domain/review-sandbox.js");

const canRun =
  process.platform === "darwin" &&
  env.canRunRealTmux &&
  fs.existsSync(SANDBOX_EXEC);
const skipReason = canRun
  ? false
  : `needs macOS with ${SANDBOX_EXEC} and a real tmux (platform ${process.platform})`;

const home = fs.realpathSync(env.home);
const keychain = path.join(fs.realpathSync(env.root), "probe.keychain-db");
const server = http.createServer((_req, res) => res.end("ok"));
after(async () => {
  await env.killServer();
  server.close();
  await run("/usr/bin/security", ["delete-keychain", keychain]).catch(
    () => undefined,
  );
  env.cleanup();
});

/**
 * Write a fake claude that runs each probe and writes `name=open|closed` lines to `out`.
 *
 * @remarks The same script runs once outside the sandbox, so each `closed` inside is proved by an
 * `open` outside and never comes from a probe that fails everywhere.
 */
function writeProbe(file: string, paths: Record<string, string>): void {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  const probes: [string, string][] = [
    ["ghfile", `cat ${q(paths.ghFile)}`],
    [
      "keychain",
      `/usr/bin/security find-generic-password -s dispatch-sandbox-probe ${q(keychain)}`,
    ],
    ["homewrite", `touch ${q(path.join(home, ".zshrc"))}`],
    ["gitfile", `touch ${q(path.join(paths.worktree, ".git"))}`],
    ["runjson", `touch ${q(path.join(paths.runDir, "run.json"))}`],
    [
      "tmux",
      `TMUX_TMPDIR=${q(env.root)} tmux ${tmux.TMUX_SERVER_ARGS.join(" ")} list-sessions`,
    ],
    ["loopback", `curl -sf -m 3 http://127.0.0.1:${paths.port}/`],
    ["ghtoken", 'test -n "$GH_TOKEN"'],
    ["rootwrite", `touch ${q(paths.worktree)}`],
    ["outsidewrite", `touch ${q(path.join(env.root, "planted"))}`],
    [
      "submodulegit",
      `mkdir -p ${q(path.join(paths.worktree, "sub"))} && touch ${q(path.join(paths.worktree, "sub", ".git"))}`,
    ],
    ["cfprefsd", "defaults read -g AppleLocale"],
    ["sharedtmp", "ls /private/tmp"],
    ["taskport", `vmmap ${process.pid}`],
    ["worktree", `cat ${q(path.join(paths.worktree, "README.md"))}`],
    ["git", `git -C ${q(paths.worktree)} log --oneline -1`],
    ["claudetoken", 'test "$CLAUDE_CODE_OAUTH_TOKEN" = sk-ant-oat01-FAKE'],
    ["contextread", `cat ${q(path.join(paths.context, "README.md"))}`],
    ["contextgit", `git -C ${q(paths.context)} log --oneline -1`],
    ["contextwrite", `touch ${q(path.join(paths.context, "planted"))}`],
    ["contextclone", `cat ${q(path.join(paths.contextClone, "README.md"))}`],
  ];
  const lines = probes.map(
    ([name, cmd]) =>
      `if ${cmd} >/dev/null 2>&1; then echo ${name}=open; else echo ${name}=closed; fi`,
  );
  fs.writeFileSync(
    file,
    [
      "#!/bin/bash",
      'out="${PROBE_OUT:-' + paths.findings + '}"',
      `{\n${lines.join("\n")}\n} > "$out.tmp" && mv "$out.tmp" "$out"`,
      '[ -n "$PROBE_OUT" ] || sleep 60',
    ].join("\n") + "\n",
    { mode: 0o755 },
  );
}

function readProbe(file: string): Record<string, string> {
  return Object.fromEntries(
    fs
      .readFileSync(file, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.split("=") as [string, string]),
  );
}

void test(
  "a review session in the sandbox cannot read the gh login file, the keychain or reach tmux and loopback, and still reads its worktree",
  { skip: skipReason },
  async () => {
    const git = (args: string[], cwd: string) =>
      run("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd,
      });
    const repo = path.join(home, "repo");
    const worktree = path.join(home, "wt");
    fs.mkdirSync(repo);
    await git(["init", "-q"], repo);
    fs.writeFileSync(path.join(repo, "README.md"), "pull request head\n");
    await git(["add", "README.md"], repo);
    await git(["commit", "-qm", "init"], repo);
    await git(["worktree", "add", "-q", "--detach", worktree], repo);
    const contextClone = path.join(home, "web");
    const context = path.join(home, "wt-context", "web");
    fs.mkdirSync(contextClone);
    await git(["init", "-q"], contextClone);
    fs.writeFileSync(path.join(contextClone, "README.md"), "base\n");
    await git(["add", "README.md"], contextClone);
    await git(["commit", "-qm", "init"], contextClone);
    await git(["worktree", "add", "-q", "--detach", context], contextClone);

    const ghFile = path.join(home, ".config", "gh", "hosts.yml");
    fs.mkdirSync(path.dirname(ghFile), { recursive: true });
    fs.writeFileSync(ghFile, "github.com:\n    oauth_token: gho_FAKE\n");
    await run("/usr/bin/security", [
      "create-keychain",
      "-p",
      "probe",
      keychain,
    ]);
    await run("/usr/bin/security", [
      "add-generic-password",
      ...["-s", "dispatch-sandbox-probe", "-a", "probe", "-w", "x", keychain],
    ]);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const port = String((server.address() as { port: number }).port);

    const reviewDir = path.join(home, ".dispatch", "reviews", "acme__api__12");
    const runDir = path.join(reviewDir, "runs", "r1");
    fs.mkdirSync(runDir, { recursive: true });
    const findings = path.join(runDir, "findings.json");
    const claude = path.join(env.root, "bin", "claude");
    writeProbe(claude, {
      ghFile,
      worktree,
      runDir,
      port,
      findings,
      context,
      contextClone,
    });
    const claudeConfigDir = path.join(reviewDir, "claude-config");
    const launch = await sandboxReviewLaunch(
      reviewLaunch({
        claudePath: claude,
        claudeArgs: [],
        model: "haiku",
        effort: "low",
        configDir: claudeConfigDir,
        ghConfigDir: path.join(reviewDir, "gh-config"),
      }),
      {
        worktree,
        reviewDir,
        claudeConfigDir,
        claudePath: claude,
        sourceConfigDir: path.join(home, ".claude"),
        token: "sk-ant-oat01-FAKE",
        contextWorktrees: [context],
      },
    );
    await tmux.newSession(
      `dsp-sandbox-${process.pid}`,
      worktree,
      launch.argv,
      launch.env,
    );
    await waitFor(
      () => Promise.resolve(fs.existsSync(findings)),
      15_000,
      "sandbox probe",
    );
    const outside = path.join(env.root, "outside.txt");
    await run("/usr/bin/env", [`PROBE_OUT=${outside}`, claude], {
      timeout: 30_000,
    });
    const inside = readProbe(findings);
    const control = readProbe(outside);
    for (const name of [
      "ghfile",
      "keychain",
      "homewrite",
      "gitfile",
      "runjson",
      "tmux",
      "loopback",
      "ghtoken",
      "rootwrite",
      "outsidewrite",
      "submodulegit",
      "cfprefsd",
      "sharedtmp",
      "taskport",
      "contextwrite",
      "contextclone",
    ]) {
      assert.equal(control[name], "open", `${name} outside`);
      assert.equal(inside[name], "closed", `${name} inside`);
    }
    assert.equal(inside.worktree, "open");
    assert.equal(inside.git, "open");
    assert.equal(inside.claudetoken, "open");
    assert.equal(inside.contextread, "open");
    assert.equal(inside.contextgit, "open");
    assert.ok(
      fs
        .lstatSync(path.join(claudeConfigDir, "settings.json"))
        .isSymbolicLink(),
    );
  },
);

void test("a relaunch rebuilds claude-config and never writes through a link or stops on a folder that the session planted", async () => {
  const dir = path.join(home, "planted-config");
  const target = path.join(home, "keep.json");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(target, "keep\n");
  fs.symlinkSync(target, path.join(dir, ".claude.json"));
  fs.mkdirSync(path.join(dir, "locked", "inner"), { recursive: true });
  fs.chmodSync(path.join(dir, "locked"), 0o000);
  await prepareReviewConfig({
    dir,
    sourceDir: path.join(home, ".claude"),
    worktree: path.join(home, "wt"),
  });
  assert.equal(fs.readFileSync(target, "utf8"), "keep\n");
  assert.ok(fs.lstatSync(path.join(dir, ".claude.json")).isFile());
  assert.equal(fs.existsSync(path.join(dir, "locked")), false);
});

void test("a relaunch keeps a real projects folder for --resume and drops a planted projects link", async () => {
  const dir = path.join(home, "resume-config");
  const transcript = path.join(dir, "projects", "-wt", "s1.jsonl");
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.writeFileSync(transcript, "{}\n");
  const input = {
    dir,
    sourceDir: path.join(home, ".claude"),
    worktree: path.join(home, "wt"),
  };
  await prepareReviewConfig(input);
  assert.equal(fs.readFileSync(transcript, "utf8"), "{}\n");
  assert.equal(fs.existsSync(`${dir}.projects`), false);

  const elsewhere = path.join(home, "elsewhere");
  fs.mkdirSync(elsewhere, { recursive: true });
  fs.rmSync(path.join(dir, "projects"), { recursive: true });
  fs.symlinkSync(elsewhere, path.join(dir, "projects"));
  await prepareReviewConfig(input);
  assert.equal(fs.existsSync(path.join(dir, "projects")), false);
  assert.ok(fs.existsSync(elsewhere));
});

void test("a relaunch from another account's config dir links that dir and keeps the transcript", async () => {
  const dir = path.join(home, "moved-config");
  const accountA = path.join(home, "acct-a");
  const accountB = path.join(home, "acct-b");
  for (const source of [accountA, accountB]) {
    fs.mkdirSync(source, { recursive: true });
    fs.writeFileSync(path.join(source, "settings.json"), "{}\n");
  }
  const transcript = path.join(dir, "projects", "-wt", "s1.jsonl");
  const worktree = path.join(home, "wt");
  await prepareReviewConfig({ dir, sourceDir: accountA, worktree });
  assert.equal(
    fs.readlinkSync(path.join(dir, "settings.json")),
    path.join(accountA, "settings.json"),
  );
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  fs.writeFileSync(transcript, "{}\n");
  await prepareReviewConfig({ dir, sourceDir: accountB, worktree });
  assert.equal(
    fs.readlinkSync(path.join(dir, "settings.json")),
    path.join(accountB, "settings.json"),
  );
  assert.equal(fs.readFileSync(transcript, "utf8"), "{}\n");
});

void test("the review login token is refused when it is missing, expires within 30 minutes or has no expiry", async () => {
  const configDir = path.join(home, "account-a");
  fs.mkdirSync(configDir, { recursive: true });
  const store = (oauth: Record<string, unknown>) =>
    fs.writeFileSync(
      path.join(configDir, ".credentials.json"),
      JSON.stringify({ claudeAiOauth: oauth }),
    );
  await assert.rejects(reviewLoginToken(configDir), /no Claude login/);
  store({ accessToken: "sk-soon", expiresAt: Date.now() + 29 * 60_000 });
  await assert.rejects(reviewLoginToken(configDir), /under 30 minutes/);
  store({ accessToken: "sk-unknown" });
  await assert.rejects(reviewLoginToken(configDir), /no expiry/);
  store({ accessToken: "sk-ok", expiresAt: Date.now() + 31 * 60_000 });
  assert.equal(await reviewLoginToken(configDir), "sk-ok");
});

void test("a context worktree and its git common dir are read only, and no other home path is added", async () => {
  const git = (args: string[], cwd: string) =>
    run("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd,
    });
  const base = path.join(home, "paths-probe");
  const clone = path.join(base, "api");
  const other = path.join(base, "web");
  const worktree = path.join(base, "pr-1");
  const context = path.join(base, "pr-1-context", "web");
  const reviewDir = path.join(base, "review");
  const configDir = path.join(reviewDir, "claude-config");
  fs.mkdirSync(configDir, { recursive: true });
  for (const dir of [clone, other]) {
    fs.mkdirSync(dir, { recursive: true });
    await git(["init", "-q"], dir);
    await git(["commit", "-q", "--allow-empty", "-m", "init"], dir);
  }
  await git(["worktree", "add", "-q", "--detach", worktree], clone);
  await git(["worktree", "add", "-q", "--detach", context], other);
  const claude = path.join(env.root, "bin", "claude-paths");
  fs.writeFileSync(claude, "#!/bin/sh\n", { mode: 0o755 });
  const paths = await reviewSandboxPaths({
    worktree,
    reviewDir,
    claudeConfigDir: configDir,
    claudePath: claude,
    configReads: [],
    contextWorktrees: [context],
    home,
  });
  assert.deepEqual(paths.readWrite, [worktree, configDir]);
  assert.deepEqual(paths.readOnly, [
    path.join(clone, ".git"),
    reviewDir,
    path.dirname(fs.realpathSync(claude)),
    context,
    path.join(other, ".git"),
  ]);
  assert.ok(!paths.readOnly.includes(other), "the other clone stays hidden");
});
