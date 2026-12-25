import assert from "node:assert/strict";
import { test } from "node:test";
import { KEYLESS_STATES, MODE_CHARACTERS } from "./session-input-rules.js";
import {
  composerState,
  draftRefusal,
  FINISHED_REASON,
  KEYLESS_REASONS,
  MODE_TEXT_REASON,
  PAUSED_REASON,
  REQUEST_OPEN_REASON,
  sendFailureCopy,
  TERMINAL_FORK_REASON,
  TERMINAL_QUESTION_REASON,
} from "./composer-state.js";
import { BUILTIN_COMMANDS, TERMINAL_ONLY_REASON } from "./chat-commands.js";

const LIVE = { activeSessionId: "s1", tmuxSession: "dsp-a" } as const;
const PAUSE = { at: "t", by: "user" as const, sessionId: "s1", pids: [] };

test("a live working session enables the composer", () => {
  assert.deepEqual(composerState({ ...LIVE, state: "working" }), {
    enabled: true,
  });
  assert.deepEqual(composerState({ ...LIVE }), { enabled: true });
});

test("every keyless state except released disables the composer with its own reason", () => {
  for (const state of KEYLESS_STATES) {
    if (state === "released") continue;
    const result = composerState({ ...LIVE, state });
    assert.equal(result.enabled, false, state);
    if (result.enabled) continue;
    assert.equal(result.reason, KEYLESS_REASONS[state], state);
    assert.ok(result.reason.length > 0, state);
    assert.equal(result.permission, state === "permission_prompt", state);
  }
});

test("a paused card is refused before its state is read", () => {
  const result = composerState({ ...LIVE, state: "working", paused: PAUSE });
  assert.deepEqual(result, {
    enabled: false,
    reason: PAUSED_REASON,
    permission: false,
  });
});

test("a group member with a lost session must unwind before starting again", () => {
  assert.deepEqual(
    composerState({ ...LIVE, sessionLost: true, groupId: "g" }),
    {
      enabled: false,
      reason: "Unwind the group first.",
      permission: false,
    },
  );
});

test("no live session reads as finished, whatever state the card kept", () => {
  for (const card of [
    { activeSessionId: "s1", state: "permission_prompt" as const },
    { ...LIVE, sessionLost: true },
    { tmuxSession: "dsp-a" },
    { activeSessionId: "s1", paused: PAUSE },
  ]) {
    assert.deepEqual(composerState(card), {
      enabled: false,
      reason: FINISHED_REASON,
      permission: false,
    });
  }
});

test("a draft whose first non-space character is a mode character is refused", () => {
  for (const ch of MODE_CHARACTERS) {
    if (ch === "/") continue;
    assert.equal(draftRefusal(`  ${ch}compact`), MODE_TEXT_REASON, ch);
  }
  assert.equal(draftRefusal("fix the test / then push"), null);
  assert.equal(draftRefusal(""), null);
});

test("the mode character reason does not name slash commands", () => {
  assert.equal(
    MODE_TEXT_REASON,
    "! # & @ input works only in the Terminal tab",
  );
});

test("a slash draft is judged by the command list", () => {
  assert.equal(draftRefusal("/clear", BUILTIN_COMMANDS), null);
  assert.equal(draftRefusal("  /model opus", BUILTIN_COMMANDS), null);
  assert.equal(draftRefusal("/login", BUILTIN_COMMANDS), TERMINAL_ONLY_REASON);
  assert.equal(
    draftRefusal("/nosuch x", BUILTIN_COMMANDS),
    TERMINAL_ONLY_REASON,
  );
  assert.equal(draftRefusal("/clear", []), TERMINAL_ONLY_REASON);
  assert.equal(draftRefusal("hi /login", BUILTIN_COMMANDS), null);
});

test("a refused command has its own copy", () => {
  assert.equal(
    sendFailureCopy({
      status: 400,
      error: "command-unsupported",
      reason: null,
    }),
    TERMINAL_ONLY_REASON,
  );
});

