import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { writeStubCodex } from "../../test-support/stub-codex.js";

const env = isolateEnv();
const SAFE_PATH = `${env.binDir}:/usr/bin:/bin`;
process.env.PATH = SAFE_PATH;
const stubLog = path.join(env.root, "codex-calls.jsonl");
process.env.CODEX_STUB_LOG = stubLog;
const { readCodexStatus } = await import("./codex.service.js");

after(() => {
  delete process.env.CODEX_STUB_LOG;
  delete process.env.CODEX_STUB_MODE;
  env.cleanup();
});

beforeEach(() => {
  writeStubCodex(env.binDir);
  fs.rmSync(stubLog, { force: true });
  delete process.env.CODEX_STUB_MODE;
});

/**
 * Read the stub log as the list of received methods, the params of each and the argv lines.
 */
function stubCalls(): { argv?: string[]; method?: string; params?: unknown }[] {
  if (!fs.existsSync(stubLog)) return [];
  return fs
    .readFileSync(stubLog, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { method?: string });
}

/**
 * Wait up to two seconds for a pid to be gone.
 */
async function exited(pid: number): Promise<boolean> {
  for (let i = 0; i < 40; i += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return false;
}

test("a signed-in account gives ready with the version, the masked account and every visible model", async () => {
  const status = await readCodexStatus({ refresh: true });
  assert.equal(status.state, "ready");
  assert.equal(status.version, "9.9.9");
  assert.deepEqual(status.account, {
    type: "chatgpt",
    maskedEmail: "st***@example.com",
    plan: "prolite",
    workspace: null,
  });
  assert.deepEqual(
    status.models.map((m) => [m.id, m.defaultEffort, m.isDefault]),
    [
      ["gpt-stub-a", "medium", true],
      ["gpt-stub-b", "low", false],
    ],
  );
  const text = JSON.stringify(status);
  for (const secret of ["stubuser@", "user-stub-id", "acct-stub-id"]) {
    assert.equal(text.includes(secret), false, secret);
  }
});

test("Dispatch starts only the app-server and sends only the read calls, with no token refresh", async () => {
  await readCodexStatus({ refresh: true });
  const calls = stubCalls();
  assert.deepEqual(calls[0], { argv: ["app-server"] });
  assert.deepEqual(
    calls.slice(1).map((c) => c.method),
    ["initialize", "initialized", "account/read", "model/list", "model/list"],
  );
  assert.deepEqual(calls[3]?.params, { refreshToken: false });
  assert.deepEqual(calls[5]?.params, { cursor: "p2" });
});

test("a signed-out CLI gives not-signed-in and no model list call", async () => {
  process.env.CODEX_STUB_MODE = "logged-out";
  const status = await readCodexStatus({ refresh: true });
  assert.equal(status.state, "not-signed-in");
  assert.equal(status.account, null);
  assert.deepEqual(status.models, []);
  assert.equal(
    stubCalls().some((c) => c.method === "model/list"),
    false,
  );
});

test("an error reply gives the error state", async () => {
  process.env.CODEX_STUB_MODE = "rpc-error";
  assert.equal((await readCodexStatus({ refresh: true })).state, "error");
});

test("a CLI that exits at once gives the error state", async () => {
  process.env.CODEX_STUB_MODE = "crash";
  assert.equal((await readCodexStatus({ refresh: true })).state, "error");
});

test("a CLI that never answers gives the error state after the timeout and is ended", async () => {
  process.env.CODEX_STUB_MODE = "hang";
  const pidFile = path.join(env.root, "codex.pid");
  process.env.CODEX_STUB_PID = pidFile;
  try {
    const status = await readCodexStatus({ refresh: true, timeoutMs: 500 });
    assert.equal(status.state, "error");
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    assert.equal(await exited(pid), true);
  } finally {
    delete process.env.CODEX_STUB_PID;
  }
});

test("a CLI that writes a lot to stderr still gives ready", async () => {
  process.env.CODEX_STUB_MODE = "noisy";
  const status = await readCodexStatus({ refresh: true, timeoutMs: 5_000 });
  assert.equal(status.state, "ready");
});

test("an error result is not cached, so the next plain read checks again", async () => {
  process.env.CODEX_STUB_MODE = "rpc-error";
  assert.equal((await readCodexStatus({ refresh: true })).state, "error");
  delete process.env.CODEX_STUB_MODE;
  assert.equal((await readCodexStatus()).state, "ready");
});

test("no codex on PATH gives not-installed", async () => {
  fs.rmSync(path.join(env.binDir, "codex"));
  const status = await readCodexStatus({ refresh: true });
  assert.equal(status.state, "not-installed");
  assert.equal(status.version, null);
});

test("a second read inside the cache time does not start the CLI again", async () => {
  await readCodexStatus({ refresh: true });
  fs.rmSync(stubLog, { force: true });
  const cached = await readCodexStatus();
  assert.equal(cached.state, "ready");
  assert.deepEqual(stubCalls(), []);
});

test("two reads at the same time share one CLI start", async () => {
  const [a, b] = await Promise.all([
    readCodexStatus({ refresh: true }),
    readCodexStatus({ refresh: true }),
  ]);
  assert.equal(a, b);
  assert.equal(stubCalls().filter((c) => c.argv !== undefined).length, 1);
});
