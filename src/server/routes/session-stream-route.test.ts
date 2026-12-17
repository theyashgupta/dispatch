import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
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
app.use("/api", express.json(), sessionStreamRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(async () => {
  server.close();
  await stopAllStreams();
  env.cleanup();
});

/** Call the API and return the status and parsed body. */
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

/** A card whose active session is a stream session running the fake with `turns`. */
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

void test("interrupt answers whether a turn was running", async () => {
  const c = await streamCard("route-interrupt", [[{ type: "wait" }]]);
  await c.state("working");
  const first = await call(`/sessions/${c.id}/stream/interrupt`);
  assert.deepEqual(first, { status: 200, body: { interrupted: true } });
  await c.state("idle");
  await waitFor(
    async () =>
      (await call(`/sessions/${c.id}/stream`, "GET")).body.turn === "idle",
    5_000,
    "turn idle",
  );
  const second = await call(`/sessions/${c.id}/stream/interrupt`);
  assert.deepEqual(second.body, { interrupted: false });
});

void test("an unknown card is 404 and a tmux card is 409", async () => {
  assert.equal(
    (await call(`/sessions/NO-SUCH-1/stream`, "GET")).body.error,
    "unknown-card",
  );
  const card = await store.createLocalCard(SBX, "tmux card", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-tmux-card",
    branch: "tmux-card",
  });
  const reply = await call(`/sessions/${card.id}/stream/interrupt`);
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "no-stream-session");
});
