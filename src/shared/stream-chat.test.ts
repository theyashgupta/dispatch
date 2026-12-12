import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STREAM_DENY_MESSAGE_MAX,
  TURN_LOST_NOTICE,
  type StreamRequest,
} from "./stream-session.js";
import {
  denyAnswer,
  moveRefusalCopy,
  moveToChatAvailable,
  queuedHint,
  questionAnswer,
  streamActionFailureCopy,
  streamNotice,
  streamPollEnabled,
  TERMINAL_FINISHED_REASON,
  TERMINAL_STREAM_REASON,
  terminalAction,
  terminalTabDisabledReason,
} from "./stream-chat.js";

const STREAM = { sessionRuntime: "stream" } as const;
const TMUX = { tmuxSession: "dsp-a" } as const;
const IDLE = { turn: "idle" as const, requests: [] };
const REQUEST: StreamRequest = {
  id: "r1",
  kind: "permission",
  toolName: "Bash",
  summary: "rm -rf build",
  input: "{}",
  canAllowSession: true,
  at: "t",
};

test("the status polls only for a live stream card whose chat shows on a visible page", () => {
  assert.equal(streamPollEnabled(STREAM, true, true), true);
  assert.equal(streamPollEnabled(STREAM, false, true), false);
  assert.equal(streamPollEnabled(STREAM, true, false), false);
  assert.equal(
    streamPollEnabled({ ...STREAM, sessionLost: true }, true, true),
    false,
  );
  assert.equal(streamPollEnabled(TMUX, true, true), false);
  assert.equal(streamPollEnabled({}, true, true), false);
});

test("the notice prefers the status notice, then the lost turn", () => {
  assert.equal(streamNotice({}, undefined), null);
  assert.equal(streamNotice({}, { notice: null }), null);
  assert.equal(
    streamNotice({ stateReason: "turn_lost" }, undefined),
    TURN_LOST_NOTICE,
  );
  assert.equal(
    streamNotice({ stateReason: "turn_lost" }, { notice: "Claude exited." }),
    "Claude exited.",
  );
  assert.equal(streamNotice({}, { notice: "" }), null);
});

test("the queued hint counts waiting messages", () => {
  assert.equal(queuedHint(0), null);
  assert.equal(queuedHint(1), "1 message queued for the next turn");
  assert.equal(queuedHint(3), "3 messages queued for the next turn");
});

test("continue shows for an idle stream card, back while the fork is open", () => {
  assert.equal(terminalAction(STREAM, IDLE), "continue");
  assert.equal(terminalAction(STREAM, undefined), null);
  assert.equal(terminalAction(STREAM, { turn: "running", requests: [] }), null);
  assert.equal(
    terminalAction(STREAM, { turn: "idle", requests: [REQUEST] }),
    null,
  );
  assert.equal(terminalAction({ ...STREAM, ...TMUX }, undefined), "back");
  assert.equal(terminalAction({ ...STREAM, sessionLost: true }, IDLE), null);
  assert.equal(
    terminalAction(
      { ...STREAM, paused: { at: "t", by: "user", sessionId: "s", pids: [] } },
      IDLE,
    ),
    null,
  );
  assert.equal(terminalAction(TMUX, IDLE), null);
});

test("the Terminal tab opens for a tmux card or an open fork only", () => {
  assert.equal(terminalTabDisabledReason(TMUX), null);
  assert.equal(terminalTabDisabledReason({ ...STREAM, ...TMUX }), null);
  assert.equal(terminalTabDisabledReason(STREAM), TERMINAL_STREAM_REASON);
  assert.equal(terminalTabDisabledReason({}), TERMINAL_FINISHED_REASON);
  assert.equal(
    terminalTabDisabledReason({ ...TMUX, sessionLost: true }),
    TERMINAL_FINISHED_REASON,
  );
  assert.equal(
    terminalTabDisabledReason({ ...STREAM, sessionLost: true }),
    TERMINAL_FINISHED_REASON,
  );
});

test("a decline carries the trimmed message only when one is given", () => {
  assert.deepEqual(denyAnswer("   "), { choice: "deny" });
  assert.deepEqual(denyAnswer(" use pnpm "), {
    choice: "deny",
    message: "use pnpm",
  });
  const long = denyAnswer("x".repeat(STREAM_DENY_MESSAGE_MAX + 5));
  assert.equal(
    long.choice === "deny" ? long.message?.length : 0,
    STREAM_DENY_MESSAGE_MAX,
  );
});

