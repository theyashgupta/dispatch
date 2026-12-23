import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { CROSS_SESSION_INBOUND_VALUES } from "../../../shared/types.js";

const env = isolateEnv();
const { installHookArtifacts } = await import("./hook-setup.service.js");
const { run } = await import("../../shared/exec/index.js");
const { createKey, listKeys, readCurrent, setValue } =
  await import("./vault.service.js");
const {
  setHooksRuntime,
  updateCrossSessionInbound,
  HOOK_SCRIPT_PATH,
  HOOK_SETTINGS_PATH,
  VAULT_RUN_PATH,
  hookSettingsPath,
} = await import("../../shared/config/index.js");
after(() => env.cleanup());

const vaultDir = path.join(env.dispatchDir, "vault");
const asRoot = process.getuid?.() === 0;

/** Store two keys, one of them rotated, so every sealed file holds data. */
async function storeKeys(): Promise<void> {
  await installHookArtifacts("accept");
  for (const name of ["KEEP_A", "KEEP_B"]) {
    if (!(await listKeys()).some((k) => k.name === name)) {
      await createKey({ name, purpose: "p", value: `${name}-old` });
    }
    await setValue(name, `${name}-value`);
  }
}

async function storedState(): Promise<unknown> {
  const keys = (await listKeys()).map((k) => k.name);
  return { keys, values: await Promise.all(keys.map(readCurrent)) };
}

/** Close the vault folder and reopen it after the test, so cleanup can remove it. */
function closeVaultFolder(t: TestContext, mode: number): void {
  fs.chmodSync(vaultDir, mode);
  t.after(() => fs.chmodSync(vaultDir, 0o700));
}

interface Settings {
  crossSessionInbound?: unknown;
  hooks: Record<
    string,
    { matcher?: string; hooks: { timeout: number; command?: string }[] }[]
  >;
  idleCompaction?: boolean;
  permissions: { deny: string[] };
}

const read = (file: string) =>
  JSON.parse(fs.readFileSync(file, "utf8")) as Settings;

void test("the default settings file holds the config value", async () => {
  await installHookArtifacts("accept");
  assert.equal(read(HOOK_SETTINGS_PATH).crossSessionInbound, "accept");
  await installHookArtifacts("hold");
  assert.equal(read(HOOK_SETTINGS_PATH).crossSessionInbound, "hold");
});

void test("each value file exists with its own value", async () => {
  await installHookArtifacts("accept");
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    assert.equal(read(hookSettingsPath(value)).crossSessionInbound, value);
  }
});

void test("each loop file turns idle compaction off", async () => {
  await installHookArtifacts("accept");
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    assert.equal(read(hookSettingsPath(value)).idleCompaction, false);
  }
});

void test("every settings file keeps the hooks and the deny rule", async () => {
  await installHookArtifacts("refuse");
  const files = [
    HOOK_SETTINGS_PATH,
    ...CROSS_SESSION_INBOUND_VALUES.map((v) => hookSettingsPath(v)),
  ];
  for (const file of files) {
    const settings = read(file);
    assert.equal(settings.hooks.SessionStart?.[0]?.hooks[0]?.timeout, 5, file);
    const matchers = settings.hooks.PreToolUse?.map((e) => e.matcher);
    assert.deepEqual(
      matchers,
      ["AskUserQuestion|ExitPlanMode", "AskUserQuestion", "Bash"],
      file,
    );
    assert.equal(
      settings.hooks.PermissionRequest?.[0]?.hooks[0]?.command,
      HOOK_SCRIPT_PATH,
      file,
    );
    assert.equal(settings.permissions.deny.length, 1, file);
  }
});

