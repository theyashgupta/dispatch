import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const accounts = await import("./claude-accounts.js");
const login = await import("./claude-login.js");

const failures: string[] = [];
setBoardRepository(
  fakeBoardRepository({
    recordAccountEvent: (type, reason) => {
      failures.push(`${type}:${reason}`);
      return Promise.resolve();
    },
  }),
);

const registryPath = path.join(
  env.dispatchDir,
  "claude-accounts",
  "accounts.json",
);

async function waitFor(state: string, tries = 50): Promise<void> {
  for (let i = 0; i < tries; i++) {
    if (login.getLoginView().state === state) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(
    `login never reached ${state}, at ${login.getLoginView().state}`,
  );
}

async function startToAwaiting(): Promise<string> {
  assert.deepEqual(await login.startLogin(), { ok: true });
  await waitFor("awaiting-code");
  const view = login.getLoginView();
  assert.equal(view.state, "awaiting-code");
  return view.state === "awaiting-code" ? view.accountId : "";
}

function errorMessage(): string {
  const view = login.getLoginView();
  return view.state === "error" ? view.message : `not error: ${view.state}`;
}

void test("access denied on the sign-in page ends in its own error and removes the fresh dir", async () => {
  const id = await startToAwaiting();
  assert.deepEqual(login.submitLoginCode("deny"), { ok: true });
  await waitFor("error");
  assert.equal(errorMessage(), "Sign-in was denied on the Claude page.");
  assert.equal(failures.at(-1), "account_login_failed:access-denied");
  assert.equal(fs.existsSync(accounts.accountDir(id)), false);
  await login.cancelLogin();
});

void test("a CLI that exits 0 without an identity is reported, never registered", async () => {
  const id = await startToAwaiting();
  assert.deepEqual(login.submitLoginCode("noid"), { ok: true });
  await waitFor("error");
  assert.equal(errorMessage(), "Claude reports no login for this account.");
  assert.equal(fs.existsSync(accounts.accountDir(id)), false);
  assert.equal(
    (await accounts.readRegistry()).some((a) => a.id === id),
    false,
  );
  await login.cancelLogin();
});

void test("a throw while saving the login is caught, reported, and leaves no dir", async () => {
  const id = await startToAwaiting();
  fs.writeFileSync(registryPath, '{"accounts":[{"nope":1}]}');
  assert.deepEqual(login.submitLoginCode("good"), { ok: true });
  await waitFor("error");
  fs.writeFileSync(registryPath, '{"version":1,"accounts":[]}');
  assert.equal(errorMessage(), "Claude login could not be saved. Try again.");
  assert.equal(failures.at(-1), "account_login_failed:save-failed");
  assert.equal(fs.existsSync(accounts.accountDir(id)), false);
  await login.cancelLogin();
});

void test("the login timeout (DISPATCH_LOGIN_TIMEOUT_MS) kills a login the user walked away from", async () => {
  process.env.DISPATCH_LOGIN_TIMEOUT_MS = "700";
  const id = await startToAwaiting();
  delete process.env.DISPATCH_LOGIN_TIMEOUT_MS;
  const t0 = Date.now();
  await waitFor("error", 40);
  assert.ok(
    Date.now() - t0 < 3_000,
    "timed out within a few tenths of a second",
  );
  assert.equal(
    errorMessage(),
    "The sign-in took too long and was stopped. Start again.",
  );
  assert.equal(failures.at(-1), "account_login_failed:timeout");
  assert.equal(fs.existsSync(accounts.accountDir(id)), false);
  await login.cancelLogin();
  assert.equal(login.getLoginView().state, "idle");
});

void test("cancel during startup cannot replace the next login", async () => {
  const old = login.startLogin();
  await login.cancelLogin();
  const next = login.startLogin();
  const starting = login.getLoginView();
  assert.equal(starting.state, "starting");
  await Promise.all([old, next]);
  await waitFor("awaiting-code");
  const current = login.getLoginView();
  assert.equal(
    current.state === "awaiting-code" && current.accountId,
    starting.accountId,
  );
  await login.cancelLogin();
});

for (const target of ["home", "added"] as const) {
  void test(`unknown ${target} identity ${target === "home" ? "preserves" : "discards"} the new folder`, async (t) => {
    const invalid = path.join(env.root, "unknown.json");
    fs.writeFileSync(invalid, "bad");
    const key =
      target === "home"
        ? "FAKE_CLAUDE_IDENTITY_FILE"
        : "FAKE_CLAUDE_LOGIN_IDENTITY_FILE";
    process.env[key] = invalid;
    t.after(() => {
      delete process.env[key];
    });
    const { getProvider, DEFAULT_PROVIDER_ID } =
      await import("../../modules/providers/index.js");
    const status = t.mock.method(getProvider(DEFAULT_PROVIDER_ID), "account");
    const logout = path.join(env.root, "logout-" + target);
    process.env.FAKE_CLAUDE_LOGOUT_LOG = logout;
    t.after(() => {
      delete process.env.FAKE_CLAUDE_LOGOUT_LOG;
    });
    const id = await startToAwaiting();
    login.submitLoginCode("good");
    await waitFor("error");
    assert.match(errorMessage(), /could not check.*try again/i);
    if (target === "home")
      assert.ok(
        fs.existsSync(path.join(accounts.accountDir(id), ".fake-login")),
      );
    else {
      assert.equal(status.mock.callCount(), 3);
      assert.equal(fs.existsSync(accounts.accountDir(id)), false);
      assert.ok(
        fs.readFileSync(logout, "utf8").includes(accounts.accountDir(id)),
      );
    }
    await login.cancelLogin();
  });
}

void test("unknown home status uses the saved home identity", async (t) => {
  const invalid = path.join(env.root, "missing-home.json");
  fs.writeFileSync(invalid, "bad");
  process.env.FAKE_CLAUDE_IDENTITY_FILE = invalid;
  t.after(() => {
    delete process.env.FAKE_CLAUDE_IDENTITY_FILE;
  });
  await accounts.writeDefaultIdentity({
    email: "home@example.com",
    orgId: "org-home",
  });
  const id = await startToAwaiting();
  login.submitLoginCode("good");
  await waitFor("done");
  assert.ok((await accounts.readRegistry()).some((row) => row.id === id));
  await login.cancelLogin();
});
void test("unknown identity on re-login keeps the account and only logs out before starting", async (t) => {
  const row = {
    id: "5b925bec-34ae-4524-91a8-82f74f8250a0",
    email: "prior@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "pro",
    createdAt: "",
    lastLoginAt: "",
  };
  await accounts.upsertAccount(row);
  const before = await accounts.readRegistry();
  await accounts.materializeConfigDir(row.id);
  const file = path.join(env.root, "invalid-login");
  fs.writeFileSync(file, "bad");
  const logout = path.join(env.root, "relogin-log");
  process.env.FAKE_CLAUDE_LOGIN_IDENTITY_FILE = file;
  process.env.FAKE_CLAUDE_LOGOUT_LOG = logout;
  t.after(() => {
    delete process.env.FAKE_CLAUDE_LOGIN_IDENTITY_FILE;
    delete process.env.FAKE_CLAUDE_LOGOUT_LOG;
  });
  const dir = accounts.accountDir(row.id);
  fs.writeFileSync(
    path.join(dir, ".credentials.json"),
    JSON.stringify({ claudeAiOauth: { accessToken: "fake", expiresAt: 1 } }),
  );
  assert.deepEqual(await login.startLogin(row.id), { ok: true });
  await waitFor("awaiting-code");
  login.submitLoginCode("good");
  await waitFor("error");
  assert.match(errorMessage(), /could not check.*try again/i);
  assert.deepEqual(await accounts.readRegistry(), before);
  assert.ok(fs.existsSync(path.join(dir, ".fake-login")));
  assert.equal(
    fs.readFileSync(logout, "utf8").trim(),
    "CLAUDE_CONFIG_DIR=" + dir,
  );
  await login.cancelLogin();
});

void test.after(() => env.cleanup());
