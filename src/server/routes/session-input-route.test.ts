import test, { after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { isolateEnv } from "../test-support/fixtures.js";
import {
  holdTestQuestion,
  holdTestPermission,
} from "../test-support/held-question.js";
import type {
  SupervisorState,
  SupervisorStateReason,
} from "../../shared/types.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const { resolveBinaryPath } = await import("../shared/binary/index.js");
const { stopPollers } = await import("../adapters/poller.js");
const express = (await import("express")).default;
const { apiRouter } = await import("./index.js");
const { sessionTools } =
  await import("../services/orchestration/session-input.js");
const { sendConfirmed } =
  await import("../services/orchestration/supervisor-send.js");
const { SBX, setupSupervisedBoard, startSupervised, stopSupervisedTmux } =
  await import("../test-support/supervised-session.js");
const hasTmux = (await resolveBinaryPath("tmux")) !== null;

const FAST = { readyMs: 2_000, settleMs: 300, confirmMs: 1_500, pollMs: 100 };

await setupSupervisedBoard();
sessionTools.send = (card, session, text, kind) =>
  sendConfirmed(card, session, text, kind, FAST);

const app = express();
app.use("/api", express.json(), apiRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(async () => {
  server.close();
  stopPollers();
  await stopSupervisedTmux();
  env.cleanup();
});

interface Reply {
  status: number;
  body: Record<string, unknown>;
}

async function call(route: string, body?: unknown): Promise<Reply> {
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

const start = (title: string, opts: Record<string, unknown> = {}) =>
  startSupervised({
    tmpRoot: env.root,
    title,
    ...opts,
    scenario: { logAllKeys: true, ...(opts.scenario as object) },
  });

type Supervised = Awaited<ReturnType<typeof start>>;

async function setState(
  s: Supervised,
  state: SupervisorState,
  reason?: SupervisorStateReason,
): Promise<void> {
  await store.setSessionStateIfSession(
    s.card().id,
    s.session().id,
    state,
    reason,
  );
}

/** Assert a refused call and that it sent no key and changed no state. */
async function refused(
  s: Supervised,
  route: string,
  body: unknown,
  status: number,
  error: string,
): Promise<void> {
  const keys = s.keys().length;
  const before = s.session();
  const reply = await call(route, body);
  assert.equal(reply.status, status, JSON.stringify(reply.body));
  assert.equal(reply.body.error, error, route);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(s.keys().length, keys, `${route} sent a key`);
  assert.equal(s.session().state, before.state);
  assert.equal(s.session().stateReason, before.stateReason);
}

const KEYLESS: SupervisorState[] = [
  "permission_prompt",
  "usage_limit_dialog",
  "usage_limit_wait",
  "shell_prompt",
  "paused",
  "released",
];

void test(
  "the inline reply answers confirmed when the transcript holds the line",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-ok");
    const reply = await call(`/sessions/${s.card().id}/input`, {
      text: "use the second option",
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    assert.deepEqual(reply.body, { result: "confirmed" });
    assert.deepEqual(s.userTexts(), ["use the second option"]);
  },
);

void test(
  "the inline reply answers unconfirmed when the line never reaches the transcript",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-lost", {
      scenario: { transcriptPath: path.join(env.root, "elsewhere.jsonl") },
    });
    const reply = await call(`/sessions/${s.card().id}/input`, {
      text: "hello",
    });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body, { result: "unconfirmed" });
    assert.deepEqual(s.userTexts(), []);
    const sends = s.actions().filter((e) => e.data.action === "send");
    assert.deepEqual(
      sends.map((e) => [e.data.kind, e.data.result]),
      [["user_input", "unconfirmed"]],
    );
  },
);

