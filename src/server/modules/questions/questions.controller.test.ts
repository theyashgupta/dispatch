import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Card } from "../../../shared/types.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";

const env = isolateEnv();
const express = (await import("express")).default;
const { setBoardRepository } = await import("../../store/board-repository.js");
const { registerHookToken } =
  await import("../../services/orchestration/hook-tokens.js");
const { questionsRouter } = await import("./questions.controller.js");
const { dropQuestions, questionOpen } = await import("./questions.service.js");

setBoardRepository(
  fakeBoardRepository({
    getCard: (id) =>
      ({
        id,
        activeSessionId: `${id}-session`,
        sessions: [{ id: `${id}-session`, tmuxSession: `dsp-${id}` }],
      }) as unknown as Card,
  }),
);
registerHookToken("token-a", "a", "a-session");
registerHookToken("token-b", "b", "b-session");

const app = express();
app.use("/api", express.json(), questionsRouter);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/hook/question`;
afterEach(() => {
  dropQuestions("a-session");
  dropQuestions("b-session");
});
after(() => {
  server.close();
  env.cleanup();
});

const BODY = {
  tool_name: "AskUserQuestion",
  tool_use_id: "toolu_1",
  tool_input: { questions: [{ question: "Which?" }] },
};

const post = (body: unknown, token?: string) =>
  fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token === undefined ? {} : { "x-dispatch-token": token }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });

void test("a missing or unknown token is 401 before the body is checked", async () => {
  for (const token of [undefined, "", "nope"]) {
    assert.equal((await post({}, token)).status, 401);
  }
});

void test("a body that breaks a rule is 400 with a fixed code", async () => {
  const reply = await post({ ...BODY, tool_name: "Bash" }, "token-a");
  assert.equal(reply.status, 400);
  assert.deepEqual(await reply.json(), { error: "invalid-tool-name" });
});

void test("the token names the session, and the ids of the body change nothing", async () => {
  const pending = post(
    { ...BODY, cardId: "b", session_id: "b-session", sessionId: "b-session" },
    "token-a",
  );
  while (!questionOpen("a-session")) await new Promise(setImmediate);
  assert.equal(questionOpen("b-session"), false);
  dropQuestions("a-session");
  assert.equal((await pending).status, 204);
});

void test("a subagent question is answered at once with 204", async () => {
  const reply = await post({ ...BODY, agent_id: "agent-1" }, "token-a");
  assert.equal(reply.status, 204);
  assert.equal(questionOpen("a-session"), false);
});

void test("nothing of a question reaches the log", async (t) => {
  const lines: unknown[] = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    t.mock.method(console, level, (...args: unknown[]) => lines.push(args));
  }
  await post(BODY, "nope");
  await post({ ...BODY, tool_input: "secret" }, "token-a");
  const pending = post(BODY, "token-a");
  while (!questionOpen("a-session")) await new Promise(setImmediate);
  dropQuestions("a-session");
  await pending;
  assert.deepEqual(lines, []);
});

void test("a permission requires a numeric hold header and ends silently on drop", async () => {
  const { permissionPost } =
    await import("../../test-support/held-question.js");
  const { permissionHeld } = await import("./questions.service.js");
  for (const id of ["", "other", "../1-2", "1-2"]) {
    const pending = fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-dispatch-token": "token-a",
        "x-dispatch-hold": id,
      },
      body: JSON.stringify(permissionPost),
      signal: AbortSignal.timeout(5000),
    });
    if (id === "1-2") {
      await waitFor(
        () => Promise.resolve(permissionHeld("a-session")),
        2000,
        "permission held",
      );
      dropQuestions("a-session");
      assert.equal((await pending).status, 204);
    } else assert.equal((await pending).status, 400);
  }
});

void test("a question hook cannot request a mode change", async () => {
  const reply = await post(
    {
      hook_event_name: "PermissionModeChanged",
      permissionMode: "skip",
      chatId: "a",
    },
    "token-a",
  );
  assert.equal(reply.status, 400);
  assert.equal(questionOpen("a-session"), false);
});
