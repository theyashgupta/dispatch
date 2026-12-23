import test, { after, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const { CLAUDE_HOME_DIR } = await import("../../shared/config/index.js");
const { readListedSession, readSessionList } =
  await import("./session-list.service.js");
after(() => env.cleanup());

const bin = path.join(env.root, "list-bin");
const out = path.join(env.root, "list.json");
const calls = path.join(env.root, "calls.log");
fs.mkdirSync(bin);
fs.writeFileSync(
  path.join(bin, "claude"),
  `#!/bin/sh\necho "$* [$CLAUDE_CONFIG_DIR]" >> "${calls}"\ncat "${out}"\n`,
  { mode: 0o755 },
);
process.env.PATH = `${bin}:${process.env.PATH ?? ""}`;
delete process.env.CLAUDE_CONFIG_DIR;

const read = (list: string, dir = CLAUDE_HOME_DIR) => {
  fs.writeFileSync(out, list);
  return readListedSession("conv-1", dir);
};

void test(
  "the watchdog skips a renewal that never exits without starting a list command",
  { timeout: 5000 },
  async (t) => {
    const accounts =
      await import("../../services/orchestration/claude-accounts.js");
    const id = "88888888-8888-4888-8888-888888888888";
    const dir = accounts.accountDir(id);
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
    fs.writeFileSync(
      path.join(dir, ".credentials.json"),
      JSON.stringify({ claudeAiOauth: { accessToken: "old", expiresAt: 1 } }),
    );
    fs.writeFileSync(path.join(env.keychainDir, "renew-mode"), "failure");
    t.mock.timers.enable({ apis: ["setTimeout"] });
    t.mock.method(accounts.renewalTools, "live", () => Promise.resolve(false));
    t.mock.method(accounts.renewalTools, "startTime", () =>
      Promise.resolve("start"),
    );
    const renew = t.mock.method(
      accounts.renewalTools,
      "renew",
      (_dir: string, start: (pid: number) => void) => {
        start(process.pid);
        return new Promise<void>(() => {});
      },
    );
    assert.equal(await readSessionList(dir), null);
    assert.equal(await readSessionList(dir), null);
    assert.equal(renew.mock.callCount(), 1);
    assert.equal(fs.existsSync(calls), false);
  },
);

void test("readListedSession returns the entry of the conversation and drops the fields it does not know", async () => {
  const list = JSON.stringify([
    { pid: 1, sessionId: "conv-2", status: "busy" },
    "not an entry",
    { pid: "x", sessionId: "conv-1", status: "idle", cwd: "/invented" },
  ]);
  assert.deepEqual(await read(list), {
    sessionId: "conv-1",
    status: "idle",
    pid: undefined,
  });
});

void test("readListedSession sets the config dir of an account and nothing for the home login", async () => {
  fs.rmSync(calls, { force: true });
  await read("[]");
  await read("[]", "/invented/account");
  assert.deepEqual(fs.readFileSync(calls, "utf8").trim().split("\n"), [
    "agents --json []",
    "agents --json [/invented/account]",
  ]);
});

void test("readListedSession gives no status for an entry with none, and null for a missing entry or a bad list", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  try {
    const entry = await read('[{"sessionId":"conv-1"}]');
    assert.equal(entry?.status, undefined);
    assert.ok(entry);
    assert.equal(await read("[]"), null);
    assert.equal(warn.mock.callCount(), 0);
    assert.equal(await read('{"sessions":[]}'), null);
    assert.equal(await read("private output"), null);
    assert.equal(warn.mock.callCount(), 2);
    assert.ok(
      warn.mock.calls.every((c) => !String(c.arguments[0]).includes("private")),
    );
  } finally {
    warn.mock.restore();
  }
});

void test("readSessionList gives pid and waitingFor of each entry, [] for an empty list and null for a failure", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  try {
    fs.writeFileSync(
      out,
      JSON.stringify([
        { pid: 7, sessionId: "conv-1", status: "waiting", waitingFor: "tool" },
        { sessionId: "conv-2" },
      ]),
    );
    assert.deepEqual(await readSessionList(CLAUDE_HOME_DIR), [
      { pid: 7, sessionId: "conv-1", status: "waiting", waitingFor: "tool" },
      { sessionId: "conv-2" },
    ]);
    fs.writeFileSync(out, "[]");
    assert.deepEqual(await readSessionList(CLAUDE_HOME_DIR), []);
    assert.equal(warn.mock.callCount(), 0);
    fs.writeFileSync(out, "private output");
    assert.equal(await readSessionList(CLAUDE_HOME_DIR), null);
    assert.equal(warn.mock.callCount(), 1);
  } finally {
    warn.mock.restore();
  }
});
