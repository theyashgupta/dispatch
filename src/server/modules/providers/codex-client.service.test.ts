import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fakeCodex } from "../../test-support/fake-codex-app-server.js";
import { CodexClient } from "./codex-client.service.js";
import type { CodexFailure } from "./utils/index.js";
import type { CodexRequest } from "./types/index.js";

const schema = JSON.parse(
  readFileSync(
    new URL(
      "../../test-support/fixtures/codex-schema-methods.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as Record<string, string[]>;
const cwd = "/repo";
const ask = {
  approvalPolicy: "on-request",
  approvalsReviewer: "user",
  sandboxPolicy: {
    type: "workspaceWrite",
    writableRoots: [cwd],
    networkAccess: false,
    excludeTmpdirEnvVar: true,
    excludeSlashTmp: true,
  },
};

test("turn start omits each null option independently", async (t) => {
  const fake = await fakeCodex();
  const client = new CodexClient(fake.path);
  t.after(() => {
    client.close();
    fake.close();
  });
  await client.connect();
  const { thread } = await client.startThread(cwd);
  for (const [model, effort, options] of [
    [null, null, {}],
    ["model", null, { model: "model" }],
    [null, "low", { effort: "low" }],
  ] as const) {
    await client.startTurn(thread.id, "hello", "ask", cwd, model, effort);
    const call = fake.received.at(-1);
    assert.equal(call?.method, "turn/start");
    assert.deepEqual(call?.params, {
      threadId: thread.id,
      ...ask,
      input: [{ type: "text", text: "hello", text_elements: [] }],
      ...options,
    });
  }
});

test("turn interrupt sends the thread and turn ids", async (t) => {
  const fake = await fakeCodex();
  const client = new CodexClient(fake.path);
  t.after(() => {
    client.close();
    fake.close();
  });
  await client.connect();
  const { thread } = await client.startThread(cwd);
  const { turn } = await client.startTurn(
    thread.id,
    "hello",
    "read",
    cwd,
    null,
    null,
  );
  await client.interruptTurn(thread.id, turn.id);
  const call = fake.received.at(-1);
  assert.equal(call?.method, "turn/interrupt");
  assert.deepEqual(call?.params, { threadId: thread.id, turnId: turn.id });
});

test(
  "restore the full policy and replay an unanswered request after all clients leave",
  { timeout: 10000 },
  async (t) => {
    const fake = await fakeCodex({ approval: true, dropTmp: true });
    t.after(() => fake.close());
    const requests: CodexRequest[] = [];
    const notes: string[] = [];
    const client = () =>
      new CodexClient(fake.path, {
        onRequest: (r) => requests.push(r),
        onNotification: (n) => notes.push(n.method),
      });
    const first = client();
    await first.connect();
    assert.equal(first.warning, undefined);
    const { thread } = await first.startThread(cwd);
    const threadId = thread.id;
    await first.updatePolicy(threadId, "ask", cwd);
    await first.startTurn(threadId, "hello", "ask", cwd, "model", "low");
    assert.deepEqual(
      fake.received.map((x) => x.method),
      [
        "initialize",
        "initialized",
        "thread/start",
        "thread/settings/update",
        "turn/start",
      ],
    );
    assert.deepEqual(fake.received[0].params?.capabilities, {
      experimentalApi: true,
      requestAttestation: false,
    });
    assert.deepEqual(fake.received[2].params, {
      historyMode: "paginated",
      cwd,
      sandbox: "read-only",
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
    });
    assert.deepEqual(fake.received[3].params, { threadId, ...ask });
    assert.deepEqual(fake.received[4].params, {
      threadId,
      ...ask,
      model: "model",
      effort: "low",
      input: [{ type: "text", text: "hello", text_elements: [] }],
    });
    first.close();
    await fake.disconnected();
    const second = client(),
      third = client();
    for (const c of [second, third]) {
      await c.connect();
      await c.resumeThread(threadId, "ask", cwd);
      assert.deepEqual(fake.received.at(-2)?.params, {
        threadId,
        excludeTurns: true,
        sandbox: "read-only",
        approvalPolicy: "on-request",
        approvalsReviewer: "user",
      });
      assert.deepEqual(fake.received.at(-1)?.params, { threadId, ...ask });
      assert.deepEqual(fake.policy, ask.sandboxPolicy);
    }
    assert.equal(requests.length, 3);
    assert.deepEqual(requests[0], requests[1]);
    assert.deepEqual(requests[1], requests[2]);
    assert.equal(fake.answers.length, 0);
    const id = requests[0].id;
    assert.throws(() => second.answer("unknown", {}));
    second.answer(id, { decision: "decline" });
    assert.throws(() => second.answer(id, {}));
    await second.updatePolicy(threadId, "read", cwd);
    await third.updatePolicy(threadId, "read", cwd);
    assert.deepEqual(fake.answers, [{ id, result: { decision: "decline" } }]);
    assert.ok(notes.includes("serverRequest/resolved"));
    assert.throws(() => third.answer(id, {}));
    function check(list: string, method: string) {
      assert.ok(schema[list].includes(method), method);
    }
    for (const m of fake.received)
      check(
        m.id === undefined ? "clientNotifications" : "clientRequests",
        m.method,
      );
    for (const r of requests) check("serverRequests", r.method);
    for (const n of notes) check("notifications", n);
    assert.throws(() => check("clientRequests", "made/up"));
    second.close();
    third.close();
  },
);
test(
  "one transport failure rejects all pending calls",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex({ hold: "thread/start" });
    t.after(() => fake.close());
    const failures: CodexFailure[] = [];
    const c = new CodexClient(fake.path, {
      onFailure: (f) => failures.push(f),
    });
    await c.connect();
    const calls = [c.startThread(cwd), c.startThread(cwd)];
    fake.drop();
    for (const result of await Promise.allSettled(calls)) {
      assert.equal(result.status, "rejected");
      assert.equal(result.reason, failures[0]);
    }
    assert.equal(failures.length, 1);
    assert.equal(failures[0].kind, "transport");
  },
);
for (const version of ["", "0.179.0"]) {
  test(
    "warn on an untested version and propagate missing settings " + version,
    { timeout: 5000 },
    async (t) => {
      const fake = await fakeCodex({
        version,
        missing: "thread/settings/update",
      });
      t.after(() => fake.close());
      const c = new CodexClient(fake.path);
      await c.connect();
      assert.ok(c.warning);
      await assert.rejects(c.resumeThread("t", "read", cwd), {
        code: "method-missing",
      });
      c.close();
    },
  );
}
test(
  "unknown server requests wait without an automatic reply",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex();
    t.after(() => fake.close());
    const c = new CodexClient(fake.path);
    await c.connect();
    fake.broadcast({ method: "unknown", id: 0, params: {} });
    await c.startThread(cwd);
    c.close();
    await fake.disconnected();
    assert.deepEqual(fake.answers, []);
  },
);
test("the event fixture uses known request and notification methods", () => {
  const [request, note] = JSON.parse(
    readFileSync(
      new URL("../../test-support/fixtures/codex-events.json", import.meta.url),
      "utf8",
    ),
  ) as { method: string }[];
  assert.ok(schema.serverRequests.includes(request.method));
  assert.ok(schema.notifications.includes(note.method));
  assert.ok(!schema.clientRequests.includes("made/up"));
});
test(
  "a turn cannot grant write access if the settings update fails",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex({ missing: "thread/settings/update" });
    t.after(() => fake.close());
    const c = new CodexClient(fake.path);
    await c.connect();
    const { thread } = await c.startThread(cwd);
    await assert.rejects(
      c.startTurn(thread.id, "hello", "ask", cwd, "model", "low"),
      { code: "method-missing" },
    );
    assert.ok(!fake.received.some((m) => m.method === "turn/start"));
    c.close();
  },
);