test("each send failure has copy, with the server reason when given", () => {
  assert.equal(
    sendFailureCopy({
      status: 409,
      error: "session-state-refused",
      reason: "session is at permission_prompt",
    }),
    "Claude can't take input right now (session is at permission_prompt).",
  );
  assert.match(
    sendFailureCopy({ status: 409, error: "session-busy", reason: null }),
    /still being typed/,
  );
  assert.match(
    sendFailureCopy({ status: 409, error: "no-live-session", reason: null }),
    /no live terminal/,
  );
  assert.equal(
    sendFailureCopy({ status: 400, error: "invalid-text", reason: "x" }),
    "This text can't be sent (x).",
  );
  assert.equal(
    sendFailureCopy({
      status: 400,
      error: "invalid-attachment",
      reason: "type",
    }),
    "An attached file can't be sent (type).",
  );
  assert.equal(
    sendFailureCopy({
      status: 409,
      error: "cap-reached",
      reason: null,
      message: "This run reached its $3.00 spend cap.",
    }),
    "This run reached its $3.00 spend cap.",
  );
  assert.match(
    sendFailureCopy({ status: 409, error: "run-in-progress", reason: null }),
    /still starting/,
  );
  assert.match(
    sendFailureCopy({ status: 0, error: null, reason: null }),
    /Couldn't reach Dispatch/,
  );
  assert.match(
    sendFailureCopy({ status: 500, error: "boom", reason: null }),
    /Couldn't send the message/,
  );
});

const STREAM = { activeSessionId: "s1", sessionRuntime: "stream" } as const;
const REQUEST = {
  id: "r1",
  kind: "question" as const,
  toolName: "AskUserQuestion",
  summary: "",
  input: "",
  canAllowSession: false,
  at: "t",
};

test("a live stream card with no tmux session takes input, also mid-turn", () => {
  assert.deepEqual(composerState({ ...STREAM, state: "working" }), {
    enabled: true,
  });
  assert.deepEqual(composerState({ ...STREAM }, { requests: [] }), {
    enabled: true,
  });
});

test("a stream card refuses input while a request is open, never with the terminal card", () => {
  const refused = {
    enabled: false,
    reason: REQUEST_OPEN_REASON,
    permission: false,
  };
  assert.deepEqual(
    composerState({ ...STREAM, state: "working" }, { requests: [REQUEST] }),
    refused,
  );
  for (const state of ["permission_prompt", "needs_input"] as const) {
    assert.deepEqual(composerState({ ...STREAM, state }), refused, state);
  }
  assert.deepEqual(
    composerState({ ...STREAM, state: "permission_prompt" }, { requests: [] }),
    { enabled: true },
  );
  assert.deepEqual(
    composerState({ ...STREAM, state: "needs_input" }, { requests: [] }),
    { enabled: true },
  );
});

test("a stream card is read-only while its terminal fork is open", () => {
  assert.deepEqual(composerState({ ...STREAM, tmuxSession: "dsp-fork" }), {
    enabled: false,
    reason: TERMINAL_FORK_REASON,
    permission: false,
  });
});

test("a lost or paused stream card keeps the finished and paused reasons", () => {
  assert.deepEqual(composerState({ ...STREAM, sessionLost: true }), {
    enabled: false,
    reason: FINISHED_REASON,
    permission: false,
  });
  assert.deepEqual(composerState({ ...STREAM, paused: PAUSE }), {
    enabled: false,
    reason: PAUSED_REASON,
    permission: false,
  });
});

test("a terminal card refuses input while a question is open, with the place to answer", () => {
  const card = { ...LIVE, state: "needs_input" as const };
  const refused = (reason: string) => ({
    enabled: false,
    reason,
    permission: false,
  });
  assert.deepEqual(
    composerState(card, undefined, "terminal"),
    refused(TERMINAL_QUESTION_REASON),
  );
  assert.deepEqual(
    composerState(
      card,
      {
        requests: [
          {
            id: "r",
            kind: "permission",
            options: [],
            toolName: "Bash",
            summary: "",
            input: "ls",
            at: "t",
            canAllowSession: false,
          },
        ],
      },
      "terminal",
    ),
    refused("Answer in the terminal"),
  );
  for (const mode of ["held", "checking"] as const) {
    assert.deepEqual(
      composerState(card, undefined, mode),
      refused(REQUEST_OPEN_REASON),
    );
  }
  assert.deepEqual(composerState(card), { enabled: true });
  assert.deepEqual(
    composerState({ ...card, paused: PAUSE }, undefined, "terminal"),
    refused(PAUSED_REASON),
  );
});