void test(
  "the inline reply is refused in keyless states including a released session with a live agent and for a bad text",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-refused");
    const route = `/sessions/${s.card().id}/input`;
    for (const state of KEYLESS) {
      await setState(s, state);
      const error =
        state === "released" ? "resume-refused" : "session-state-refused";
      await refused(s, route, { text: "x" }, 409, error);
    }
    await setState(s, "working");
    for (const text of ["", "   ", "! rm", "#note", "&x", "@file"]) {
      await refused(s, route, { text }, 400, "invalid-text");
    }
    await refused(s, route, { text: "/nosuch" }, 400, "command-unsupported");
    await refused(s, route, { text: "x", extra: 1 }, 400, "unknown-field");
    assert.deepEqual(s.userTexts(), []);
  },
);

void test(
  "the inline reply is refused for a card with the paused mark",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-paused-mark");
    await store.markCardPaused(s.card().id, s.session().id, {
      at: "2026-10-13T00:00:00.000Z",
      by: "user",
      sessionId: s.session().id,
      pids: [101],
    });
    await refused(
      s,
      `/sessions/${s.card().id}/input`,
      { text: "x" },
      409,
      "session-state-refused",
    );
    assert.deepEqual(s.userTexts(), []);
  },
);

void test(
  "the inline reply reaches a loop that stopped on budget or usage",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-stopped");
    const route = `/sessions/${s.card().id}/input`;
    let n = 0;
    for (const reason of ["budget", "usage_stop"] as const) {
      await setState(s, "needs_input", reason);
      const reply = await call(route, { text: `answer ${++n}` });
      assert.equal(reply.status, 200, JSON.stringify(reply.body));
      assert.deepEqual(reply.body, { result: "confirmed" });
    }
    assert.deepEqual(s.userTexts(), ["answer 1", "answer 2"]);
  },
);

void test("a card with no live session is 409 and an unknown card is 404", async () => {
  const card = await store.createLocalCard(SBX, "no session", "");
  const reply = await call(`/sessions/${card.id}/input`, { text: "x" });
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "no-live-session");
  const gone = await call(`/sessions/NO-SUCH-1/input`, { text: "x" });
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error, "unknown-card");
});

void test(
  "a second reply on the same card while one runs is 409 session-busy",
  { skip: !hasTmux },
  async () => {
    const s = await start("reply-busy");
    const route = `/sessions/${s.card().id}/input`;
    const replies = await Promise.all([
      call(route, { text: "first answer" }),
      call(route, { text: "second answer" }),
    ]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
    assert.equal(
      replies.find((r) => r.status === 409)?.body.error,
      "session-busy",
    );
  },
);

void test(
  "a held question refuses a typed reply with 409 and no key",
  { skip: !hasTmux },
  async (t) => {
    const s = await start("input-question");
    const held = await holdTestQuestion(t, s.card().id, s.session().id);
    await refused(
      s,
      `/sessions/${s.card().id}/input`,
      { text: "hello" },
      409,
      "session-state-refused",
    );
    await held.end();
  },
);

void test("a held permission refuses a typed reply with 409 and no key", async (t) => {
  const card = await store.createLocalCard(SBX, "input-permission", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-input-permission",
    branch: "input-permission",
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  const held = await holdTestPermission(t, card.id, sessionId);
  const send = t.mock.method(sessionTools, "send", () =>
    Promise.resolve("confirmed"),
  );
  const reply = await call(`/sessions/${card.id}/input`, { text: "yes" });
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "session-state-refused");
  assert.equal(send.mock.callCount(), 0);
  assert.deepEqual(held.replies, []);
});

void test("GET /commands lists the commands of a card, or answers a 404", async () => {
  const gone = await fetch(`${base}/sessions/NO-SUCH/commands`);
  const body = (await gone.json()) as { error: string };
  assert.deepEqual([gone.status, body.error], [404, "unknown-card"]);
});

void test(
  "GET /commands answers the built-in commands for a card with a session",
  { skip: !hasTmux },
  async () => {
    const s = await start("commands");
    const res = await fetch(`${base}/sessions/${s.card().id}/commands`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { commands: { name: string }[] };
    assert.ok(body.commands.some((c) => c.name === "clear"));
  },
);
