import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const accounts = await import("./claude-accounts.js");
accounts.renewalTools.startTime = () => Promise.resolve("start");
accounts.renewalTools.live = () => Promise.resolve(false);
const { refreshUsage, runRenewalTick, runUsageTick, getUsage, getUsagePlan } =
  await import("./claude-usage.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
setOrchestrationConfig({ linearApiKey: "", port: 4700 });
const log = path.join(env.keychainDir, "renewals");
const mode = path.join(env.keychainDir, "renew-mode");
const headers: (string | null)[] = [];
let id: string;
let dir: string;

function write(expiresAt?: number, refreshTokenExpiresAt?: number) {
  fs.writeFileSync(
    path.join(dir, ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: { accessToken: "old", expiresAt, refreshTokenExpiresAt },
    }),
  );
}

test.beforeEach(async () => {
  id = randomUUID();
  dir = accounts.accountDir(id);
  fs.mkdirSync(dir, { recursive: true });
  await accounts.upsertAccount({
    id,
    email: "fake@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "pro",
    createdAt: "",
    lastLoginAt: "",
  });
  fs.rmSync(log, { force: true });
  fs.writeFileSync(mode, "success");
  headers.length = 0;
  test.mock.method(globalThis, "fetch", (_url: unknown, init: RequestInit) => {
    const auth = new Headers(init.headers).get("authorization");
    headers.push(auth);
    return Promise.resolve(
      Response.json({}, { status: auth === "Bearer old" ? 401 : 200 }),
    );
  });
  write(1);
});
test.afterEach(async () => {
  test.mock.restoreAll();
  await accounts.removeAccount(id);
});
test.after(() => env.cleanup());

void test("two reads share one renewal and fetch with the replacement", async () => {
  write(1, Date.now() + 3600000);
  const [first, second] = await Promise.all([
    refreshUsage(id),
    refreshUsage(id),
  ]);
  assert.equal(first, second);
  await accounts.waitForRenewal(id);
  assert.equal((await refreshUsage(id)).status, "ok");
  assert.deepEqual(headers, ["Bearer new"]);
  assert.deepEqual(fs.readFileSync(log, "utf8").trim().split("\n"), [
    dir,
    "/",
    "-p",
    "/usage",
    "--output-format",
    "json",
    "--strict-mcp-config",
    "--no-session-persistence",
    "--settings",
    '{"disableAllHooks":true}',
  ]);
});

const { getProvider, DEFAULT_PROVIDER_ID } =
  await import("../../modules/providers/index.js");

void test("a live owner keeps status away from an aged token", async (t) => {
  const status = t.mock.method(getProvider(DEFAULT_PROVIDER_ID), "account");
  t.mock.method(accounts.renewalTools, "live", () => Promise.resolve(true));
  assert.equal((await accounts.accountIdentity(id)).loggedIn, null);
  assert.equal(status.mock.callCount(), 0);
  write(1, 1);
  assert.equal((await accounts.accountIdentity(id)).loggedIn, false);
  assert.equal(status.mock.callCount(), 1);
});

void test("status stays away after failure and during backoff", async (t) => {
  const status = t.mock.method(getProvider(DEFAULT_PROVIDER_ID), "account");
  fs.writeFileSync(mode, "failure");
  assert.equal((await accounts.accountIdentity(id)).loggedIn, null);
  await accounts.waitForRenewal(id);
  assert.equal((await accounts.accountIdentity(id)).loggedIn, null);
  assert.equal(status.mock.callCount(), 0);
  assert.equal(fs.readFileSync(log, "utf8").match(/\/usage/g)?.length, 1);
});