test("a parked session with history can send even after terminal loss", () => {
  const parked = {
    ...LIVE,
    state: "released",
    claudeSessionId: "saved",
  } as const;
  for (const sessionLost of [false, true]) {
    assert.deepEqual(composerState({ ...parked, sessionLost }), {
      enabled: true,
    });
    assert.deepEqual(
      composerState({ ...parked, sessionLost, claudeSessionId: undefined }),
      {
        enabled: false,
        reason: "There is no saved conversation to return to.",
        permission: false,
      },
    );
  }
  assert.deepEqual(composerState({ ...parked, groupId: "G-4" }), {
    enabled: false,
    reason: "Unwind the group first.",
    permission: false,
  });
  assert.deepEqual(composerState({ ...parked, groupId: "g", paused: PAUSE }), {
    enabled: false,
    reason: PAUSED_REASON,
    permission: false,
  });
  assert.deepEqual(composerState({ ...parked, paused: PAUSE }), {
    enabled: false,
    reason: PAUSED_REASON,
    permission: false,
  });
});

test("a failed resume explains why the message stayed in the composer", () => {
  const failure = {
    status: 409,
    error: "resume-refused",
    reason: "no-conversation",
  };
  assert.equal(
    sendFailureCopy(failure),
    "There is no saved conversation to return to.",
  );
  assert.equal(
    sendFailureCopy({ ...failure, message: "Still parked." }),
    "Still parked.",
  );
});

void test("a stalled renewal gives a readable refusal", () => {
  assert.equal(
    sendFailureCopy({
      status: 409,
      error: "account-renewal-stuck",
      reason: null,
    }),
    "The login renewal does not respond. Try again when it finishes.",
  );
});

test("a leading mention is refused only for tmux", () => {
  assert.equal(draftRefusal("  @src", BUILTIN_COMMANDS, "stream"), null);
  assert.equal(
    draftRefusal("  @src", BUILTIN_COMMANDS, "tmux"),
    MODE_TEXT_REASON,
  );
  assert.equal(draftRefusal("see @src", BUILTIN_COMMANDS, "tmux"), null);
  assert.ok(draftRefusal("!x", BUILTIN_COMMANDS, "stream"));
});

test("a full queue explains how to make room for the draft", () => {
  assert.equal(
    sendFailureCopy({ status: 409, error: "queue-full", reason: null }),
    "The queue is full. Remove a message first.",
  );
});

test("a terminal conflict explains how to resume chat", () => {
  assert.match(
    sendFailureCopy({ status: 409, error: "terminal-open", reason: null }),
    /Close the terminal/,
  );
});

test("card and review send refusals explain the server response", () => {
  const cases: [number, string, RegExp, (string | null)?, string?][] = [
    [400, "invalid-card-id", /card/],
    [400, "invalid sessionId", /session/],
    [400, "invalid review", /review/],
    [404, "unknown-session", /session/],
    [409, "memory-pressure", /low memory/, "low memory"],
    [
      409,
      "uploads-refused",
      /the session has no worktree/,
      "the session has no worktree",
    ],
    [
      409,
      "update-installing",
      /installing an update/,
      null,
      "Dispatch is installing an update. Send again in a minute.",
    ],
    [
      409,
      "worktree-missing",
      /Folder missing/,
      "Folder missing.",
      "Folder missing.",
    ],
    [409, "resume-refused", /no saved conversation/, "no-conversation"],
    [409, "session-state-refused", /session is paused/, "session is paused"],
    [409, "session-changed", /changed session/],
    [409, "session-busy", /still being typed/],
    [409, "no-live-session", /no live terminal/],
    [409, "no-stream-session", /terminal/],
    [409, "terminal-open", /Close the terminal/],
    [409, "queue-full", /queue is full/],
    [409, "still-storing", /saving/],
    [409, "id-conflict", /another message/],
    [409, "steer-refused", /cannot take a message/],
    [
      409,
      "run-in-progress",
      /still starting/,
      null,
      "Wait until the new run starts.",
    ],
    [409, "cap-reached", /spend cap/],
    [409, "account-renewal-stuck", /login renewal/],
    [409, "stream-running", /already running/],
    [400, "invalid-text", /empty/, "empty"],
    [400, "invalid-attachment", /not base64/, "not base64"],
    [400, "command-unsupported", /terminal/, TERMINAL_ONLY_REASON],
    [400, "invalid-id", /message/],
    [400, "invalid-delivery", /delivery/],
    [404, "unknown-card", /card/],
    [404, "not-found", /review/],
    [409, "new-refusal", /Retry after sign-in/, null, "Retry after sign-in."],
  ];
  for (const [status, error, expected, reason = null, message] of cases) {
    const text = sendFailureCopy({ status, error, reason, message }, "Codex");
    assert.notEqual(text, "Couldn't send the message. Try again.", error);
    assert.match(text, expected, error);
  }
});
