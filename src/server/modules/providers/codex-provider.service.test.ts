import { providersRouter } from "../provider-status/index.js";
import { codexProbe } from "./providers.service.js";
import { rpcFailure } from "./utils/index.js";
import { CodexServer } from "./codex-server.service.js";
import { CodexClient } from "./codex-client.service.js";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import {
  symlinkSync,
  writeFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { resolve } from "node:path";
import { createCodexProvider } from "./codex-provider.service.js";

function setup(t: TestContext, mode = "ready") {
  const root = mkdtempSync(resolve(".cx"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const log = resolve(root, "starts");
  if (mode === "exit-old" || mode === "crash") {
    const path = process.env.PATH;
    writeFileSync(resolve(root, "ps"), "#!/bin/sh\necho fake\n", {
      mode: 0o700,
    });
    process.env.PATH = root + ":" + path;
    t.after(() => {
      process.env.PATH = path;
    });
  }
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
      defaultEffort: "low",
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
      sessionId: "dispatch",
      cwd: ".",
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

for (const mode of ["limits-error", "models-error"]) {
  test("a signed in account survives " + mode, async (t) => {
    const { provider, check } = setup(t, mode);
    assert.equal((await provider.detect()).state, "ready");
    const identity = await provider.account.identity();
    assert.equal(identity.email, "te***@example.org");
    assert.equal(
      (await provider.models(identity)).length,
      mode === "limits-error" ? 2 : 0,
    );
    if (mode === "limits-error")
      assert.equal(await provider.account.usage(), undefined);
    else assert.ok(await provider.account.usage());
    check();
  });
}

for (const [mode, state, version] of [
  ["exit-old", "too-old", "0.99.0"],
  ["crash", "error", "0.178.0"],
]) {
  test("detect early exit " + mode, async (t) => {
    const { provider, check } = setup(t, mode);
    const status = await provider.detect();
    assert.equal(status.state, state);
    assert.equal(status.version, version);
    assert.equal(status.failure?.code, "early-exit");
    check();
  });
}

function mockProbe(t: TestContext) {
  const start = t.mock.method(CodexServer.prototype, "start", () =>
    Promise.resolve({ socketPath: "fake", pid: 1234 }),
  );
  const stop = t.mock.method(CodexServer.prototype, "stop", () =>
    Promise.resolve(),
  );
  t.mock.method(CodexClient.prototype, "connect", () => Promise.resolve());
  t.mock.method(CodexClient.prototype, "readAccount", () =>
    Promise.resolve({ signedIn: true, account: null }),
  );
  return {
    provider: createCodexProvider({ command: ["unused"], timeoutMs: 500 }),
    start,
    stop,
  };
}

test("a provider without account limits keeps its catalog", async (t) => {
  const { provider } = mockProbe(t);
  t.mock.method(CodexClient.prototype, "readRateLimits", () =>
    Promise.reject(rpcFailure({ code: -32600, message: "No limits" })),
  );
  t.mock.method(CodexClient.prototype, "listModels", () =>
    Promise.resolve({
      models: [
        {
          id: "m",
          label: "M",
          efforts: [],
          defaultEffort: "low",
          isDefault: true,
        },
      ],
      nextCursor: null,
    }),
  );
  assert.equal((await provider.detect()).state, "ready");
  const identity = await provider.account.identity();
  assert.equal(identity.loggedIn, true);
  assert.equal(await provider.account.usage(), undefined);
  assert.deepEqual(await provider.models(identity), [
    { value: "m", label: "M", efforts: [], defaultEffort: "low" },
  ]);
});

test("a failed catalog keeps identity and limits", async (t) => {
  const { provider } = mockProbe(t);
  t.mock.method(CodexClient.prototype, "readRateLimits", () =>
    Promise.resolve({
      ordinaryUsageAllowed: true,
      atLimit: false,
      rateLimitReachedType: null,
    }),
  );
  t.mock.method(CodexClient.prototype, "listModels", () =>
    Promise.reject(new Error("Unavailable")),
  );
  assert.equal((await provider.detect()).state, "ready");
  const identity = await provider.account.identity();
  assert.equal(identity.loggedIn, true);
  assert.ok(await provider.account.usage());
  assert.deepEqual(await provider.models(identity), []);
});

test("the probe belongs to the current process", async (t) => {
  const { provider, start, stop } = mockProbe(t);
  await provider.detect();
  assert.equal(
    start.mock.calls[0].arguments[0],
    "provider-status-" + process.pid,
  );
  assert.equal(
    stop.mock.calls[0].arguments[0],
    "provider-status-" + process.pid,
  );
});

test("shutdown interrupts a pending account read and refuses later starts", async (t) => {
  const { provider, start, stop } = mockProbe(t);
  let started: () => void;
  const reading = new Promise<void>((resolve) => {
    started = resolve;
  });
  t.mock.method(CodexClient.prototype, "readAccount", () => {
    started();
    return new Promise<never>(() => {});
  });
  const close = t.mock.method(CodexClient.prototype, "close");
  const result = provider.detect();
  await reading;
  await provider.shutdown();
  assert.equal(stop.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
  assert.equal((await result).failure?.code, "shutdown");
  await provider.detect();
  assert.equal(start.mock.callCount(), 1);
});

test("a failed account read does not run the version command", async (t) => {
  const { provider } = mockProbe(t);
  const version = t.mock.method(CodexServer.prototype, "version", () =>
    Promise.resolve("0.99.0"),
  );
  t.mock.method(CodexClient.prototype, "readAccount", () =>
    Promise.reject(new Error("Unexpected reply")),
  );
  assert.equal((await provider.detect()).state, "error");
  assert.equal(version.mock.callCount(), 0);
});

test("a missing rate limit method still marks Codex as too old", async (t) => {
  const { provider } = mockProbe(t);
  t.mock.method(CodexClient.prototype, "readRateLimits", () =>
    Promise.reject(rpcFailure({ code: -32601, message: "Missing method" })),
  );
  assert.equal((await provider.detect()).state, "too-old");
});

function isolatedProbe(t: TestContext) {
  const root = mkdtempSync(resolve(".cx"));
  const prefix = mkdtempSync(resolve(".install"));
  const previous = process.env.PATH;
  t.after(() => {
    process.env.PATH = previous;
    for (const dir of [root, prefix])
      rmSync(dir, { recursive: true, force: true });
  });
  symlinkSync("/usr/bin/which", resolve(root, "which"));
  writeFileSync(resolve(root, "ps"), "#!/bin/sh\necho fake\n", { mode: 0o755 });
  process.env.PATH = root;
  return {
    prefix,
    provider: createCodexProvider({
      root: resolve(root, "data"),
      prefixes: [prefix],
    }),
  };
}

test("detect starts and checks the version of a CLI installed outside PATH after construction", async (t) => {
  const { prefix, provider } = isolatedProbe(t);
  writeFileSync(
    resolve(prefix, "codex"),
    '#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.178.0; else exit 1; fi\n',
    { mode: 0o755 },
  );
  const result = await provider.detect();
  assert.equal(result.state, "error");
  assert.equal(result.failure?.code, "early-exit");
  assert.equal(result.version, "0.178.0");
});

test("detect reports a missing CLI outside both search locations", async (t) => {
  const { provider } = isolatedProbe(t);
  assert.equal((await provider.detect()).state, "not-installed");
});

test("a running recheck queues one shared probe for later POSTs and GETs", async (t) => {
  const { provider, start, stop } = mockProbe(t);
  const order: string[] = [];
  start.mock.mockImplementation(() => {
    order.push("start");
    return Promise.resolve({ socketPath: "fake", pid: 1234 });
  });
  stop.mock.mockImplementation(() => {
    order.push("stop");
    return Promise.resolve();
  });
  t.mock.method(CodexClient.prototype, "readAccount", () =>
    Promise.resolve({
      signedIn: true,
      account: {
        type: "chatgpt",
        maskedEmail: null,
        plan: "plan-" + start.mock.callCount(),
      },
    }),
  );
  t.mock.method(codexProbe, "snapshot", provider.snapshot);
  function call(method: "GET" | "POST") {
    const url =
      method === "GET"
        ? "/providers/codex/account"
        : "/providers/codex/recheck";
    return new Promise((resolve, reject) =>
      providersRouter(
        { method, url, headers: {} } as never,
        { json: resolve } as never,
        reject,
      ),
    );
  }
  await call("GET");
  assert.equal(start.mock.callCount(), 1);
  const [first, second, third, read] = await Promise.all([
    call("POST"),
    call("POST"),
    call("POST"),
    call("GET"),
  ]);
  assert.deepEqual(order, ["start", "stop", "start", "stop", "start", "stop"]);
  assert.notDeepEqual(first, second);
  assert.deepEqual(third, second);
  assert.deepEqual(read, second);
  assert.deepEqual(await call("GET"), second);
  assert.equal(start.mock.callCount(), 3);
});

test("ready without usage expires after five seconds", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const { provider, start } = mockProbe(t);
  t.mock.method(CodexClient.prototype, "readRateLimits", () =>
    Promise.resolve(null),
  );
  const snapshot = await provider.snapshot(false);
  assert.equal(snapshot.status.state, "ready");
  assert.equal(snapshot.usage, undefined);
  now = 4999;
  assert.equal(await provider.snapshot(false), snapshot);
  now = 5000;
  await provider.snapshot(false);
  assert.equal(start.mock.callCount(), 2);
});

test("a non-ready snapshot expires after five seconds", async (t) => {
  let now = 0;
  t.mock.method(Date, "now", () => now);
  const { provider, start } = mockProbe(t);
  t.mock.method(CodexClient.prototype, "readAccount", () =>
    Promise.resolve({ signedIn: false, account: null }),
  );
  assert.equal((await provider.detect()).state, "not-logged-in");
  now = 4999;
  await provider.detect();
  assert.equal(start.mock.callCount(), 1);
  now = 5000;
  await provider.detect();
  assert.equal(start.mock.callCount(), 2);
});

test("rechecks during a pending GET share one fresh probe after cleanup", async (t) => {
  const { provider, start, stop } = mockProbe(t);
  const order: string[] = [];
  start.mock.mockImplementation(() => {
    order.push("start");
    return Promise.resolve({ socketPath: "fake", pid: 1234 });
  });
  stop.mock.mockImplementation(() => {
    order.push("stop");
    return Promise.resolve();
  });
  const get = provider.snapshot(false);
  const first = provider.snapshot(true);
  const second = provider.snapshot(true);
  const [before, after, joined] = await Promise.all([get, first, second]);
  assert.deepEqual(order, ["start", "stop", "start", "stop"]);
  assert.notEqual(before, after);
  assert.equal(joined, after);
  assert.equal(await provider.snapshot(false), after);
});