void test("the home account keeps CLI status checks without Dispatch renewal", async (t) => {
  const { startAccountChain, whenChainIdle } =
    await import("./account-chain.js");
  const loggedIn = t.mock.fn(() => Promise.resolve(false));
  const stop = await startAccountChain({ loggedIn, scanMs: 0, emit: () => {} });
  t.after(stop);
  write(Date.now() + 480000);
  dir = path.join(env.home, ".claude");
  write(1);
  await runRenewalTick();
  assert.equal(await accounts.checkRenewal("default"), true);
  assert.equal((await accounts.accountIdentity("default")).loggedIn, true);
  await accounts.preparedClaudeEnv();
  assert.equal((await refreshUsage("default")).error, "token-expired");
  await whenChainIdle();
  assert.equal(loggedIn.mock.callCount(), 1);
  assert.equal(fs.existsSync(log), false);
  write();
});

void test("usage skips valid, unknown and unrenewable credentials", async () => {
  write(Date.now() + 60000);
  await refreshUsage(id);
  write();
  await refreshUsage(id);
  write(1, 1);
  await refreshUsage(id);
  assert.equal(fs.existsSync(log), false);
});

void test("an unchanged token stays expired and backs off for five minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  fs.writeFileSync(mode, "failure");
  await refreshUsage(id);
  await accounts.waitForRenewal(id);
  await runUsageTick();
  assert.equal(getUsage(id).error, "token-expired");
  assert.ok(getUsagePlan(id).nextDueAt);
  fs.rmSync(log);
  t.mock.timers.tick(299999);
  await runRenewalTick();
  assert.equal(fs.existsSync(log), false);
  t.mock.timers.tick(1);
  await runRenewalTick();
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(log), true);
});

for (const loggedIn of [true, null] as const) {
  void test(`two rejected reads leave login state unknown when status is ${loggedIn}`, async (t) => {
    const { startAccountChain, whenChainIdle } =
      await import("./account-chain.js");
    const { readChainState } = await import("./account-chain-state.js");
    const stop = await startAccountChain({
      loggedIn: () => Promise.resolve(loggedIn),
      scanMs: 0,
      emit: () => {},
    });
    t.after(stop);
    write();
    for (let i = 0; i < 2; i++) {
      assert.equal((await refreshUsage(id)).error, "token-rejected");
      await whenChainIdle();
    }
    assert.equal((await readChainState()).accounts[id]?.state, "unknown");
  });
}

void test("a failed renewal never probes status and leaves the login intact", async (t) => {
  const { startAccountChain, whenChainIdle } =
    await import("./account-chain.js");
  const { readChainState } = await import("./account-chain-state.js");
  const loggedIn = t.mock.fn(() => Promise.resolve(false));
  const stop = await startAccountChain({ loggedIn, scanMs: 0, emit: () => {} });
  t.after(stop);
  fs.writeFileSync(mode, "failure");
  await refreshUsage(id);
  await accounts.waitForRenewal(id);
  await runUsageTick();
  assert.equal(getUsage(id).error, "token-expired");
  assert.ok(getUsagePlan(id).nextDueAt);
  await whenChainIdle();
  assert.equal(loggedIn.mock.callCount(), 0);
  assert.equal((await readChainState()).accounts[id]?.state, "unknown");
});

void test("invalid grant removes the credential and only confirmed logout loses the login", async (t) => {
  const { startAccountChain, whenChainIdle } =
    await import("./account-chain.js");
  const { readChainState } = await import("./account-chain-state.js");
  const loggedIn = t.mock.fn(() => Promise.resolve(false));
  const stop = await startAccountChain({ loggedIn, scanMs: 0, emit: () => {} });
  t.after(stop);
  fs.writeFileSync(mode, "invalid_grant");
  await refreshUsage(id);
  await accounts.waitForRenewal(id);
  assert.equal((await refreshUsage(id)).error, "no-token");
  await whenChainIdle();
  assert.equal(loggedIn.mock.callCount(), 1);
  assert.equal((await readChainState()).accounts[id]?.state, "login-expired");
  const { manualSwitchRefusal } =
    await import("../../modules/accounts/index.js");
  assert.equal(await manualSwitchRefusal(id), "account-needs-login");
  assert.deepEqual(headers, []);
});

