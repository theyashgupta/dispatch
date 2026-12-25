import assert from "node:assert/strict";
import { test } from "node:test";
import {
  STREAM_DENY_MESSAGE_MAX,
  TURN_LOST_NOTICE,
  type StreamRequest,
} from "./stream-session.js";
import {
  denyAnswer,
  visibleText,
  moveRefusalCopy,
  moveToChatAvailable,
  openQuestion,
  queuedHint,
  questionAnswer,
  streamActionFailureCopy,
  streamNotice,
  streamPollEnabled,
  TERMINAL_FINISHED_REASON,
  TERMINAL_STREAM_REASON,
  terminalAction,
  terminalAsks,
  terminalQuestion,
  terminalTabDisabledReason,
} from "./stream-chat.js";
import type { ChatEvent } from "./transcript-events.js";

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
  assert.match(
    streamNotice(
      { stateReason: "turn_lost" },
      { notice: null, agentLabel: "Codex" },
    ) ?? "",
    /while Codex was working/,
  );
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
    /answered in another tab or in the terminal/,
  );
  assert.match(
    streamActionFailureCopy({ status: 403, error: "answer-needs-user" }),
    /button/,
  );
  assert.match(streamActionFailureCopy({ status: 409, error: "busy" }), /busy/);
  assert.match(
    streamActionFailureCopy({ status: 409, error: "invalid-answer" }),
    /option is unavailable/,
  );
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

const ASKS = { ...TMUX, column: "needs_input" } as const;
const PAUSED = { at: "t", by: "user", sessionId: "s", pids: [] } as const;
const ITEMS = [
  { question: "Pick a color", options: ["Red", "Blue"], multiSelect: false },
];
const DONE = { text: "", isError: false, truncated: false };

function asked(id: string, seq: number, over: object = {}): ChatEvent {
  return {
    id,
    seq,
    type: "tool",
    name: "AskUserQuestion",
    summary: "Question",
    detail: { kind: "question", questions: ITEMS },
    ...over,
  };
}

const HELD: StreamRequest = {
  ...REQUEST,
  id: "hook:t1",
  kind: "question",
  toolName: "AskUserQuestion",
  questions: ITEMS,
  toolUseId: "t1",
};

test("a terminal card asks when its column or its session state is needs input", () => {
  assert.equal(terminalAsks(ASKS), true);
  assert.equal(terminalAsks({ ...ASKS, state: "working" }), true);
  assert.equal(terminalAsks({ ...ASKS, state: "permission_prompt" }), true);
  assert.equal(
    terminalAsks({ ...TMUX, column: "in_progress", state: "needs_input" }),
    true,
  );
  assert.equal(
    terminalAsks({ ...TMUX, column: "in_progress", state: "working" }),
    false,
  );
  for (const over of [
    { state: "shell_prompt" as const },
    { sessionLost: true },
    { tmuxSession: undefined },
    { paused: { ...PAUSED, pids: [] } },
    STREAM,
  ]) {
    assert.equal(terminalAsks({ ...ASKS, ...over }), false);
  }
});

test("the status of a terminal card polls only at needs input in a chat shown on a visible page", () => {
  assert.equal(streamPollEnabled(ASKS, true, true), true);
  assert.equal(streamPollEnabled(ASKS, false, true), false);
  assert.equal(streamPollEnabled(ASKS, true, false), false);
  for (const state of ["working", "idle", "permission_prompt"] as const) {
    assert.equal(
      streamPollEnabled({ ...TMUX, column: "in_progress", state }, true, true),
      false,
    );
  }
});

test("the open question is the newest question with no result and no later message", () => {
  assert.equal(openQuestion([]), null);
  assert.equal(openQuestion([asked("t1", 1)])?.id, "t1");
  assert.equal(
    openQuestion([asked("t1", 1), asked("t2", 2, { result: DONE })]),
    null,
  );
  assert.equal(
    openQuestion([asked("t1", 1, { result: DONE }), asked("t2", 2)])?.id,
    "t2",
  );
  assert.equal(
    openQuestion([
      asked("t1", 1),
      { id: "u", seq: 2, type: "user", text: "go on" },
    ]),
    null,
  );
});

