import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const script = path.join(import.meta.dirname, "second-server.sh");
const system = '    "/Library/Keychains/System.keychain"';

function fixture(t) {
  const real = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "lab ")));
  t.after(() => fs.rmSync(real, { recursive: true, force: true }));
  const home = path.join(real, "app-lab/d");
  const data = path.join(home, "data");
  const config = path.join(data, "config.json");
  const versions = path.join(real, ".nvm/versions/node");
  const bin = path.join(versions, "v22.10.0/bin");
  fs.mkdirSync(bin, { recursive: true });
  const older = path.join(versions, "v22.9.0/bin");
  fs.mkdirSync(older, { recursive: true });
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  function stub(name, body) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, {
      mode: 0o700,
    });
  }
  stub(
    "security",
    `echo "$HOME $*" > "$LOG"
printf '%s\\n' "$KEYCHAINS"
exit "$FAIL"`,
  );
  stub("lsof", 'echo "$*" > "$LOG.port"; exit "$BUSY"');
  stub("npm", 'echo "$PWD $*"; env');
  fs.symlinkSync(path.join(bin, "npm"), path.join(older, "npm"));
  const log = path.join(real, "calls");
  const kept = {
    USER: "1",
    LOGNAME: "2",
    SHELL: "/bin/sh",
    TERM: "dumb",
    LANG: "C",
  };
  function run(overrides = {}) {
    const result = spawnSync(script, [], {
      cwd: real,
      encoding: "utf8",
      env: {
        ...kept,
        HOME: real,
        PATH: `${bin}:/usr/bin:/bin`,
        LOG: log,
        KEYCHAINS: system,
        FAIL: "0",
        BUSY: "1",
        CLAUDE_CONFIG_DIR: real,
        DISPATCH_DIR: real,
        DISPATCH_TEST_SWEEP: "all",
        GIT_SSH_COMMAND: "inherited",
        TMUX: "inherited",
        TMUX_TMPDIR: real,
        ...overrides,
      },
    });
    if (result.error) throw result.error;
    return result;
  }
  function start(overrides) {
    const result = run(overrides);
    assert.equal(result.status, 0, result.stderr);
    const [command, ...lines] = result.stdout.trimEnd().split("\n");
    assert.equal(command, `${path.dirname(import.meta.dirname)} run start`);
    assert.ok(!lines.includes(`DISPATCH_DIR=${home}/.dispatch`));
    const expected = {
      ...kept,
      HOME: home,
      DISPATCH_DIR: data,
      DISPATCH_TEST_SWEEP: "own",
      GIT_SSH_COMMAND: "/usr/bin/false",
      TMUX_TMPDIR: path.join(home, "tmux"),
      PATH: `${bin}:/opt/homebrew/bin:${real}/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
    };
    for (const [key, value] of Object.entries(expected)) {
      assert.ok(lines.includes(`${key}=${value}`), key);
    }
    assert.doesNotMatch(result.stdout, /^(CLAUDE_CONFIG_DIR|TMUX|LOG)=/m);
    assert.ok(fs.lstatSync(expected.TMUX_TMPDIR).isDirectory());
    assert.equal(fs.readFileSync(log, "utf8"), `${home} list-keychains\n`);
  }
  function refuse(overrides, message) {
    const result = run(overrides);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, message);
    assert.equal(result.stdout, "");
  }
  return { real, home, data, config, log, start, refuse };
}

test("starts from another folder and recreates deleted data", (t) => {
  const { real, home, data, config, log, start } = fixture(t);
  start({ HOME: path.join(real, "app-lab/home") });
  assert.deepEqual(JSON.parse(fs.readFileSync(config, "utf8")), { port: 4720 });
  assert.match(fs.readFileSync(`${log}.port`, "utf8"), /:4720\b/);
  fs.rmSync(data, { recursive: true });
  start({ KEYCHAINS: `${system}\n    "${home}/Library/local.keychain"` });
  assert.ok(fs.existsSync(config));
});

test("refuses a busy port and permits a retry and a restart", (t) => {
  const { config, log, start, refuse } = fixture(t);
  refuse({ BUSY: "0" }, /4720/);
  start();
  const saved = '{ "extra": {"port": 1}, "port" : 4821 }\n';
  fs.writeFileSync(config, saved);
  refuse({ BUSY: "0" }, /4821/);
  assert.match(fs.readFileSync(`${log}.port`, "utf8"), /:4821\b/);
  start();
  assert.equal(fs.readFileSync(config, "utf8"), saved);
});

test("refuses port 4700 even when it is free", (t) => {
  const { config, log, start, refuse } = fixture(t);
  start();
  fs.unlinkSync(`${log}.port`);
  const saved = '{"port":4700}';
  fs.writeFileSync(config, saved);
  refuse({}, /4700/);
  assert.equal(fs.existsSync(`${log}.port`), false);
  assert.equal(fs.readFileSync(config, "utf8"), saved);
});

test("rejects failed and unsafe keychain lists before a safe retry", (t) => {
  const { home, refuse, start } = fixture(t);
  refuse({ FAIL: "1" }, /keychain/i);
  for (const outside of [`${home}2/login`, `${home}/../login`, "/other"]) {
    refuse({ KEYCHAINS: `${system}\n    "${outside}"` }, /keychain/i);
  }
  start();
});

test("refuses links to the account home and its data", (t) => {
  const { real, home, data, refuse } = fixture(t);
  fs.mkdirSync(path.dirname(home));
  fs.symlinkSync(real, home);
  refuse({}, /home/i);
  assert.equal(fs.existsSync(path.join(real, "data")), false);
  fs.unlinkSync(home);
  fs.mkdirSync(home);
  fs.symlinkSync(real, data);
  refuse({}, /link/i);
  assert.equal(fs.existsSync(path.join(real, "config.json")), false);
});

test("refuses a linked tmux folder and creates it on retry", (t) => {
  const { real, home, refuse, start } = fixture(t);
  const sockets = path.join(home, "tmux");
  fs.mkdirSync(home, { recursive: true });
  fs.symlinkSync(real, sockets);
  refuse({}, /link/i);
  fs.unlinkSync(sockets);
  start();
});

test("keeps unsafe settings intact and starts after a correction", (t) => {
  const { real, config, start, refuse } = fixture(t);
  start();
  fs.writeFileSync(config, "{}");
  refuse({}, /port/i);
  const saved = JSON.stringify({ port: 4720, workspaceRoot: real });
  fs.writeFileSync(config, saved);
  refuse({}, /workspace/i);
  assert.equal(fs.readFileSync(config, "utf8"), saved);
  fs.writeFileSync(config, '{"port":4720}');
  start();
});