void test("the schedule skips live sessions, removed accounts and expired logins and starts at four minutes", async (t) => {
  const live = t.mock.method(accounts.renewalTools, "live", () =>
    Promise.resolve(true),
  );
  await runRenewalTick();
  live.mock.restore();
  write(1, 1);
  await runRenewalTick();
  write(Date.now() + 480000);
  await runRenewalTick();
  assert.equal(fs.existsSync(log), false);
  write(Date.now() + 240000);
  await runRenewalTick();
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(log), true);
  fs.rmSync(log);
  await accounts.removeAccount(id);
  fs.mkdirSync(dir, { recursive: true });
  write(1);
  await runRenewalTick();
  await refreshUsage(id);
  assert.equal(fs.existsSync(log), false);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

void test("the poll reads an aged token owned by a live session and plans another read", async (t) => {
  t.mock.method(accounts.renewalTools, "live", () => Promise.resolve(true));
  await runUsageTick();
  assert.ok(headers.includes("Bearer old"));
  assert.equal(getUsage(id).error, "token-expired");
  assert.ok(getUsagePlan(id).nextDueAt);
  assert.equal(fs.existsSync(log), false);
});

void test("an unknown expiry still gets a usage read", async () => {
  write();
  await runUsageTick();
  assert.equal(getUsage(id).error, "token-rejected");
  assert.ok(getUsagePlan(id).nextDueAt);
});

void test(
  "a renewal that never exits leaves the chain queue free for identity and fresh reads",
  { timeout: 5000 },
  async (t) => {
    const {
      startAccountChain,
      handleUsageRead,
      runInChainQueue,
      whenChainIdle,
    } = await import("./account-chain.js");
    const stop = await startAccountChain({ scanMs: 0, emit: () => {} });
    t.after(stop);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const renew = t.mock.method(
      accounts.renewalTools,
      "renew",
      (_dir: string, start: (pid: number) => void) => {
        start(process.pid);
        return new Promise<void>(() => {});
      },
    );
    await handleUsageRead(id, {
      status: "stale",
      error: "token-rejected",
      windows: [],
      fetchedAt: null,
    });
    assert.equal(await accounts.renewalState(id), "running");
    await runInChainQueue(() => refreshUsage(id, "fresh-read"));
    await whenChainIdle();
    assert.equal(await accounts.checkRenewal(id), false);
    assert.equal(renew.mock.callCount(), 1);
    assert.deepEqual(headers, []);
  },
);

void test("poll starts a renewal without delaying the next account", async (t) => {
  const other = randomUUID();
  await accounts.upsertAccount({
    ...(await accounts.readRegistry())[0],
    id: other,
  });
  const folder = accounts.accountDir(other);
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(
    path.join(folder, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "other" } }),
  );
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const exit = deferred();
  const started = deferred();
  t.mock.method(
    accounts.renewalTools,
    "renew",
    (_dir: string, onStart: (pid: number) => void) => {
      onStart(process.pid);
      started.resolve();
      return exit.promise;
    },
  );
  try {
    await runUsageTick();
    await started.promise;
    assert.equal(await accounts.renewalState(id), "running");
    assert.ok(headers.includes("Bearer other"));
    assert.equal(headers.includes("Bearer old"), false);
  } finally {
    exit.resolve();
    await accounts.waitForRenewal(id);
    await accounts.removeAccount(other);
  }
});

