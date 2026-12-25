import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../test-support/fixtures.js";
import type { BoardKey } from "../../shared/types.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const { setHooksRuntime } = await import("../shared/config/index.js");
const { registerHookToken } =
  await import("../services/orchestration/hook-tokens.js");
const { hooksRouter } = await import("./hooks.route.js");
const { httpErrorHandler } = await import("../shared/http/index.js");
const express = (await import("express")).default;

setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
const created = await store.createLocalCard(
  DEFAULT_BOARD_KEY,
  "hooks-route",
  "",
);
await store.completeStart(created.id, undefined, {
  workspacePath: "/tmp/ws-hooks-route",
  tmuxSession: "dsp-hooks-route-none",
  branch: "hooks-route",
});
const card = store.getCard(created.id)!;
const sessionId = card.activeSessionId!;
const TOKEN = "hooks-route-token-0123456789";
registerHookToken(TOKEN, card.id, sessionId);

const ACME = parseBoardKey("ACME") as BoardKey;
await store.createBoard({
  key: ACME,
  name: "Acme",
  workspaceRoot: "/tmp/acme-sessions",
  repositories: [],
  linearTeamKeys: [],
});
const acmeCreated = await store.createLocalCard(ACME, "hooks-acme", "");
await store.completeStart(acmeCreated.id, undefined, {
  workspacePath: "/tmp/acme-sessions/ACME-1",
  tmuxSession: "dsp-hooks-acme-none",
  branch: "ACME-1",
});
const acmeCard = store.getCard(acmeCreated.id)!;
const ACME_TOKEN = "hooks-acme-token-0123456789";
registerHookToken(ACME_TOKEN, acmeCard.id, acmeCard.activeSessionId!);