test("answers key by question text, join multi picks in option order and wait for every question", () => {
  const questions = [
    { question: "Which db?", options: ["pg", "sqlite"], multiSelect: false },
    {
      question: "Which checks?",
      options: ["lint", "test", "types"],
      multiSelect: true,
    },
  ];
  assert.equal(questionAnswer(questions, {}), null);
  assert.equal(questionAnswer(questions, { "Which db?": ["pg"] }), null);
  assert.equal(
    questionAnswer(questions, {
      "Which db?": ["pg"],
      "Which checks?": ["bogus"],
    }),
    null,
  );
  assert.deepEqual(
    questionAnswer(questions, {
      "Which db?": ["sqlite"],
      "Which checks?": ["types", "lint"],
    }),
    {
      choice: "answer",
      answers: { "Which db?": "sqlite", "Which checks?": "lint, types" },
    },
  );
  assert.deepEqual(
    questionAnswer(questions.slice(0, 1), { "Which db?": ["pg", "sqlite"] }),
    { choice: "answer", answers: { "Which db?": "pg" } },
  );
});

test("a typed answer replaces a single pick and joins the multi picks", () => {
  const questions = [
    { question: "Which db?", options: ["pg", "sqlite"], multiSelect: false },
    { question: "Which checks?", options: ["lint", "test"], multiSelect: true },
  ];
  assert.deepEqual(
    questionAnswer(
      questions,
      { "Which db?": ["pg"], "Which checks?": ["test"] },
      { "Which db?": "  mysql ", "Which checks?": "e2e" },
    ),
    {
      choice: "answer",
      answers: { "Which db?": "mysql", "Which checks?": "test, e2e" },
    },
  );
  assert.deepEqual(
    questionAnswer(questions, {}, { "Which db?": "x", "Which checks?": "y" }),
    { choice: "answer", answers: { "Which db?": "x", "Which checks?": "y" } },
  );
  assert.equal(
    questionAnswer(questions, {}, { "Which db?": "x", "Which checks?": " " }),
    null,
  );
});

test("each refused stream action has copy", () => {
  assert.match(
    streamActionFailureCopy({ status: 0, error: null }),
    /Couldn't reach Dispatch/,
  );
  assert.match(
    streamActionFailureCopy({ status: 404, error: "not-found" }),
    /no longer open/,
  );
  assert.match(streamActionFailureCopy({ status: 409, error: "busy" }), /busy/);
  assert.match(
    streamActionFailureCopy({ status: 500, error: null }),
    /didn't work/,
  );
});

test("move to chat shows only for a live terminal session that is not a stream session and not paused", () => {
  assert.equal(moveToChatAvailable(TMUX), true);
  assert.equal(moveToChatAvailable({ ...TMUX, ...STREAM }), false);
  assert.equal(moveToChatAvailable(STREAM), false);
  assert.equal(moveToChatAvailable({}), false);
  assert.equal(moveToChatAvailable({ ...TMUX, sessionLost: true }), false);
  assert.equal(
    moveToChatAvailable({
      ...TMUX,
      paused: { at: "t", reason: "usage-limit" } as never,
    }),
    false,
  );
  assert.equal(
    moveToChatAvailable({
      ...TMUX,
      activeSessionId: "s1",
      sessions: [{ id: "s1", runtime: "stream" } as never],
    }),
    false,
  );
});

test("a move refusal maps each code to its own sentence", () => {
  assert.equal(
    moveRefusalCopy({ status: 0, error: null }),
    "Couldn't reach Dispatch. Try again.",
  );
  assert.equal(
    moveRefusalCopy({ status: 409, error: "move-turn-running" }),
    "Claude is working. Move when this turn ends.",
  );
  assert.match(
    moveRefusalCopy({ status: 409, error: "move-turn-unconfirmed" }),
    /cannot tell that Claude is idle/,
  );
  assert.equal(
    moveRefusalCopy({ status: 409, error: "move-hooks-off" }),
    "Chat needs hooks. Turn them on in Settings.",
  );
  assert.equal(
    moveRefusalCopy({ status: 409, error: "move-loop-card" }),
    "Loop and group cards stay in the terminal.",
  );
  for (const code of [
    "move-turn-unknown",
    "move-no-conversation",
    "move-review-session",
    "move-not-terminal",
    "move-card-busy",
  ]) {
    assert.notEqual(
      moveRefusalCopy({ status: 409, error: code }),
      "That didn't work. Try again.",
    );
  }
  assert.equal(
    moveRefusalCopy({ status: 409, error: "toString" }),
    "That didn't work. Try again.",
  );
  assert.equal(
    moveRefusalCopy({ status: 500, error: null }),
    "That didn't work. Try again.",
  );
});