void test("a stuck renewal rejects launches after ten minutes and retains ownership", async (t) => {
  const started = deferred();
  const exit = deferred();
  const pidPath = path.join(path.dirname(dir), id + ".renewal.pid");
  const renew = t.mock.method(
    accounts.renewalTools,
    "renew",
    (_dir: string | undefined, onStart?: (pid: number) => void) => {
      assert.equal(_dir, dir);
      onStart?.(process.pid);
      started.resolve();
      return exit.promise;
    },
  );
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const tick = runRenewalTick();
  await started.promise;
  assert.equal(
    fs.readFileSync(pidPath, "utf8"),
    JSON.stringify({ pid: process.pid, start: "start" }),
  );
  await runUsageTick();
  assert.equal(headers.includes("Bearer old"), false);
  const { listAccountSummaries } =
    await import("../../modules/accounts/index.js");
  const row = async () =>
    (await listAccountSummaries()).find((a) => a.id === id);
  assert.equal((await row())?.renewal, "running");
  assert.equal(await accounts.checkRenewal(id), false);
  let launched = false;
  await accounts.resolveLaunchAccount(id);
  const launch = accounts.waitForRenewal(id).then(() => {
    launched = true;
  });
  await accounts.setAccountLabel(id, "Work");
  t.mock.timers.tick(599999);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(launched, false);
  t.mock.timers.tick(1);
  await assert.rejects(launch, {
    name: "ConflictError",
    code: "account-renewal-stuck",
    status: 409,
  });
  await tick;
  await assert.rejects(accounts.waitForRenewal(id), { name: "ConflictError" });
  assert.equal((await row())?.renewal, "stuck");
  assert.equal((await accounts.accountIdentity(id)).loggedIn, null);
  assert.match(
    String(warn.mock.calls[0].arguments[0]),
    new RegExp(String(process.pid)),
  );
  await runRenewalTick();
  assert.equal(renew.mock.callCount(), 1);
  assert.equal(warn.mock.callCount(), 1);
  exit.resolve();
  await exit.promise;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fs.existsSync(pidPath), false);
});

void test("a restart counts the age of the renewal file", async (t) => {
  const file = path.join(path.dirname(dir), id + ".renewal.pid");
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, start: "start" }));
  const old = new Date(Date.now() - 601000);
  fs.utimesSync(file, old, old);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const warn = t.mock.method(console, "warn", () => {});
  await assert.rejects(accounts.waitForRenewal(id), { name: "ConflictError" });
  assert.equal(warn.mock.callCount(), 1);
  fs.rmSync(file);
  t.mock.timers.tick(500);
  await new Promise<void>((resolve) => setImmediate(resolve));
});

void test("a live renewal pid survives a restart and a stale pid is cleared", async (t) => {
  const file = path.join(path.dirname(dir), id + ".renewal.pid");
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, start: "start" }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waiting = accounts.waitForRenewal(id);
  let done = false;
  void waiting.then(() => {
    done = true;
  });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(done, false);
  fs.rmSync(file);
  t.mock.timers.tick(1000);
  await waiting;
  t.mock.timers.reset();
  fs.writeFileSync(file, JSON.stringify({ pid: 2147483647, start: "start" }));
  await runRenewalTick();
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.existsSync(log), true);
});

void test("an inaccessible pid cannot hold a renewal lock", async (t) => {
  const file = path.join(path.dirname(dir), id + ".renewal.pid");
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, start: "start" }));
  t.mock.method(process, "kill", () => {
    throw Object.assign(new Error(), { code: "EPERM" });
  });
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(file), false);
});

void test("a reused pid cannot hold a renewal lock", async (t) => {
  const file = path.join(path.dirname(dir), id + ".renewal.pid");
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, start: "older" }));
  t.mock.method(accounts.renewalTools, "startTime", () =>
    Promise.resolve("newer"),
  );
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(file), false);
});

void test("home headless calls leave aged credentials to the CLI", async () => {
  dir = path.join(env.home, ".claude");
  write(Date.now() + 270000);
  assert.equal(
    (await accounts.preparedClaudeEnv()).CLAUDE_CONFIG_DIR,
    undefined,
  );
  const probe = await accounts.runHeadlessClaude("/bin/echo", ["ready"], {
    timeout: 20000,
  });
  assert.equal(probe.stdout.trim(), "ready");
  assert.equal(fs.existsSync(log), false);
  write();
});

