import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import {
  withPermissionChanges,
  chatCard,
  chatMark,
  chatSendFailureCopy,
  chatSessionId,
  firstSendPending,
} from "./chat-state.js";

test("chatSessionId prefixes the chat id", () => {
  assert.equal(chatSessionId("a1"), "chat:a1");
});

test("chatMark shows working, needs you for a prompt or a question, else nothing", () => {
  assert.equal(chatMark("working"), "working");
  assert.equal(chatMark("permission_prompt"), "needs-you");
  assert.equal(chatMark("needs_input"), "needs-you");
  assert.equal(chatMark("idle"), null);
  assert.equal(chatMark("stale"), null);
});

test("chatCard is a live stream session that is never lost", () => {
  const card = chatCard({ id: "a", state: "idle", turnLost: false }, undefined);
  assert.deepEqual(card, {
    id: "a",
    activeSessionId: "chat:a",
    sessionRuntime: "stream",
    sessionLost: false,
    state: "idle",
  });
});

test("chatCard follows the running turn over the stored state", () => {
  assert.equal(
    chatCard({ id: "a", state: "idle", turnLost: false }, "running").state,
    "working",
  );
  assert.equal(
    chatCard({ id: "a", state: "working", turnLost: false }, "idle").state,
    "idle",
  );
  assert.equal(
    chatCard({ id: "a", state: "permission_prompt", turnLost: false }, "idle")
      .state,
    "permission_prompt",
  );
});

test("chatCard marks a lost turn so the chat shows the lost turn notice", () => {
  assert.equal(
    chatCard({ id: "a", state: "idle", turnLost: true }, undefined).stateReason,
    "turn_lost",
  );
});

test("a refused chat send names the session agent", () => {
  assert.equal(
    chatSendFailureCopy(
      { status: 409, error: "session-state-refused", reason: null },
      "Codex",
    ),
    "Codex can't take input right now.",
  );
});

test("chatSendFailureCopy shows the server message first", () => {
  assert.equal(
    chatSendFailureCopy({
      status: 409,
      error: "chat-cap",
      reason: null,
      message: "2 chats are working.",
    }),
    "2 chats are working.",
  );
});

test("chatSendFailureCopy shows the reason of an unknown refusal", () => {
  assert.equal(
    chatSendFailureCopy({
      status: 409,
      error: "memory-pressure",
      reason: "free memory 812 MB is below the 1024 MB floor",
    }),
    "free memory 812 MB is below the 1024 MB floor",
  );
});

test("chatSendFailureCopy keeps the shared copy of a known refusal", () => {
  assert.equal(
    chatSendFailureCopy({
      status: 409,
      error: "session-busy",
      reason: "typing",
    }),
    "Another message is still being typed. Try again in a moment.",
  );
  assert.equal(
    chatSendFailureCopy({ status: 0, error: null, reason: null }),
    "Couldn't reach Dispatch. Try again.",
  );
});

test("firstSendPending shows the first message until a user event arrives", () => {
  const assistant: ChatEvent = {
    id: "a",
    seq: 1,
    type: "assistant",
    text: "On it",
  };
  const user: ChatEvent = { id: "u", seq: 1, type: "user", text: "Fix it" };
  assert.deepEqual(firstSendPending("Fix it", [], false, false), {
    text: "Fix it",
    after: 0,
  });
  assert.deepEqual(firstSendPending("Fix it", [assistant], false, false), {
    text: "Fix it",
    after: 0,
  });
  assert.equal(firstSendPending("Fix it", [user], false, false), null);
  assert.equal(
    firstSendPending(
      "Fix it",
      [{ ...user, text: "Fix it [image]" }],
      false,
      false,
    ),
    null,
  );
});

test("firstSendPending shows nothing without a first message or with older pages", () => {
  assert.equal(firstSendPending(null, [], false, false), null);
  assert.equal(firstSendPending("  ", [], false, false), null);
  assert.equal(firstSendPending("Fix it", [], true, false), null);
});

test("firstSendPending drops the row at once when the process ended with a notice", () => {
  assert.equal(firstSendPending("Fix it", [], false, true), null);
});

test("the first chat message can contain only an attachment", () => {
  const files = [
    {
      id: "a",
      name: "note",
      kind: "text" as const,
      mime: "text/plain",
      size: 1,
    },
  ];
  assert.deepEqual(firstSendPending("", [], false, false, files), {
    text: "",
    after: 0,
    attachments: files,
  });
});

test("model and effort refusals explain which choice to change without a server message", () => {
  for (const field of ["model", "effort"]) {
    const text = chatSendFailureCopy({
      status: 400,
      error: "invalid-" + field,
      reason: null,
    });
    assert.ok(text.includes(field));
  }
});

test("provider refusals name the agent and explain the state", () => {
  for (const [reason, expected] of [
    ["not-installed", "Helper is not installed."],
    ["not-logged-in", "Helper is not signed in."],
    ["too-old", "Helper version is too old."],
    ["error", "Helper could not be checked."],
  ] as const) {
    assert.equal(
      chatSendFailureCopy(
        { status: 409, error: "provider-not-ready", reason },
        "Helper",
      ),
      expected,
    );
  }
});

test("permission notices stay between messages and keep repeated changes distinct", () => {
  const messages: ChatEvent[] = [
    {
      id: "a",
      type: "user",
      text: "first",
      seq: 1,
      at: "2026-01-01T01:00:00Z",
    },
    {
      id: "b",
      type: "user",
      text: "second",
      seq: 2,
      at: "2026-01-01T03:00:00Z",
    },
  ];
  const at = "2026-01-01T02:00:00Z";
  const events = withPermissionChanges(messages, [
    { from: "ask", to: "auto", at },
    { from: "auto", to: "acceptEdits", at },
  ]);
  assert.deepEqual(
    events.map((e) => (e.type === "notice" ? e.text : e.id)),
    [
      "a",
      "Permissions changed from Supervised to Auto.",
      "Permissions changed from Auto to Auto-accept edits.",
      "b",
    ],
  );
  assert.equal(new Set(events.map((e) => e.id)).size, 4);
  assert.equal(withPermissionChanges(messages, undefined), messages);
});

test("permission lines respect loaded history and precede queued copies", () => {
  const changes = [
    {
      at: "2026-01-01T01:00:00Z",
      from: "skip",
      to: "ask",
      stoppedBackgroundWork: true,
    },
  ] as const;
  const messages: ChatEvent[] = [
    {
      id: "first",
      seq: 1,
      type: "user",
      text: "first",
      at: "2026-01-01T02:00:00Z",
    },
  ];
  assert.deepEqual(
    withPermissionChanges(messages, [...changes], true),
    messages,
  );
  const queued: ChatEvent = {
    id: "queue-one",
    seq: 2,
    type: "user",
    text: "later",
  };
  const events = withPermissionChanges([queued], [...changes]);
  assert.equal(events[1], queued);
  assert.equal(
    events[0].type === "notice" && events[0].text,
    "Permissions changed from Full access to Supervised. Background work was stopped.",
  );
});