void test("the hook script prints nothing, so it never answers a permission request", async () => {
  await installHookArtifacts("accept");
  let hits = 0;
  const allow = '{"hookSpecificOutput":{"decision":{"behavior":"allow"}}}';
  const server = http.createServer((req, res) => {
    hits++;
    req.resume();
    res.end(allow);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  const call = (to: number) =>
    run(
      "/usr/bin/env",
      [
        `DISPATCH_HOOK_PORT=${String(to)}`,
        "DISPATCH_HOOK_TOKEN=t",
        "DISPATCH_CARD_ID=c",
        HOOK_SCRIPT_PATH,
      ],
      { input: '{"hook_event_name":"PermissionRequest"}' },
    );
  const up = await call(port);
  await new Promise((r) => server.close(r));
  const down = await call(port);
  assert.equal(hits, 1);
  assert.equal(up.stdout, "");
  assert.equal(down.stdout, "");
});

void test("the start step sets a widened vault folder and file back to the sealed modes", async () => {
  await installHookArtifacts("accept");
  const values = path.join(vaultDir, "values.env");
  fs.chmodSync(values, 0o666);
  fs.chmodSync(vaultDir, 0o777);
  await installHookArtifacts("accept");
  assert.equal(fs.statSync(values).mode & 0o777, 0o600);
  assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o700);
});

for (const mode of [0o600, 0o000]) {
  void test(
    `a start keeps each key and value when the vault folder is ${mode.toString(8).padStart(4, "0")}`,
    {
      skip: asRoot,
    },
    async (t) => {
      await storeKeys();
      const before = await storedState();
      closeVaultFolder(t, mode);
      await installHookArtifacts("accept");
      assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o700);
      assert.deepEqual(await storedState(), before);
    },
  );
}

void test(
  "a start that cannot set the vault folder mode empties no file",
  {
    skip: asRoot,
  },
  async (t) => {
    await storeKeys();
    const before = await storedState();
    const chmod = fsp.chmod.bind(fsp);
    t.mock.method(fsp, "chmod", (file: string, mode: number) =>
      file === vaultDir || file.startsWith(vaultDir + path.sep)
        ? Promise.reject(Object.assign(new Error("denied"), { code: "EPERM" }))
        : chmod(file, mode),
    );
    const warn = t.mock.method(console, "warn", () => {});
    closeVaultFolder(t, 0o600);
    await installHookArtifacts("accept");
    assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o600);
    fs.chmodSync(vaultDir, 0o700);
    assert.deepEqual(await storedState(), before);
    const lines = warn.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(lines.some((l) => l.includes(vaultDir) && /EPERM/.test(l)));
    assert.ok(lines.some((l) => /scaffold skipped.*EACCES/.test(l)));
    assert.ok(lines.every((l) => !l.includes("-value") && !l.includes("-old")));
  },
);

void test("a start does not change the mode of a sealed file link target", async (t) => {
  await storeKeys();
  const values = path.join(vaultDir, "values.env");
  const saved = fs.readFileSync(values);
  const target = path.join(env.root, "outside-start");
  fs.writeFileSync(target, "OUTSIDE\n");
  fs.chmodSync(target, 0o644);
  fs.rmSync(values);
  fs.symlinkSync(target, values);
  t.after(() => {
    fs.rmSync(values, { force: true });
    fs.writeFileSync(values, saved, { mode: 0o600 });
  });
  t.mock.method(console, "warn", () => {});
  await installHookArtifacts("accept");
  assert.equal(fs.lstatSync(values).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(target, "utf8"), "OUTSIDE\n");
  assert.equal(fs.statSync(target).mode & 0o777, 0o644);
});

void test("a start with only a linked previous file warns and does not throw", async (t) => {
  await storeKeys();
  const moved = path.join(env.root, "vault-aside");
  fs.renameSync(vaultDir, moved);
  t.after(() => {
    fs.rmSync(vaultDir, { recursive: true, force: true });
    fs.renameSync(moved, vaultDir);
  });
  fs.mkdirSync(vaultDir, { mode: 0o700 });
  const target = path.join(env.root, "outside-previous");
  fs.writeFileSync(target, "OUTSIDE\n");
  fs.symlinkSync(target, path.join(vaultDir, "previous.env"));
  const warn = t.mock.method(console, "warn", () => {});
  await installHookArtifacts("accept");
  assert.equal(fs.readFileSync(target, "utf8"), "OUTSIDE\n");
  assert.equal(fs.readdirSync(vaultDir).length, 1);
  const lines = warn.mock.calls.map((c) => String(c.arguments[0]));
  assert.ok(
    lines.some((l) =>
      /scaffold skipped.*previous\.env: symbolic link$/.test(l),
    ),
  );
});