test(
  "initialize times out when the server gives no reply",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex({ hold: "initialize" });
    t.after(() => fake.close());
    const client = new CodexClient(fake.path, { timeoutMs: 200 });
    await assert.rejects(client.connect(), {
      kind: "transport",
      code: "timeout",
    });
    await fake.disconnected();
    assert.deepEqual(fake.answers, []);
  },
);

test(
  "a call timeout leaves an approval open for the caller",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex({
      hold: "thread/settings/update",
      approval: true,
    });
    t.after(() => fake.close());
    const requests: CodexRequest[] = [];
    const client = new CodexClient(fake.path, {
      timeoutMs: 200,
      onRequest: (r) => requests.push(r),
    });
    await client.connect();
    const { thread } = await client.startThread(cwd);
    await client.startTurn(thread.id, "hello", "read", cwd, "model", "low");
    assert.equal(requests.length, 1);
    await assert.rejects(client.updatePolicy(thread.id, "read", cwd), {
      kind: "transport",
      code: "timeout",
    });
    await fake.ping();
    assert.deepEqual(fake.answers, []);
    const { id } = requests[0];
    client.answer(id, { decision: "decline" });
    client.close();
    await fake.disconnected();
    assert.deepEqual(fake.answers, [{ id, result: { decision: "decline" } }]);
  },
);

test(
  "callback errors leave the socket and request open",
  { timeout: 5000 },
  async (t) => {
    const fake = await fakeCodex();
    t.after(() => fake.close());
    const errors: unknown[] = [];
    const failures: CodexFailure[] = [];
    const requestError = new Error("request");
    const notificationError = new Error("notification");
    const client = new CodexClient(fake.path, {
      onRequest() {
        throw requestError;
      },
      onNotification() {
        throw notificationError;
      },
      onCallbackError(error) {
        errors.push(error);
        throw new Error("report");
      },
      onFailure: (error) => failures.push(error),
    });
    await client.connect();
    fake.broadcast({ method: "thread/started", params: {} });
    fake.broadcast({ method: "item/tool/call", id: 41, params: {} });
    await client.startThread(cwd);
    assert.deepEqual(errors, [notificationError, requestError]);
    assert.deepEqual(failures, []);
    assert.deepEqual(fake.answers, []);
    client.answer(41, { ok: true });
    client.close();
    await fake.disconnected();
    assert.deepEqual(fake.answers, [{ id: 41, result: { ok: true } }]);
  },
);