test("only the front request controls whether the terminal must take the answer", () => {
  const terminal: StreamRequest = {
    ...REQUEST,
    kind: "permission",
    options: [],
  };
  for (const requests of [
    [HELD, terminal],
    [terminal, HELD],
  ]) {
    assert.deepEqual(
      terminalQuestion({
        events: [],
        requests,
        polled: true,
        answeredId: null,
      }),
      { mode: requests[0] === terminal ? "terminal" : "held", requests },
    );
  }
});

test("a terminal question is live while held, else read only once a poll answered", () => {
  const events = [asked("t1", 1, { at: "t" })];
  const base = { events, requests: undefined, polled: false, answeredId: null };
  assert.deepEqual(terminalQuestion(base), { mode: "checking" });
  assert.deepEqual(terminalQuestion({ ...base, requests: [] }), {
    mode: "checking",
  });
  assert.deepEqual(terminalQuestion({ ...base, requests: [HELD] }), {
    mode: "held",
    requests: [HELD],
  });
  assert.deepEqual(
    terminalQuestion({ ...base, events: [], requests: [HELD] }),
    { mode: "held", requests: [HELD] },
  );
  const open = terminalQuestion({ ...base, requests: [], polled: true });
  assert.equal(open?.mode, "terminal");
  const request = open?.mode === "terminal" ? open.requests[0] : undefined;
  assert.equal(request?.id, "hook:t1");
  assert.equal(request?.toolUseId, "t1");
  assert.deepEqual(request?.questions, ITEMS);
});

test("an answered question shows no panel again, and an old held request is dropped", () => {
  const polled = { requests: [], polled: true };
  assert.equal(
    terminalQuestion({
      ...polled,
      events: [asked("t1", 1)],
      answeredId: "hook:t1",
    }),
    null,
  );
  for (const request of [HELD, { ...HELD, toolUseId: undefined }]) {
    assert.equal(
      terminalQuestion({
        events: [asked("t1", 1, { result: DONE })],
        requests: [request],
        polled: true,
        answeredId: null,
      }),
      null,
    );
  }
  assert.equal(
    terminalQuestion({ ...polled, events: [], answeredId: null }),
    null,
  );
});

test("move to chat hides while a question is open", () => {
  assert.equal(moveToChatAvailable(ASKS, true), false);
  assert.equal(moveToChatAvailable(ASKS, false), true);
});

test("visibleText exposes controls and bidi marks but keeps tabs and line breaks", () => {
  assert.equal(
    visibleText("a\x1b\u202e\u0085\n\tb"),
    "a\\u{001B}\\u{202E}\\u{0085}\n\tb",
  );
  for (const code of [
    0, 13, 31, 127, 128, 159, 0x200e, 0x200f, 0x202a, 0x2066, 0x2069,
  ]) {
    assert.equal(
      visibleText(String.fromCharCode(code)),
      "\\u{" + code.toString(16).toUpperCase().padStart(4, "0") + "}",
    );
  }
});

test("visibleText exposes invisible formatting, separators and the full tag range", () => {
  const codes = [
    0x061c,
    0x200b,
    0x200c,
    0x200d,
    0x2060,
    0x2061,
    0x2062,
    0x2063,
    0x2064,
    0xfeff,
    0x2028,
    0x2029,
    ...Array.from({ length: 128 }, (_, i) => 0xe0000 + i),
  ];
  for (const code of codes) {
    assert.equal(
      visibleText(String.fromCodePoint(code)),
      "\\u{" + code.toString(16).toUpperCase().padStart(4, "0") + "}",
    );
  }
  assert.equal(visibleText("🍎\n\t"), "🍎\n\t");
});
