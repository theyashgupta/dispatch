import { rpcFailure } from "./utils/index.js";
import { CodexServer } from "./codex-server.service.js";
import { CodexClient } from "./codex-client.service.js";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { createCodexProvider } from "./codex-provider.service.js";

function setup(t: TestContext, mode = "ready") {
  const root = mkdtempSync(resolve(".cx"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = resolve(root, "starts");
  const provider = createCodexProvider({
    root,
    command: [
      process.execPath,
      "--import",
      "tsx",
      "src/server/test-support/fake-codex-app-server.ts",
      mode,
      log,
    ],
    timeoutMs: mode === "hold" ? 3000 : 15000,
  });
  return {
    provider,
    check: () => {
      const starts = readFileSync(log, "utf8").trim().split("\n");
      assert.equal(starts.length, 1);
      assert.throws(() => process.kill(-Number(starts[0]), 0), {
        code: "ESRCH",
      });
      assert.deepEqual(readdirSync(resolve(root, "codex")), []);
    },
  };
}
test("concurrent reads and cached reads use one process", async (t) => {
  const { provider: p, check } = setup(t);
  const [status, identity] = await Promise.all([
    p.detect(),
    p.account.identity(),
  ]);
  assert.deepEqual(status, {
    state: "ready",
    version: "0.178.0",
    tested: true,
  });
  assert.deepEqual(identity, {
    loggedIn: true,
    email: "te***@example.org",
    subscriptionType: "plus",
  });
  assert.deepEqual(
    await p.models(identity),
    [1, 2].map((i) => ({
      value: "m" + i,
      label: "Model " + i,
      efforts: ["low", "high"],
    })),
  );
  assert.deepEqual(await p.account.usage(), {
    weekly: { usedPercent: 1, windowDurationMins: 10080, resetsAt: 1 },
    session: { usedPercent: 100, windowDurationMins: 300, resetsAt: null },
    ordinaryUsageAllowed: false,
    rateLimitReachedType: "rate_limit_reached",
    atLimit: true,
  });
  check();
});
for (const [mode, state] of [
  ["old", "too-old"],
  ["new", "ready"],
  ["logout", "not-logged-in"],
  ["missing", "too-old"],
]) {
  test("detect " + mode, async (t) => {
    const { provider, check } = setup(t, mode);
    const result = await provider.detect();
    assert.equal(result.state, state);
    if (mode === "new") assert.equal(result.tested, false);
    check();
  });
}
test("missing binary and unavailable sessions are distinct", async (t) => {
  const root = mkdtempSync(resolve(".cx"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const p = createCodexProvider({ root, command: [resolve(root, "missing")] });
  assert.equal((await p.detect()).state, "not-installed");
  assert.deepEqual(await p.commands("."), []);
  await assert.rejects(
    p.open({
      argv: [],
      cwd: ".",
      env: {},
      lookup: () => undefined,
      turn: () => ({ model: null, effort: null, permissionPolicy: [] }),
    }),
    { kind: "other", code: "not-available", retry: "no" },
  );
});
test("a stalled read times out and stops the group", async (t) => {
  const { provider, check } = setup(t, "hold");
  assert.equal((await provider.detect()).failure?.code, "timeout");
  check();
});
test("stop after ten pages and omit absent meters", async (t) => {
  const { provider, check } = setup(t, "many");
  assert.equal(
    (await provider.models(await provider.account.identity())).length,
    10,
  );
  assert.deepEqual(await provider.account.usage(), {
    ordinaryUsageAllowed: null,
    rateLimitReachedType: null,
    atLimit: null,
  });
  check();
});

test("cache expires sixty seconds after cleanup", async (t) => {
  let now = 1000;
  t.mock.method(Date, "now", () => now);
  const start = t.mock.method(CodexServer.prototype, "start", () =>
    Promise.resolve({
      socketPath: "fake",
      pid: 1234,
    }),
  );
  const stop = t.mock.method(CodexServer.prototype, "stop", () => {
    now += 50;
    return Promise.resolve();
  });
  t.mock.method(CodexClient.prototype, "connect", function (this: CodexClient) {
    this.version = "0.178.0";
    return Promise.resolve();
  });
  t.mock.method(CodexClient.prototype, "readAccount", () =>
    Promise.resolve({
      signedIn: true,
      account: null,
    }),
  );
  t.mock.method(CodexClient.prototype, "readRateLimits", () =>
    Promise.resolve({
      ordinaryUsageAllowed: null,
      rateLimitReachedType: null,
      atLimit: null,
    }),
  );
  const pages = t.mock.method(CodexClient.prototype, "listModels", () =>
    Promise.resolve({
      models: [],
      nextCursor: "again",
    }),
  );
  const close = t.mock.method(CodexClient.prototype, "close");
  const p = createCodexProvider({ command: ["unused"] });
  const [status, identity] = await Promise.all([
    p.detect(),
    p.account.identity(),
  ]);
  assert.equal(status.state, "ready");
  assert.equal(identity.loggedIn, true);
  now += 59999;
  assert.deepEqual(await p.models(identity), []);
  assert.equal(start.mock.callCount(), 1);
  assert.equal(pages.mock.callCount(), 10);
  now += 1;
  await p.account.usage();
  assert.equal(start.mock.callCount(), 2);
  assert.equal(close.mock.callCount(), 2);
  assert.equal(stop.mock.callCount(), 2);
});

test("a missing method reports a typed failure and still closes both resources", async (t) => {
  t.mock.method(CodexServer.prototype, "start", () =>
    Promise.resolve({ socketPath: "fake", pid: 1234 }),
  );
  const stop = t.mock.method(CodexServer.prototype, "stop", () =>
    Promise.resolve(),
  );
  t.mock.method(CodexClient.prototype, "connect", () => Promise.resolve());
  t.mock.method(CodexClient.prototype, "readAccount", () =>
    Promise.reject(rpcFailure({ code: -32601, message: "Missing method" })),
  );
  const close = t.mock.method(CodexClient.prototype, "close");
  const p = createCodexProvider({ command: ["unused"] });
  const status = await p.detect();
  assert.equal(status.state, "too-old");
  assert.deepEqual(status.failure, {
    kind: "other",
    code: "method-missing",
    message: "Missing method",
    retry: "no",
  });
  assert.equal(close.mock.callCount(), 1);
  assert.equal(stop.mock.callCount(), 1);
});
