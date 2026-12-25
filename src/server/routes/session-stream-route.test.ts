import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";
import {
  holdTestQuestion,
  holdTestPermission,
} from "../test-support/held-question.js";
import {
  BUSY_PANE,
  IDLE_PANE,
  installFakeTmux,
} from "../test-support/fake-tmux.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { sessionInputRouter } = await import("./session-input.route.js");
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { questionOpen } = await import("../modules/questions/index.js");
const { registerHookToken, unregisterHookToken } =
  await import("../services/orchestration/hook-tokens.js");
const { sessionStreamRouter } = await import("./session-stream.route.js");
const { startStream, stopAllStreams } =
  await import("../services/orchestration/stream-session.js");
const { SBX, setupSupervisedBoard } =
  await import("../test-support/supervised-session.js");
const { fakeStreamArgv, writeFakeClaudeStream } =
  await import("../test-support/fake-claude-stream.js");

await setupSupervisedBoard();
const script = writeFakeClaudeStream(env.binDir);
const app = express();
app.use("/api", express.json(), sessionStreamRouter, sessionInputRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(async () => {
  server.close();
  await stopAllStreams();
  env.cleanup();
});

async function call(
  route: string,
  method: "GET" | "POST" = "POST",
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await fetch(`${base}${route}`, {
    method,
    headers: {
      "sec-fetch-site": "same-origin",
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

async function switchToSibling(id: string) {
  const sibling = await store.reserveNewSession(
    id,
    store.getCard(id)!.identifier,
  );
  assert.ok(sibling);
  await store.switchActiveSession(id, sibling.sessionId);
}

async function streamCard(title: string, turns: unknown[][]) {
  const card = await store.createLocalCard(SBX, title, "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `fork-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  await store.setSessionRuntime(card.id, sessionId, "stream");
  await store.detachSessionTerminal(card.id, sessionId);
  const dir = fs.mkdtempSync(path.join(env.root, `${title}-`));
  const scenario = path.join(dir, "scenario.json");
  fs.writeFileSync(scenario, JSON.stringify({ turns }));
  await startStream(
    card.id,
    sessionId,
    {
      argv: fakeStreamArgv(script),
      env: { FAKE_CLAUDE_STREAM_SCENARIO: scenario },
      cwd: dir,
    },
    "hello",
  );
  const state = (want: string) =>
    waitFor(
      () =>
        Promise.resolve(
          store.getCard(card.id)?.sessions?.find((s) => s.id === sessionId)
            ?.state === want,
        ),
      5_000,
      `state ${want}`,
    );
  return { id: card.id, state };
}

void test("status lists the open request and an answer settles it with 204", async () => {
  const c = await streamCard("route-answer", [
    [{ type: "ask", tool: "Bash", input: { command: "ls" } }],
  ]);
  await c.state("permission_prompt");
  const status = await call(`/sessions/${c.id}/stream`, "GET");
  assert.equal(status.status, 200);
  assert.equal(status.body.turn, "running");
  const [request] = status.body.requests as { id: string; kind: string }[];
  assert.equal(request?.kind, "permission");

  const route = `/sessions/${c.id}/stream/requests/${request.id}`;
  for (const bad of [
    {},
    { choice: "maybe" },
    { choice: "allow_once", input: { command: "rm -rf /" } },
    { choice: "deny", message: "x".repeat(2001) },
    { choice: "answer", answers: { q: "" } },
  ]) {
    const reply = await call(route, "POST", bad);
    assert.equal(reply.status, 400, JSON.stringify(bad));
  }
  const wrongKind = await call(route, "POST", {
    choice: "answer",
    answers: { q: "a" },
  });
  assert.equal(wrongKind.status, 400);
  assert.equal(wrongKind.body.error, "invalid-answer");
  assert.equal(
    (
      await call(`/sessions/${c.id}/stream/requests/bad%20id`, "POST", {
        choice: "allow_once",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call(`/sessions/${c.id}/stream/requests/nope`, "POST", {
        choice: "allow_once",
      })
    ).body.error,
    "unknown-request",
  );

  for (const site of [undefined, "same-site", "cross-site", "none"]) {
    const bare = await fetch(`${base}${route}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(site === undefined ? {} : { "sec-fetch-site": site }),
      },
      body: JSON.stringify({ choice: "allow_once" }),
    });
    assert.equal(bare.status, 403, String(site));
    assert.deepEqual(await bare.json(), { error: "answer-needs-user" });
  }
  const still = await call(`/sessions/${c.id}/stream`, "GET");
  assert.deepEqual(
    (still.body.requests as { id: string }[]).map((r) => r.id),
    [request.id],
  );

  const ok = await call(route, "POST", { choice: "deny", message: "no" });
  assert.equal(ok.status, 204);
  await c.state("idle");
  const after = await call(`/sessions/${c.id}/stream`, "GET");
  assert.deepEqual(after.body.requests, []);
});

void test("an answer reaches the stream that asked after a session switch", async () => {
  const c = await streamCard("answer-switch", [
    [{ type: "ask", tool: "Bash", input: { command: "ls" } }],
  ]);
  await c.state("permission_prompt");
  const stream = `/sessions/${c.id}/stream`;
  const { body } = await call(stream, "GET");
  const [request] = body.requests as { id: string }[];
  assert.ok(request);
  await switchToSibling(c.id);
  const reply = await call(`${stream}/requests/${request.id}`, "POST", {
    sessionId: body.sessionId,
    choice: "deny",
  });
  assert.equal(reply.status, 204);
  await c.state("idle");
});

void test("interrupt answers whether a turn was running", async () => {
  const c = await streamCard("route-interrupt", [[{ type: "wait" }]]);
  await c.state("working");
  const first = await call(`/sessions/${c.id}/stream/interrupt`);
  assert.deepEqual(first, {
    status: 200,
    body: { stopped: true, restoreText: null },
  });
  await c.state("idle");
  await waitFor(
    async () =>
      (await call(`/sessions/${c.id}/stream`, "GET")).body.turn === "idle",
    5_000,
    "turn idle",
  );
  const second = await call(`/sessions/${c.id}/stream/interrupt`);
  assert.deepEqual(second.body, { stopped: false, restoreText: null });
});

void test("an unknown card is 404, a card with no session is 409, a tmux card with no turn is not stopped", async () => {
  assert.equal(
    (await call(`/sessions/NO-SUCH-1/stream`, "GET")).body.error,
    "unknown-card",
  );
  const bare = await store.createLocalCard(SBX, "no session", "");
  const refused = await call(`/sessions/${bare.id}/stream/interrupt`);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error, "no-stream-session");
  const card = await store.createLocalCard(SBX, "tmux card", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-tmux-card",
    branch: "tmux-card",
  });
  assert.deepEqual(await call(`/sessions/${card.id}/stream/interrupt`), {
    status: 200,
    body: { stopped: false, restoreText: null },
  });
});

async function tmuxCard(title: string) {
  const card = await store.createLocalCard(SBX, title, "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(card.id)!.activeSessionId!;
  return { id: card.id, sessionId, stream: `/sessions/${card.id}/stream` };
}

void test("stream status includes the active session id", async () => {
  const c = await tmuxCard("stream-status");
  await store.setSessionRuntime(c.id, c.sessionId, "stream");
  await store.detachSessionTerminal(c.id, c.sessionId);
  const status = await call(c.stream, "GET");
  assert.equal(status.status, 200);
  assert.equal(status.body.sessionId, c.sessionId);
});

const TERMINAL = {
  alive: true,
  turn: "idle",
  queued: 0,
  requests: [],
  terminal: true,
  notice: null,
  unsent: null,
};

void test("a tmux card with no held question answers an idle terminal status", async () => {
  const c = await tmuxCard("tmux-status");
  assert.deepEqual(await call(c.stream, "GET"), {
    status: 200,
    body: TERMINAL,
  });
});

void test("the chat reads and answers the held question of a tmux card, and the card moves on", async (t) => {
  const c = await tmuxCard("tmux-question");
  await store.applyMarker(
    c.id,
    c.sessionId,
    "needs_input",
    "waiting on AskUserQuestion",
    "NEEDS_INPUT waiting on AskUserQuestion (toolu_1)",
    "status_needs_input",
  );
  const held = await holdTestQuestion(t, c.id, c.sessionId);
  const { body } = await call(c.stream, "GET");
  const { requests } = body;
  assert.deepEqual(body, { ...TERMINAL, turn: "running", requests });
  const [request] = requests as Record<string, unknown>[];
  assert.equal(request?.id, "hook:toolu_1");
  assert.equal(request.kind, "question");
  assert.equal(request.toolUseId, "toolu_1");

  const route = `${c.stream}/requests/${encodeURIComponent("hook:toolu_1")}`;
  const bad = await call(route, "POST", { choice: "allow_once" });
  assert.deepEqual([bad.status, bad.body.error], [400, "invalid-answer"]);
  const ok = await call(route, "POST", {
    choice: "answer",
    answers: { "Which?": "B" },
  });
  assert.equal(ok.status, 204);
  const reply = await held.reply;
  assert.equal(reply.status, 200);
  assert.match(reply.text, /"answers":\{"Which\?":"B"\}/);
  assert.equal(store.getCard(c.id)?.column, "in_progress");
  assert.deepEqual((await call(c.stream, "GET")).body, TERMINAL);
  const late = await call(route, "POST", { choice: "deny" });
  assert.deepEqual([late.status, late.body.error], [404, "unknown-request"]);
});

void test("a missing or non-object answer body is invalid-answer", async () => {
  const c = await tmuxCard("answer-body");
  for (const body of [undefined, []]) {
    const reply = await call(`${c.stream}/requests/hook:toolu_1`, "POST", body);
    assert.deepEqual([reply.status, reply.body.error], [400, "invalid-answer"]);
  }
});

void test("an answer reaches a held question after a session switch", async (t) => {
  const c = await tmuxCard("held-switch");
  const held = await holdTestQuestion(t, c.id, c.sessionId);
  await switchToSibling(c.id);
  const reply = await call(`${c.stream}/requests/hook:toolu_1`, "POST", {
    sessionId: c.sessionId,
    choice: "answer",
    answers: { "Which?": "B" },
  });
  assert.equal(reply.status, 204);
  assert.match((await held.reply).text, /"answers":\{"Which\?":"B"\}/);
});

void test("a release ends the hold with 204 and the next one is 404", async (t) => {
  const c = await tmuxCard("tmux-release");
  const held = await holdTestQuestion(t, c.id, c.sessionId);
  const route = `${c.stream}/requests/hook:toolu_1/release`;
  const bare = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "sec-fetch-site": "cross-site" },
  });
  assert.equal(bare.status, 403);
  assert.equal((await call(route)).status, 204);
  assert.deepEqual(await held.reply, { status: 204, text: "" });
  const again = await call(route);
  assert.deepEqual([again.status, again.body.error], [404, "unknown-request"]);
});

void test("a question of one card cannot be answered or released through another card", async (t) => {
  const asked = await tmuxCard("tmux-asked");
  const other = await tmuxCard("tmux-other");
  await holdTestQuestion(t, asked.id, asked.sessionId);
  const route = `${other.stream}/requests/hook:toolu_1`;
  const foreign = await call(route, "POST", {
    choice: "deny",
    sessionId: asked.sessionId,
  });
  assert.deepEqual(
    [foreign.status, foreign.body.error],
    [409, "session-changed"],
  );
  assert.equal((await call(route, "POST", { choice: "deny" })).status, 404);
  assert.equal((await call(`${route}/release`)).status, 404);
  assert.deepEqual((await call(other.stream, "GET")).body, TERMINAL);
});

for (const [title, end] of [
  ["reset", (id: string) => store.clearHookChannel(id)],
  ["stop", (id: string, sid: string) => store.markSessionStopped(id, sid)],
  ["lost", (id: string, sid: string) => store.markSessionLost(id, sid)],
] as const) {
  void test(`a session ${title} ends the held question`, async (t) => {
    const c = await tmuxCard(`tmux-${title}`);
    if (title === "stop") await store.moveCardManual(c.id, "done");
    store.setHookTokenReleaser((token) => unregisterHookToken(token));
    await store.mintHookChannel(c.id, `token-${title}`, c.sessionId);
    registerHookToken(`token-${title}`, c.id, c.sessionId);
    const held = await holdTestQuestion(t, c.id, c.sessionId);
    await end(c.id, c.sessionId);
    assert.equal(questionOpen(c.sessionId), false);
    assert.equal((await held.reply).status, 204);
  });
}

void test("only a user fetch answers a permission once", async (t) => {
  const c = await tmuxCard("tmux-permission");
  const held = await holdTestPermission(t, c.id, c.sessionId);
  const route = `${c.stream}/requests/${encodeURIComponent(held.id)}`;
  const answer = { choice: "allow_once" };
  const missing = await fetch(base + route, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(answer),
  });
  assert.equal(missing.status, 403);
  assert.equal(
    (await call(route, "POST", { choice: "allow_session" })).status,
    409,
  );
  assert.deepEqual(held.replies, []);
  assert.equal((await call(route, "POST", answer)).status, 204);
  assert.equal((await call(route, "POST", answer)).status, 404);
  assert.deepEqual(held.replies, [
    {
      hookSpecificOutput: {
        hookEventName: "PermissionRequest",
        decision: { behavior: "allow" },
      },
    },
  ]);
});

void test("release keeps a terminal permission visible and refuses every later answer", async (t) => {
  const c = await tmuxCard("tmux-release-permission");
  const held = await holdTestPermission(t, c.id, c.sessionId);
  const route = `${c.stream}/requests/${encodeURIComponent(held.id)}`;
  assert.equal((await call(route + "/release")).status, 204);
  assert.deepEqual(held.replies, [null]);
  const { body } = await call(c.stream, "GET");
  const [view] = body.requests as { id: string; options: unknown[] }[];
  assert.equal(view.id, held.id);
  assert.deepEqual(view.options, []);
  assert.equal((await call(route, "POST", { choice: "deny" })).status, 409);
  assert.deepEqual(held.replies, [null]);
});

void test("a terminal interrupt needs a user fetch before it can dismiss a permission", async (t) => {
  const c = await tmuxCard("tmux-interrupt");
  const held = await holdTestPermission(t, c.id, c.sessionId);
  const res = await fetch(base + "/sessions/" + c.id + "/stream/interrupt", {
    method: "POST",
  });
  assert.equal(res.status, 403);
  assert.deepEqual(held.replies, []);
});

void test("force refuses a missing turn and ignores a replaced or ended session", async () => {
  const c = await tmuxCard("force-target");
  const route = `${c.stream}/interrupt`;
  const input = { sessionId: c.sessionId, force: true };
  assert.equal((await call(route, "POST", input)).status, 400);
  const stale = { ...input, runId: "old" };
  await store.setSessionRuntime(c.id, c.sessionId, "stream");
  await store.detachSessionTerminal(c.id, c.sessionId);
  assert.deepEqual((await call(route, "POST", stale)).body, {
    stopped: false,
    restoreText: null,
  });
  await switchToSibling(c.id);
  assert.equal((await call(route, "POST", stale)).status, 200);
});

void test("the first input after terminal force stop resumes the saved conversation", async (t) => {
  const { resumeTools } =
    await import("../services/orchestration/resume-session.js");
  const { pauseTools } =
    await import("../services/orchestration/pause-card.js");
  const { sessionTools } =
    await import("../services/orchestration/session-input.js");
  t.mock.method(pauseTools, "panePids", () => Promise.resolve(new Map()));
  const c = await tmuxCard("force-resume");
  const name = "dsp-force-resume";
  const runId = "2026-01-02T00:00:00.000Z";
  await store.setClaudeSessionId(c.id, c.sessionId, "saved");
  await store.setTurnStarted(c.id, c.sessionId, runId);
  fake.reset({ [`pane.${name}`]: BUSY_PANE });
  const stopped = await call(c.stream + "/interrupt", "POST", {
    force: true,
    sessionId: c.sessionId,
    runId,
  });
  assert.deepEqual(stopped.body, { stopped: true, restoreText: null });
  assert.equal(store.getCard(c.id)?.sessions?.[0].state, "released");
  t.mock.method(resumeTools, "memoryCheck", () => ({ ok: true }));
  t.mock.method(resumeTools, "runClaude", () => Promise.resolve("no-session"));
  const resume = t.mock.method(resumeTools, "resumeSession", () => {
    assert.equal(store.getCard(c.id)?.claudeSessionId, "saved");
    fs.writeFileSync(path.join(fake.state, `pane.${name}`), IDLE_PANE);
    return store.resumeSession(
      c.id,
      { session: name, preserveStatus: true },
      c.sessionId,
    );
  });
  const confirm: typeof sessionTools.send = (_card, session, text) => {
    assert.equal(session.id, c.sessionId);
    assert.equal(session.claudeSessionId, "saved");
    assert.equal(text, "Continue");
    return Promise.resolve("confirmed");
  };
  const send = t.mock.method(sessionTools, "send", confirm);
  const reply = await call(`/sessions/${c.id}/input`, "POST", {
    sessionId: c.sessionId,
    text: "Continue",
  });
  assert.deepEqual(reply.body, { result: "confirmed" });
  assert.deepEqual(resume.mock.calls[0].arguments, [c.id, "parked"]);
  assert.equal(send.mock.callCount(), 1);
});