async function runVault(): Promise<{ code: unknown; stderr: string }> {
  try {
    await run("sh", [
      VAULT_RUN_PATH,
      "--keys",
      "KEEP_A",
      "-".repeat(2),
      "true",
    ]);
    return { code: 0, stderr: "" };
  } catch (err) {
    const { code, stderr } = err as { code?: unknown; stderr?: string };
    return { code, stderr: stderr ?? "" };
  }
}

void test("the runner runs the command when the key is set", async () => {
  await storeKeys();
  assert.deepEqual(await runVault(), { code: 0, stderr: "" });
});

void test(
  "the runner stops with a clear message when the values file cannot be read",
  { skip: asRoot },
  async (t) => {
    await storeKeys();
    const values = path.join(vaultDir, "values.env");
    fs.chmodSync(values, 0o000);
    t.after(() => fs.chmodSync(values, 0o600));
    const { code, stderr } = await runVault();
    assert.equal(code, 4);
    assert.equal(
      stderr,
      `vault-run: cannot read ${values}, see Settings, Vault\n`,
    );
  },
);

void test(
  "the runner stops with a clear message when the vault folder cannot be searched",
  { skip: asRoot },
  async (t) => {
    await storeKeys();
    closeVaultFolder(t, 0o000);
    const { code, stderr } = await runVault();
    assert.equal(code, 4);
    assert.match(
      stderr,
      /^vault-run: cannot read .*values\.env, see Settings, Vault\n$/,
    );
  },
);

void test("the runner still reports a missing or dangling values file as no vault", async (t) => {
  await storeKeys();
  const values = path.join(vaultDir, "values.env");
  const saved = fs.readFileSync(values);
  t.after(() => {
    fs.rmSync(values, { force: true });
    fs.writeFileSync(values, saved, { mode: 0o600 });
  });
  const missing = {
    code: 1,
    stderr: "vault-run: no vault configured yet, see Settings, Vault\n",
  };
  fs.rmSync(values);
  assert.deepEqual(await runVault(), missing);
  fs.symlinkSync(path.join(env.root, "no-such-file"), values);
  assert.deepEqual(await runVault(), missing);
});

const LAUNCHER = `import { pathToFileURL } from "node:url";
const {
  REPO_HOOK_TEST_SCRIPT: script,
  REPO_HOOK_TEST_REPO: repo,
  REPO_HOOK_TEST_COMMAND: encoded,
  REPO_HOOK_TEST_SCOPE: scope,
} = process.env;
process.argv = [process.execPath, script, repo, encoded, ...(scope ? [scope] : [])];
await import(pathToFileURL(script).href);
`;
const WRAPPER_LAUNCH_ARGS = ["--input-type=module", "-e", LAUNCHER];

function runWrapper({
  script,
  repo,
  encoded,
  scope,
  input,
  env,
}: {
  script: string;
  repo: string;
  encoded: string;
  scope?: "scoped";
  input: string;
  env?: Record<string, string>;
}) {
  return run(process.execPath, WRAPPER_LAUNCH_ARGS, {
    input,
    env: {
      ...env,
      REPO_HOOK_TEST_SCRIPT: script,
      REPO_HOOK_TEST_REPO: repo,
      REPO_HOOK_TEST_COMMAND: encoded,
      REPO_HOOK_TEST_SCOPE: scope ?? "",
    },
  });
}

