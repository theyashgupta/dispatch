import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Server } from "node:http";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const { doneStopTools } =
  await import("../services/orchestration/done-stop.js");
const express = (await import("express")).default;
const { cardsRouter } = await import("./cards.route.js");
const { httpErrorHandler } = await import("../shared/http/index.js");

await store.load();

const killed: string[] = [];
Object.assign(doneStopTools, {
  find: () => Promise.resolve([]),
  kill: (tmuxSession: string | undefined) => {
    killed.push(tmuxSession ?? "");
    return Promise.resolve();
  },
  terminate: () => Promise.resolve(),
});

const app = express();
app.use("/api", express.json(), cardsRouter);
app.use(httpErrorHandler);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;

after(() => {
  server.close();
  env.cleanup();
});

async function post(route: string, body?: unknown) {
  const res = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: (text === "" ? {} : JSON.parse(text)) as Record<string, unknown>,
  };
}

async function liveCard(title: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `${env.root}/${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  return created.id;
}

const sessionState = (id: string) => store.getCard(id)?.sessions?.[0].state;

void test("the stop route answers 409 for a card outside Done and leaves the session live", async () => {
  const id = await liveCard("route-running");
  const reply = await post(`/cards/${id}/stop-session`);
  assert.equal(reply.status, 409);
  assert.equal(store.getCard(id)?.tmuxSession, "dsp-route-running");
  assert.equal(sessionState(id), undefined);
});

void test("the stop route answers 409 for a Done card with no live session", async () => {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "bare", "");
  await store.moveCardManual(created.id, "done");
  const reply = await post(`/cards/${created.id}/stop-session`);
  assert.equal(reply.status, 409);
  assert.equal(reply.body.error, "card has no live session");
});

void test("the stop route answers 400 for an unknown card", async () => {
  assert.equal((await post("/cards/no-such-card/stop-session")).status, 400);
});

void test("the stop route stops a live Done card, answers 200 and keeps column and cleanup date", async () => {
  const id = await liveCard("route-done");
  await store.moveCardManual(id, "done");
  const dueAt = store.getCard(id)!.cleanupDueAt;
  assert.equal(typeof dueAt, "number");
  killed.length = 0;
  const reply = await post(`/cards/${id}/stop-session`);
  assert.deepEqual([reply.status, reply.body], [200, { stopped: true }]);
  assert.deepEqual(killed, ["dsp-route-done"]);
  const card = store.getCard(id)!;
  assert.equal(card.column, "done");
  assert.equal(card.cleanupDueAt, dueAt);
  assert.equal(card.tmuxSession, undefined);
  assert.equal(sessionState(id), "stopped");
});

void test("the move route reaches the stop when a card arrives in Done", async () => {
  const id = await liveCard("route-move");
  killed.length = 0;
  const reply = await post(`/cards/${id}/move`, { column: "done" });
  assert.equal(reply.status, 204);
  await waitFor(
    () => Promise.resolve(killed.length > 0),
    2000,
    "killed session",
  );
  assert.deepEqual(killed, ["dsp-route-move"]);
  assert.equal(sessionState(id), "stopped");
});

void test("the resume route accepts a stopped Done card and keeps its column and cleanup date", async () => {
  const id = await liveCard("route-restart");
  await store.moveCardManual(id, "done");
  const dueAt = store.getCard(id)!.cleanupDueAt;
  await post(`/cards/${id}/stop-session`);
  assert.equal(sessionState(id), "stopped");
  const reply = await post(`/cards/${id}/resume`);
  assert.deepEqual([reply.status, reply.body], [202, { resuming: true }]);
  await waitFor(
    () => Promise.resolve(!store.isStarting(id)),
    5000,
    "resume saga end",
  );
  const card = store.getCard(id)!;
  assert.equal(card.column, "done");
  assert.equal(card.cleanupDueAt, dueAt);
});
