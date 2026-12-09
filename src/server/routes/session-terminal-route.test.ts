import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { sessionTerminalRouter } = await import("./session-terminal.route.js");
const { streamTools } = await import("../services/orchestration/cleanup.js");
const { streamTerminalTools } =
  await import("../services/orchestration/stream-terminal.js");
await store.load();

streamTools.busy = () => false;
streamTools.stop = () => Promise.resolve();
Object.assign(streamTerminalTools, {
  account: () =>
    Promise.resolve({ id: "default", configDir: env.root, external: true }),
  launch: () => Promise.resolve(true),
  ensure: () => Promise.resolve(),
  kill: () => Promise.resolve(),
});

const app = express();
app.use("/api", express.json(), sessionTerminalRouter);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;
after(() => {
  server.close();
  env.cleanup();
});

const call = async (method: string, cardId: string) => {
  const res = await fetch(`${base}/sessions/${cardId}/stream/terminal`, {
    method,
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>),
  };
};

void test("POST forks a chat card into a terminal and DELETE returns it to the chat", async () => {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "chat", "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: undefined,
    branch: "chat",
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  await store.setClaudeSessionId(created.id, sessionId, "conv-1");

  assert.equal((await call("POST", created.id)).status, 204);
  assert.equal(store.getCard(created.id)!.tmuxSession, "dsp-chat");
  assert.equal((await call("POST", created.id)).status, 409);
  assert.equal((await call("DELETE", created.id)).status, 204);
  assert.equal(store.getCard(created.id)!.tmuxSession, undefined);
  assert.equal((await call("DELETE", created.id)).status, 409);
});

void test("an unknown card answers 404 and an over-long id answers 400", async () => {
  assert.equal((await call("POST", "LOCAL-none")).status, 404);
  assert.equal((await call("DELETE", "x".repeat(500))).status, 400);
});