test(
  "a failed settings update leaves a resumed thread read only",
  { timeout: 5000 },
  async (t) => {
    const options = { missing: "" };
    const fake = await fakeCodex(options);
    t.after(() => fake.close());
    const client = new CodexClient(fake.path);
    await client.connect();
    const { thread } = await client.startThread(cwd);
    await client.updatePolicy(thread.id, "ask", cwd);
    assert.deepEqual(fake.policy, ask.sandboxPolicy);
    options.missing = "thread/settings/update";
    await assert.rejects(
      client.resumeThread(thread.id, "ask", cwd, "untrusted"),
      { code: "method-missing" },
    );
    assert.deepEqual(fake.received.at(-2)?.params, {
      threadId: thread.id,
      excludeTurns: true,
      sandbox: "read-only",
      approvalPolicy: "untrusted",
      approvalsReviewer: "user",
    });
    assert.deepEqual(fake.received.at(-1)?.params, {
      threadId: thread.id,
      ...ask,
      approvalPolicy: "untrusted",
    });
    assert.deepEqual(fake.policy, { type: "readOnly", networkAccess: false });
    client.close();
  },
);

test("provider reads use schema methods without refreshing credentials", async (t) => {
  const fake = await fakeCodex();
  t.after(() => fake.close());
  const client = new CodexClient(fake.path);
  t.after(() => client.close());
  await client.connect();
  assert.equal(client.version, "0.178.0");
  await client.readAccount();
  await client.readRateLimits();
  await client.listModels("2");
  const reads = fake.received.slice(2);
  assert.deepEqual(
    reads.map((r) => r.method),
    ["account/read", "account/rateLimits/read", "model/list"],
  );
  for (const r of reads) assert.ok(schema.clientRequests.includes(r.method));
  assert.deepEqual(reads[0].params, { refreshToken: false });
  assert.deepEqual(reads[2].params, { cursor: "2" });
});

test("the next web turn restores every policy field after another client grants full access", async (t) => {
  const { connectSocket } = await import("./codex-socket.service.js");
  const fake = await fakeCodex();
  const client = new CodexClient(fake.path);
  t.after(() => {
    client.close();
    fake.close();
  });
  await client.connect();
  const { thread } = await client.startThread(cwd);
  await client.startTurn(thread.id, "first", "ask", cwd, null, null);
  let received!: () => void;
  const reply = new Promise<void>((resolve) => {
    received = resolve;
  });
  const other = await connectSocket(
    fake.path,
    () => received(),
    () => {},
  );

  other.send(
    JSON.stringify({
      id: 1,
      method: "thread/settings/update",
      params: {
        threadId: thread.id,
        approvalPolicy: "never",
        sandboxPolicy: { type: "dangerFullAccess" },
      },
    }),
  );
  await reply;
  other.close();
  assert.deepEqual(fake.policy, { type: "dangerFullAccess" });
  const additionalContext = {
    "dispatch-1": {
      kind: "application" as const,
      value: "Read the repo rules.",
    },
  };
  await client.startTurn(
    thread.id,
    "second",
    "ask",
    cwd,
    null,
    null,
    undefined,
    additionalContext,
  );
  assert.deepEqual(fake.received.at(-1), {
    method: "turn/start",
    id: fake.received.at(-1)?.id,
    params: {
      threadId: thread.id,
      input: [{ type: "text", text: "second", text_elements: [] }],
      ...ask,
      additionalContext,
    },
  });
});

test("revert identifies the first removed turn", async (t) => {
  const fake = await fakeCodex();
  const client = new CodexClient(fake.path);
  t.after(() => {
    client.close();
    fake.close();
  });
  await client.connect();
  const { thread } = await client.startThread(cwd);
  await client.revertThread(thread.id, "turn-2");
  assert.ok(schema.clientRequests.includes("thread/revert"));
  assert.equal(fake.received.at(-1)?.method, "thread/revert");
  assert.deepEqual(fake.received.at(-1)?.params, {
    threadId: thread.id,
    beforeTurnId: "turn-2",
  });
});

test("thread start and resume carry the Dispatch header only in the thread config", async (t) => {
  const fake = await fakeCodex();
  const client = new CodexClient(fake.path);
  t.after(() => {
    client.close();
    fake.close();
  });
  await client.connect();
  const dispatch = {
    url: "/mcp",
    http_headers: { Authorization: "Bearer sample" },
  };
  const { thread } = await client.startThread(cwd, undefined, dispatch);
  await client.resumeThread(thread.id, "ask", cwd, undefined, dispatch);
  assert.deepEqual(
    fake.received
      .filter((row) => row.params?.config)
      .map((row) => [row.method, row.params?.config]),
    ["thread/start", "thread/resume"].map((method) => [
      method,
      { mcp_servers: { dispatch } },
    ]),
  );
});