test("The hook runs in the repository of the file or folder and in each repository for Stop", async () => {
  await installHookArtifacts("accept");
  const [a, b] = ["app", "app-two"].map((name) => path.join(env.root, name));
  for (const repo of [a, b]) fs.mkdirSync(repo);
  const script = path.join(env.dispatchDir, "repo-hook.mjs");
  async function invoke(repo: string, input: string, command = "pwd; cat") {
    return (
      await runWrapper({
        script,
        repo,
        encoded: Buffer.from(command).toString("base64url"),
        scope: "scoped",
        input,
      })
    ).stdout;
  }
  const alias = path.join(env.root, "alias");
  fs.symlinkSync(env.root, alias);
  const existing = path.join(a, "existing");
  fs.writeFileSync(existing, "");
  const both = [a, b];
  for (const [body, expected] of [
    [{ tool_input: { file_path: path.join(a, "input") }, cwd: b }, [a]],
    [{ tool_input: { file_path: path.join(b, "input") }, cwd: a }, [b]],
    [{ tool_input: { notebook_path: path.join(b, "input") } }, [b]],
    [{ tool_input: { file_path: path.join(alias, "app", "existing") } }, [a]],
    [
      { tool_input: { file_path: path.join(alias, "app", "new", "file") } },
      [a],
    ],
    [{ cwd: path.join(alias, "app-two") }, [b]],
    [
      {
        tool_input: { file_path: path.join(path.dirname(env.root), "outside") },
        cwd: a,
      },
      both,
    ],
    [{ cwd: a }, [a]],
    [{ hook_event_name: "Stop" }, both],
    [{ hook_event_name: "Stop", cwd: env.root }, both],
    [{ tool_name: "Bash", cwd: env.root }, both],
    [{ tool_name: "Bash", cwd: path.join(a, "src") }, [a]],
    [{ tool_name: "Bash", cwd: path.dirname(env.root) }, both],
    ["{", both],
  ] as const) {
    const input = typeof body === "string" ? body : JSON.stringify(body);
    for (const repo of both) {
      assert.equal(
        await invoke(repo, input),
        expected.includes(repo) ? fs.realpathSync(repo) + "\n" + input : "",
        input,
      );
    }
  }
  await assert.rejects(invoke(a, "{}", "exit 7"), { code: 7 });
});

test("An unscoped hook keeps its shell command, folder, environment and error output", async () => {
  await installHookArtifacts("accept");
  const repo = path.join(fs.realpathSync(env.root), "o'brien repo");
  fs.mkdirSync(repo);
  const script = path.join(env.dispatchDir, "repo-hook.mjs");
  const input = JSON.stringify({
    tool_input: { file_path: path.join(env.root, "other", "file") },
  });
  const invoke = (command: string) =>
    runWrapper({
      script,
      repo,
      encoded: Buffer.from(command).toString("base64url"),
      input,
      env: { CLAUDE_PROJECT_DIR: "wrong" },
    });
  for (const command of [
    'echo "$CLAUDE_PROJECT_DIR"; pwd',
    'echo "${CLAUDE_PROJECT_DIR}"; pwd',
    `sh -c 'echo "$CLAUDE_PROJECT_DIR"; pwd'`,
    `bash -c 'echo "$CLAUDE_PROJECT_DIR"; pwd'`,
    "if true; then printenv CLAUDE_PROJECT_DIR; fi; ( pwd )",
    "true && printenv CLAUDE_PROJECT_DIR; pwd",
  ]) {
    assert.equal((await invoke(command)).stdout, repo + "\n" + repo + "\n");
  }
  await assert.rejects(invoke("cat; echo blocked >&2; exit 2"), {
    code: 2,
    stderr: "blocked\n",
    stdout: input,
  });
});

void test("installation and inbound rewrites use the detected CLI version for every settings file", async () => {
  const files = [
    HOOK_SETTINGS_PATH,
    ...CROSS_SESSION_INBOUND_VALUES.map((value) => hookSettingsPath(value)),
  ];
  for (const version of ["2.1.356", "2.1.355", null]) {
    const check = () => {
      for (const file of files) {
        assert.equal(
          Object.hasOwn(read(file).hooks, "MessageDisplay"),
          version === "2.1.356",
          file,
        );
      }
    };
    await installHookArtifacts("accept", version);
    check();
    setHooksRuntime({
      capable: version !== null,
      version,
      port: 1,
      statusChannel: "auto",
    });
    await updateCrossSessionInbound("hold");
    assert.equal(read(HOOK_SETTINGS_PATH).crossSessionInbound, "hold");
    check();
  }
});
