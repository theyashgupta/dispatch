import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { StreamStatus } from "../../../shared/stream-session.js";
import type { Card, Session } from "../../../shared/types.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { fakeBoardRepository } from "../../test-support/fake-board-repository.js";
import type { QuestionHookReply } from "./dto/index.js";

const env = isolateEnv();
const { setBoardRepository } = await import("../../store/board-repository.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { registerHookToken, unregisterHookToken } =
  await import("../../services/orchestration/hook-tokens.js");
const {
  answerQuestion,
  dropQuestions,
  holdQuestion,
  questionOpen,
  releaseQuestion,
  withHeldQuestions,
} = await import("./questions.service.js");
test.after(() => env.cleanup());

const S = "s1";
const FROM = { cardId: "c1", sessionId: S };
const ID = "hook:t1";
const INPUT = {
  questions: [
    { question: "Which?", options: [{ label: "A" }, { label: "B" }] },
  ],
  metadata: { kept: true },
};
const IDLE: StreamStatus = {
  alive: true,
  turn: "idle",
  queued: 0,
  requests: [],
  terminal: true,
  notice: null,
  unsent: null,
};

let session: Partial<Session>;
let activeSessionId: string;
let flips: string[];

beforeEach(() => {
  session = { id: S, tmuxSession: "dsp-1" };
  activeSessionId = S;
  flips = [];
  setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });
  setBoardRepository(
    fakeBoardRepository({
      getCard: (id) =>
        id === "c1"
          ? ({ id, activeSessionId, sessions: [session] } as unknown as Card)
          : undefined,
      flipBack: (id, sessionId) => {
        flips.push(`${id}/${sessionId}`);
        return Promise.resolve(true);
      },
      clearNotice: () => Promise.resolve(),
      clearLastMarker: () => Promise.resolve(),
    }),
  );
});
afterEach(() => dropQuestions(S));

/** Post one question and collect what the script would get. */
function post(over: Record<string, unknown> = {}) {
  const replies: (QuestionHookReply | null)[] = [];
  const close = holdQuestion(
    FROM,
    {
      tool_name: "AskUserQuestion",
      tool_use_id: "t1",
      tool_input: INPUT,
      ...over,
    },
    (reply) => replies.push(reply),
  );
  return { replies, close };
}
const requestIds = () => withHeldQuestions(S, IDLE).requests.map((r) => r.id);

void test("a held question is a question request and a running turn", () => {
  const { replies } = post();
  const status = withHeldQuestions(S, IDLE);
  const [request] = status.requests;
  assert.equal(status.turn, "running");
  assert.equal(status.terminal, true);
  assert.equal(request?.id, ID);
  assert.equal(request?.kind, "question");
  assert.equal(request?.toolUseId, "t1");
  assert.equal(request?.canAllowSession, false);
  assert.equal(request?.questions?.[0]?.question, "Which?");
  assert.deepEqual(replies, []);
  assert.equal(withHeldQuestions("other", IDLE), IDLE);
});

void test("an answer allows the call with the stored input and the known questions only, and moves the card", async () => {
  const { replies } = post();
  await answerQuestion(S, ID, {
    choice: "answer",
    answers: { "Which?": "B", "Not asked": "x" },
  });
  assert.deepEqual(replies, [
    {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        updatedInput: { ...INPUT, answers: { "Which?": "B" } },
      },
    },
  ]);
  assert.equal(questionOpen(S), false);
  assert.deepEqual(flips, ["c1/s1"]);
});

void test("a deny gives the reason to Claude", async () => {
  const { replies } = post();
  await answerQuestion(S, ID, { choice: "deny", message: "Use your judgment" });
  assert.deepEqual(replies, [
    {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: "Use your judgment",
      },
    },
  ]);
});

void test("a permission choice or an answer to no known question is refused and the hold stays", async () => {
  const { replies } = post();
  for (const bad of [
    { choice: "allow_once" },
    { choice: "allow_session" },
    { choice: "answer", answers: { other: "x" } },
  ] as const) {
    await assert.rejects(answerQuestion(S, ID, bad), /invalid-answer/);
  }
  assert.deepEqual(replies, []);
  assert.equal(questionOpen(S), true);
  assert.deepEqual(flips, []);
});

void test("a release answers the script with nothing and leaves the card where it is", () => {
  const { replies } = post();
  releaseQuestion(S, ID);
  assert.deepEqual(replies, [null]);
  assert.equal(questionOpen(S), false);
  assert.deepEqual(flips, []);
  assert.throws(() => releaseQuestion(S, ID), /unknown-request/);
});

void test("the newest connection of one tool call wins and the late close of the older one changes nothing", async () => {
  const first = post();
  const second = post();
  assert.deepEqual(requestIds(), [ID]);
  assert.deepEqual(first.replies, [null]);
  first.close();
  assert.equal(questionOpen(S), true);
  await answerQuestion(S, ID, { choice: "deny" });
  assert.equal(second.replies.length, 1);
  assert.notEqual(second.replies[0], null);
});

void test("two questions of one session are two requests and the card moves after the last", async () => {
  post();
  post({ tool_use_id: "t2" });
  assert.deepEqual(requestIds(), [ID, "hook:t2"]);
  await answerQuestion(S, ID, { choice: "deny" });
  assert.deepEqual(flips, []);
  await answerQuestion(S, "hook:t2", { choice: "deny" });
  assert.deepEqual(flips, ["c1/s1"]);
});

void test("a session holds 16 questions at most, and a repost of a held one still replaces it", () => {
  for (let i = 1; i <= 16; i += 1) post({ tool_use_id: `t${i}` });
  const extra = post({ tool_use_id: "t17" });
  assert.deepEqual(extra.replies, [null]);
  assert.equal(requestIds().length, 16);
  assert.equal(requestIds().includes("hook:t17"), false);
  const again = post({ tool_use_id: "t16" });
  assert.deepEqual(again.replies, []);
  assert.equal(requestIds().length, 16);
});

void test("a closed connection ends the hold", () => {
  const { close } = post();
  close();
  assert.equal(questionOpen(S), false);
});

void test("a dropped or replaced token ends the hold of its session only", () => {
  registerHookToken("old", "c1", S);
  const first = post();
  unregisterHookToken("unknown");
  assert.equal(questionOpen(S), true);
  registerHookToken("new", "c1", S, "old");
  assert.deepEqual(first.replies, [null]);
  const second = post();
  unregisterHookToken("new");
  assert.deepEqual(second.replies, [null]);
  assert.equal(questionOpen(S), false);
});

void test("a question the chat cannot show is not held", () => {
  const refused = (over: Record<string, unknown> = {}) => {
    assert.deepEqual(post(over).replies, [null]);
    assert.equal(questionOpen(S), false);
  };
  refused({ agent_id: "agent-1" });
  activeSessionId = "another";
  refused();
  activeSessionId = S;
  session = { id: S, runtime: "stream" };
  refused();
  session = { id: S, tmuxSession: "dsp-1" };
  setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
  refused();
});

void test("a stream session whose conversation is open in a terminal is held", () => {
  session = { id: S, runtime: "stream", tmuxSession: "dsp-1" };
  post();
  assert.equal(questionOpen(S), true);
});
