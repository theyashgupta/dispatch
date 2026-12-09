import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import { installFakeTmux, BUSY_PANE } from "../test-support/fake-tmux.js";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { sessionTerminalRouter } = await import("./session-terminal.route.js");
const { streamTools } = await import("../services/orchestration/cleanup.js");
const { streamTerminalTools } =
  await import("../services/orchestration/stream-terminal.js");
const { setHooksRuntime } = await import("../services/infra/config-holder.js");
const { recordTurnEvent } =
  await import("../services/orchestration/session-turn.js");
await store.load();
setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });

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

const send = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(`${base}${url}`, {
    method,
    ...(body === undefined
      ? {}
      : {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const text = await res.text();
  return {
    status: res.status,
    body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>),
  };
};

/** A card whose active session runs Claude in tmux pane `dsp-<title>`. */
async function terminalCard(title: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  recordTurnEvent(created.id, sessionId, "Stop", undefined);
  await store.setClaudeSessionId(created.id, sessionId, `conv-${title}`);
  return created.id;
}

void test("POST move-to-chat moves an idle terminal session, queues a busy one, and names each refusal", async () => {
  const idle = await terminalCard("rmove");
  assert.equal(
    (await send("POST", `/sessions/${idle}/move-to-chat`)).status,
    204,
  );
  assert.equal(store.getCard(idle)!.tmuxSession, undefined);
  assert.deepEqual(await send("POST", `/sessions/${idle}/move-to-chat`), {
    status: 409,
    body: { error: "move-not-terminal" },
  });

  const busy = await terminalCard("rbusy");
  fs.writeFileSync(path.join(fake.state, "pane.dsp-rbusy"), BUSY_PANE);
  assert.deepEqual(await send("POST", `/sessions/${busy}/move-to-chat`, {}), {
    status: 409,
    body: { error: "move-turn-running" },
  });
  assert.deepEqual(
    await send("POST", `/sessions/${busy}/move-to-chat`, { whenIdle: true }),
    { status: 202, body: { queued: true } },
  );
  assert.equal(
    (await send("POST", `/sessions/${busy}/move-to-chat`, { whenIdle: 1 }))
      .status,
    400,
  );
  assert.equal(
    (await send("POST", "/sessions/LOCAL-none/move-to-chat")).status,
    404,
  );
});

void test("the board chat-moves list and move answer with the listed cards only", async () => {
  const a = await terminalCard("rlista");
  const listed = await send("GET", `/boards/${DEFAULT_BOARD_KEY}/chat-moves`);
  assert.equal(listed.status, 200);
  const sessions = listed.body.sessions as { cardId: string; title: string }[];
  assert.ok(sessions.some((s) => s.cardId === a && s.title === "rlista"));

  const moved = await send("POST", `/boards/${DEFAULT_BOARD_KEY}/chat-moves`, {
    cardIds: [a, "LOCAL-none"],
  });
  assert.deepEqual(moved, {
    status: 200,
    body: {
      moved: [a],
      refused: [{ cardId: "LOCAL-none", error: "unknown-card" }],
    },
  });
  assert.equal(
    (await send("POST", `/boards/${DEFAULT_BOARD_KEY}/chat-moves`, {})).status,
    400,
  );
  assert.equal((await send("GET", "/boards/bad key!/chat-moves")).status, 400);
  assert.equal((await send("GET", "/boards/ZZZ/chat-moves")).status, 404);
  assert.equal(
    (await send("POST", "/boards/ZZZ/chat-moves", { cardIds: [a] })).status,
    404,
  );
});