const app = express();
app.use("/api", express.json(), hooksRouter);
app.use(httpErrorHandler);
const server = await new Promise<import("node:http").Server>((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/hook/claude`;
after(() => {
  server.close();
  env.cleanup();
});

function post(token: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-dispatch-token": token },
    body: JSON.stringify(body),
  });
}

test("valid token with extra body keys answers 204 empty and applies the event", async () => {
  assert.equal(store.getCard(card.id)!.claudeSessionId, undefined);

  const res = await post(TOKEN, {
    hook_event_name: "UserPromptSubmit",
    session_id: "conv-a",
    prompt: "hi",
    transcript_path: "/t",
    nested: { a: [1, 2] },
  });

  assert.equal(res.status, 204);
  assert.equal(await res.text(), "");
  const after = store.getCard(card.id)!;
  assert.equal(after.claudeSessionId, "conv-a");
  assert.deepEqual(
    after
      .sessions!.find((s) => s.id === sessionId)!
      .claudeSessions!.map((n) => n.id),
    ["conv-a"],
  );
});

test("unknown token answers 401 invalid hook token", async () => {
  const res = await post("no-such-token", { extra: 1 });

  assert.equal(res.status, 401);
  assert.equal(await res.text(), '{"error":"invalid hook token"}');
});

test("a hook call for a card on a second board updates that card", async () => {
  assert.equal(acmeCard.boardKey, ACME);
  assert.equal(store.getCard(acmeCard.id)!.claudeSessionId, undefined);

  const res = await post(ACME_TOKEN, {
    hook_event_name: "UserPromptSubmit",
    session_id: "conv-acme",
    prompt: "hi",
  });

  assert.equal(res.status, 204);
  assert.equal(store.getCard(acmeCard.id)!.claudeSessionId, "conv-acme");
  assert.equal(store.getCard(card.id)!.claudeSessionId, "conv-a");
});

const DONE_MESSAGE = "work finished\nDISPATCH_STATUS: DONE - shipped";

test("a Stop hook with a wrong token, or with the token of another board's card, never moves an ACME card", async () => {
  assert.equal(store.getCard(acmeCard.id)!.column, "in_progress");
  const claimed = {
    hook_event_name: "Stop",
    last_assistant_message: DONE_MESSAGE,
    session_id: acmeCard.activeSessionId,
    card_id: acmeCard.id,
  };

  const wrong = await post("not-the-acme-token", claimed);
  assert.equal(wrong.status, 401);
  assert.equal(await wrong.text(), '{"error":"invalid hook token"}');
  assert.equal(store.getCard(acmeCard.id)!.column, "in_progress");

  const local = await post(TOKEN, claimed);
  assert.equal(local.status, 204);
  assert.equal(store.getCard(card.id)!.column, "agent_done");
  assert.equal(store.getCard(acmeCard.id)!.column, "in_progress");
});

test("a Stop hook with the token of an ACME card moves that card and no card of LOCAL", async () => {
  const localColumn = store.getCard(card.id)!.column;
  const res = await post(ACME_TOKEN, {
    hook_event_name: "Stop",
    last_assistant_message: DONE_MESSAGE,
  });

  assert.equal(res.status, 204);
  const moved = store.getCard(acmeCard.id)!;
  assert.equal(moved.column, "agent_done");
  assert.equal(moved.boardKey, ACME);
  assert.equal(store.getCard(card.id)!.column, localColumn);
});

test("UserPromptSubmit, Stop and StopFailure posts reach the turn state with the error field", async () => {
  const { recordedTurnState } =
    await import("../services/orchestration/session-turn.js");
  await post(TOKEN, { hook_event_name: "UserPromptSubmit" });
  assert.equal(recordedTurnState(card.id, sessionId), "busy");
  await post(TOKEN, { hook_event_name: "Stop", last_assistant_message: "ok" });
  assert.equal(recordedTurnState(card.id, sessionId), "idle");
  const res = await post(TOKEN, {
    hook_event_name: "StopFailure",
    error: "rate_limit",
  });
  assert.equal(res.status, 204);
  assert.equal(recordedTurnState(card.id, sessionId), "limit");
});

test("a valid transcript_path passes the route schema and lands on the session", async () => {
  const transcript = "/Users/someone/.claude/projects/-tmp-ws/conv-t.jsonl";
  const res = await post(TOKEN, {
    hook_event_name: "Unknown",
    transcript_path: transcript,
  });

  assert.equal(res.status, 204);
  assert.equal(
    store.getCard(card.id)!.sessions!.find((s) => s.id === sessionId)!
      .transcriptPath,
    transcript,
  );
});

test("a SessionStart body with source reaches the store and sets startedAt; a bad token changes no node", async () => {
  const nodesNow = () =>
    store.getCard(card.id)!.sessions!.find((s) => s.id === sessionId)!
      .claudeSessions!;
  const before = JSON.stringify(nodesNow());

  const denied = await post("no-such-token", {
    hook_event_name: "SessionStart",
    session_id: "conv-denied",
    source: "resume",
  });
  assert.equal(denied.status, 401);
  assert.equal(JSON.stringify(nodesNow()), before);

  const res = await post(TOKEN, {
    hook_event_name: "SessionStart",
    session_id: "conv-started",
    source: "resume",
  });
  assert.equal(res.status, 204);
  const started = nodesNow().find((n) => n.id === "conv-started");
  assert.ok(started?.startedAt);
  assert.equal(store.getCard(card.id)!.claudeSessionId, "conv-started");
  assert.equal(
    nodesNow().some((n) => n.id === "conv-denied"),
    false,
  );
});

test("a non-string or oversized source never fails the route", async () => {
  const res = await post(TOKEN, {
    hook_event_name: "SessionStart",
    session_id: "conv-odd-source",
    source: { a: 1 },
  });
  assert.equal(res.status, 204);
  const long = await post(TOKEN, {
    hook_event_name: "SessionStart",
    session_id: "conv-long-source",
    source: "x".repeat(100),
  });
  assert.equal(long.status, 204);
});

test("the pending lists pass the route: an empty pair starts the idle check, a long or malformed list does not", async () => {
  const { fakeSessionList, idleCheckSettled } =
    await import("../test-support/in-progress-rule.js");
  const stop = fakeSessionList();
  try {
    const tasks = Array.from({ length: 500 }, (_, i) => ({
      id: `t${i}`,
      type: "shell",
      description: "x".repeat(100),
      command: "invented-secret",
    }));
    const columnAfter = async (lists: Record<string, unknown>) => {
      await post(TOKEN, { hook_event_name: "UserPromptSubmit", prompt: "go" });
      const res = await post(TOKEN, {
        hook_event_name: "Stop",
        session_id: "conv-lists",
        prompt_id: "p-1",
        stop_hook_active: false,
        last_assistant_message: "Text.",
        ...lists,
      });
      assert.equal(res.status, 204);
      await idleCheckSettled();
      return store.getCard(card.id)!.column;
    };
    const none = { background_tasks: [], session_crons: [] };
    assert.equal(
      await columnAfter({ ...none, background_tasks: tasks }),
      "in_progress",
    );
    assert.equal(
      await columnAfter({ ...none, background_tasks: ["odd", 4] }),
      "in_progress",
    );
    assert.equal(
      await columnAfter({ ...none, background_tasks: "odd" }),
      "in_progress",
    );
    assert.equal(await columnAfter({ background_tasks: [] }), "in_progress");
    assert.equal(await columnAfter(none), "needs_input");
  } finally {
    stop();
  }
});

test("POST /hook/claude authenticates each event before applying its body", async () => {
  const bodies = [
    { hook_event_name: "SessionStart" },
    { hook_event_name: "UserPromptSubmit", prompt: "go" },
    { hook_event_name: "PreToolUse", tool_name: "Read" },
    { hook_event_name: "PostToolUse", tool_name: "Read" },
    {
      hook_event_name: "PreToolUse",
      tool_name: "AskUserQuestion",
      tool_use_id: "t",
    },
    {
      hook_event_name: "PostToolUseFailure",
      tool_name: "AskUserQuestion",
      tool_use_id: "t",
      error: "closed",
    },
    { hook_event_name: "SubagentStop", agent_id: "agent-1" },
    { hook_event_name: "Stop", last_assistant_message: "done" },
    {},
  ];
  for (const [i, event] of bodies.entries()) {
    const body = { ...event, session_id: "conv-hook-" + i };
    const before = store.getCard(card.id)?.claudeSessionId;
    const rejected = await post("wrong", body);
    assert.deepEqual(
      [
        rejected.status,
        await rejected.json(),
        store.getCard(card.id)?.claudeSessionId,
      ],
      [401, { error: "invalid hook token" }, before],
    );
    const accepted = await post(TOKEN, body);
    assert.deepEqual(
      [
        accepted.status,
        await accepted.text(),
        store.getCard(card.id)?.claudeSessionId,
      ],
      [204, "", body.session_id],
    );
  }
});

test("a wrong token rejects a valid prompt with 401 and leaves the card unchanged", async () => {
  const before = structuredClone(store.getCard(card.id));
  const res = await post("wrong", {
    hook_event_name: "UserPromptSubmit",
    session_id: "conv-rejected",
    prompt: "go",
  });
  assert.equal(res.status, 401);
  assert.deepEqual(store.getCard(card.id), before);
});

test("Stop without last_assistant_message answers 204 and ends the turn", async () => {
  const { recordedTurnState } =
    await import("../services/orchestration/session-turn.js");
  await post(TOKEN, { hook_event_name: "UserPromptSubmit", prompt: "go" });
  assert.equal(recordedTurnState(card.id, sessionId), "busy");
  const res = await post(TOKEN, { hook_event_name: "Stop" });
  assert.equal(res.status, 204);
  assert.equal(recordedTurnState(card.id, sessionId), "idle");
});

test("an array body answers 204 without applying its nested event", async () => {
  const before = store.getCard(card.id)?.claudeSessionId;
  const res = await post(TOKEN, [
    { hook_event_name: "SessionStart", session_id: "conv-nested" },
  ]);
  assert.equal(res.status, 204);
  assert.equal(store.getCard(card.id)?.claudeSessionId, before);
});

test("a hook cannot select the permission mode of a chat named in its body", async () => {
  const at = new Date().toISOString();
  await store.putChat({
    id: card.id,
    title: "chat",
    state: "idle",
    turnLost: false,
    scratch: false,
    folder: env.root,
    permissionMode: "ask",
    createdAt: at,
    updatedAt: at,
    lastMessageAt: at,
    cost: 0,
  });
  const reply = await post(TOKEN, {
    hook_event_name: "PermissionModeChanged",
    chatId: card.id,
    permissionMode: "skip",
  });
  assert.equal(reply.status, 204);
  assert.equal(store.getChat(card.id)?.permissionMode, "ask");
});
