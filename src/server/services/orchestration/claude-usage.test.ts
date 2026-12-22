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
const { refreshUsage, runRenewalTick, runUsageTick } =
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
  assert.equal(first.status, "ok");
  assert.equal(first, second);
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
  assert.equal((await accounts.accountIdentity(id)).loggedIn, null);
  assert.equal(status.mock.callCount(), 0);
  assert.equal(fs.readFileSync(log, "utf8").match(/\/usage/g)?.length, 1);
});

void test("the home renewal uses the default store", async () => {
  dir = path.join(env.home, ".claude");
  write(1);
  assert.equal((await refreshUsage("default")).status, "ok");
  assert.equal(fs.readFileSync(log, "utf8").split("\n")[0], "unset");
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
  assert.equal((await refreshUsage(id)).error, "token-expired");
  fs.rmSync(log);
  t.mock.timers.tick(299999);
  await runRenewalTick();
  assert.equal(fs.existsSync(log), false);
  t.mock.timers.tick(1);
  await runRenewalTick();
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
  assert.equal((await refreshUsage(id)).error, "token-expired");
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
  assert.equal((await refreshUsage(id)).error, "no-token");
  await whenChainIdle();
  assert.equal(loggedIn.mock.callCount(), 1);
  assert.equal((await readChainState()).accounts[id]?.state, "login-expired");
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

void test("a launch waits and a slow renewal retains ownership after callers resume", async (t) => {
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
  const concurrent = accounts.checkRenewal(id);
  let launched = false;
  await accounts.resolveLaunchAccount(id);
  const launch = accounts.waitForRenewal(id).then(() => {
    launched = true;
  });
  await accounts.setAccountLabel(id, "Work");
  t.mock.timers.tick(119999);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(launched, false);
  t.mock.timers.tick(1);
  await Promise.all([tick, launch]);
  assert.equal(await concurrent, false);
  await runRenewalTick();
  assert.equal(renew.mock.callCount(), 1);
  assert.equal(warn.mock.callCount(), 1);
  exit.resolve();
  await exit.promise;
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(fs.existsSync(pidPath), false);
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
  fs.writeFileSync(file, JSON.stringify({ pid: 2147483647, start: "start" }));
  await runRenewalTick();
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

void test("headless calls try at four and a half minutes and proceed after failure or with a live owner", async (t) => {
  dir = path.join(env.home, ".claude");
  write(Date.now() + 270000);
  fs.writeFileSync(mode, "failure");
  const live = t.mock.method(accounts.renewalTools, "live", () =>
    Promise.resolve(true),
  );
  assert.equal(
    (await accounts.preparedClaudeEnv()).CLAUDE_CONFIG_DIR,
    undefined,
  );
  assert.equal(fs.existsSync(log), false);
  live.mock.restore();
  assert.equal(
    (await accounts.preparedClaudeEnv()).CLAUDE_CONFIG_DIR,
    undefined,
  );
  assert.equal(fs.existsSync(log), true);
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
  assert.equal(fs.existsSync(log), true);
});