void test("overlapping launches suppress scheduled renewal until both release", async () => {
  const first = accounts.holdClaudeLogin(id);
  const second = accounts.holdClaudeLogin(id);
  await accounts.waitForRenewal(id);
  first();
  await runRenewalTick();
  assert.equal(fs.existsSync(log), false);
  second();
  await runRenewalTick();
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(log), true);
});

void test("a minute-long headless command owns its login through exit and a short probe skips stale tokens", async () => {
  const [record] = await accounts.readRegistry();
  await accounts.adoptManagedDefault(record);
  write();
  const gate = path.join(env.root, "release");
  const started = deferred();
  const child = accounts.runHeadlessClaude(
    "/bin/sh",
    [
      "-c",
      'echo ready; while [ ! -f "$1" ]; do sleep 0.05; done',
      "stub",
      gate,
    ],
    {
      timeout: 60000,
      onStdout: () => started.resolve(),
    },
  );
  try {
    await started.promise;
    write(1);
    await runRenewalTick();
    assert.equal(fs.existsSync(log), false);
    const probe = await accounts.runHeadlessClaude(
      "/bin/echo",
      ["unexpected"],
      { timeout: 20000 },
    );
    assert.equal(probe.stdout, "");
  } finally {
    fs.writeFileSync(gate, "");
    await child;
  }
  await runRenewalTick();
  await accounts.waitForRenewal(id);
  assert.equal(fs.existsSync(log), true);
});

void test(
  "a headless command waits for renewal while a short probe skips",
  { timeout: 5000 },
  async (t) => {
    const [record] = await accounts.readRegistry();
    await accounts.adoptManagedDefault(record);
    const started = deferred();
    const exit = deferred();
    let saved = false;
    t.mock.method(
      accounts.renewalTools,
      "renew",
      async (_dir: string, onStart: (pid: number) => void) => {
        onStart(process.pid);
        started.resolve();
        await exit.promise;
        write(Date.now() + 3600000);
        saved = true;
      },
    );
    const command = accounts.runHeadlessClaude(
      "/bin/sh",
      ["-c", 'echo "$SAVED"'],
      {
        timeout: 60000,
        get env() {
          return { SAVED: String(saved) };
        },
      },
    );
    await started.promise;
    try {
      const probe = await accounts.runHeadlessClaude(
        "/bin/echo",
        ["unexpected"],
        { timeout: 59999 },
      );
      assert.equal(probe.stdout, "");
    } finally {
      exit.resolve();
    }
    assert.equal((await command).stdout.trim(), "true");
  },
);

void test("a stalled renewal refuses a headless launch with the account conflict", async (t) => {
  const [record] = await accounts.readRegistry();
  await accounts.adoptManagedDefault(record);
  const file = path.join(path.dirname(dir), id + ".renewal.pid");
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, start: "start" }));
  const old = new Date(Date.now() - 601000);
  fs.utimesSync(file, old, old);
  t.mock.method(console, "warn", () => {});
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await assert.rejects(
      accounts.runHeadlessClaude("/bin/echo", ["unexpected"], {
        timeout: 60000,
      }),
      { status: 409, code: "account-renewal-stuck" },
    );
  } finally {
    fs.rmSync(file, { force: true });
    t.mock.timers.tick(500);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
});

void test("a stale credential outside the registry is neither polled nor renewed", async () => {
  await accounts.removeAccount(id);
  fs.mkdirSync(dir, { recursive: true });
  write(1);
  await runUsageTick();
  await runRenewalTick();
  for (const missing of [id, "codex"]) {
    assert.equal(getUsagePlan(missing).nextDueAt, null);
    assert.equal(await accounts.checkRenewal(missing), false);
  }
  assert.ok(!headers.includes("Bearer old"));
  assert.equal(fs.existsSync(log), false);
});
