import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import type { Card } from "../../shared/types.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { setBoardRepository } = await import("../store/board-repository.js");
const { fakeBoardRepository } =
  await import("../test-support/fake-board-repository.js");
const { sessionModelRouter } = await import("./session-model.route.js");
const { modelTools } =
  await import("../services/orchestration/session-model.js");
const { ConflictError } = await import("../shared/errors/index.js");

const cards = new Map<string, Card>();
const persisted: unknown[] = [];
setBoardRepository(
  fakeBoardRepository({
    getCard: (id) => cards.get(id),
    setSessionModelChoice: (_id, _sid, choice) => {
      persisted.push(choice);
      return Promise.resolve(true);
    },
  }),
);
let streamRefusal: Error | null = null;
modelTools.setStreamModel = () =>
  streamRefusal ? Promise.reject(streamRefusal) : Promise.resolve();
modelTools.streamBusy = () => false;
modelTools.streamModelState = () => undefined;

const app = express();
app.use("/api", express.json(), sessionModelRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

async function call(method: "GET" | "POST", route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return {
    status: res.status,
    body: (await res.json()) as Record<string, unknown>,
  };
}

cards.set("C-term", {
  id: "C-term",
  activeSessionId: "s1",
  sessions: [
    { id: "s1", tmuxSession: "dsp-C", state: "idle", model: "claude-opus-5-5" },
  ],
} as unknown as Card);
cards.set("C-busy", {
  id: "C-busy",
  activeSessionId: "s1",
  sessions: [{ id: "s1", tmuxSession: "dsp-B", state: "working" }],
} as unknown as Card);
cards.set("C-stream", {
  id: "C-stream",
  activeSessionId: "s1",
  sessions: [{ id: "s1", runtime: "stream", modelChoice: { effort: "max" } }],
} as unknown as Card);

void test("GET returns the model state with the Settings list when no child reported one", async () => {
  const reply = await call("GET", "/sessions/C-stream/model");
  assert.equal(reply.status, 200);
  assert.equal(reply.body.model, null);
  assert.equal(reply.body.effort, "max");
  assert.equal(reply.body.source, "settings");
  assert.equal(reply.body.busy, false);
  assert.ok(Array.isArray(reply.body.options));
  assert.equal((await call("GET", "/sessions/C-busy/model")).body.busy, true);
  assert.equal(
    (await call("GET", "/sessions/C-term/model")).body.model,
    "claude-opus-5-5",
  );
  const gone = await call("GET", "/sessions/NO-SUCH/model");
  assert.deepEqual([gone.status, gone.body.error], [404, "unknown-card"]);
});

void test("POST applies to a stream session and saves a terminal model or effort", async () => {
  const applied = await call("POST", "/sessions/C-stream/model", {
    model: "claude-sonnet-5-5",
  });
  assert.deepEqual(
    [applied.status, applied.body],
    [200, { result: "applied" }],
  );
  const model = await call("POST", "/sessions/C-term/model", {
    model: "claude-sonnet-5-5",
    effort: "high",
  });
  assert.deepEqual([model.status, model.body], [200, { result: "saved" }]);
  assert.deepEqual(persisted.at(-1), {
    model: "claude-sonnet-5-5",
    effort: "high",
  });
  const effort = await call("POST", "/sessions/C-term/model", {
    effort: "low",
  });
  assert.deepEqual([effort.status, effort.body], [200, { result: "saved" }]);
  assert.deepEqual(persisted.at(-1), { effort: "low" });
});

void test("POST refuses a bad body, an unlisted model, a running turn and an unknown card", async () => {
  persisted.length = 0;
  const route = "/sessions/C-term/model";
  const cases: [unknown, string][] = [
    [{}, "invalid-model-choice"],
    [{ effort: "low", extra: 1 }, "unknown-field"],
    [{ model: "has space" }, "invalid-model"],
    [{ model: 7 }, "invalid-model"],
    [{ model: "claude-not-listed" }, "invalid-model"],
    [{ effort: "turbo" }, "invalid-effort"],
  ];
  for (const [body, error] of cases) {
    const reply = await call("POST", route, body);
    assert.deepEqual(
      [reply.status, reply.body.error],
      [400, error],
      JSON.stringify(body),
    );
  }
  const busy = await call("POST", "/sessions/C-busy/model", { effort: "low" });
  assert.deepEqual([busy.status, busy.body.error], [409, "turn-running"]);
  streamRefusal = new ConflictError("turn-running");
  const streamBusy = await call("POST", "/sessions/C-stream/model", {
    effort: "low",
  });
  assert.deepEqual(
    [streamBusy.status, streamBusy.body.error],
    [409, "turn-running"],
  );
  streamRefusal = null;
  const gone = await call("POST", "/sessions/NO-SUCH/model", { effort: "low" });
  assert.deepEqual([gone.status, gone.body.error], [404, "unknown-card"]);
  assert.deepEqual(persisted, []);
});

void test("a stale model change cannot reach the active session", async () => {
  persisted.length = 0;
  const route = "/sessions/C-term/model";
  const stale = await call("POST", route, {
    effort: "high",
    sessionId: "other",
  });
  assert.deepEqual([stale.status, stale.body.error], [409, "session-changed"]);
  assert.deepEqual(persisted, []);
  assert.equal(
    (await call("POST", route, { effort: "low", sessionId: "s1" })).status,
    200,
  );
  assert.deepEqual(persisted, [{ effort: "low" }]);
});
