import { test } from "node:test";
import assert from "node:assert/strict";
import type { ChatSummary } from "../../../../shared/chats.js";
import type { ChatEvent } from "../../../../shared/transcript-events.js";
import {
  chatCard,
  chatMark,
  chatNoticeLabel,
  chatSendFailureCopy,
  chatSessionId,
  firstSendPending,
  recentChats,
  RECENT_CHATS_MAX,
} from "./chat-state.js";

function summary(id: string, lastMessageAt: string): ChatSummary {
  return {
    id,
    title: id,
    folder: "/tmp",
    scratch: true,
    state: "idle",
    lastMessageAt,
  };
}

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

test("recentChats sorts newest first and keeps at most 20", () => {
  const chats = Array.from({ length: 25 }, (_, i) =>
    summary(`c${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()),
  );
  const listed = recentChats(chats);
  assert.equal(listed.length, RECENT_CHATS_MAX);
  assert.equal(listed[0]?.id, "c24");
  assert.equal(listed.at(-1)?.id, "c5");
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

test("chatNoticeLabel says Not sent only for a failed first send", () => {
  assert.equal(chatNoticeLabel({ firstSendFailed: true }), "Not sent");
  assert.equal(chatNoticeLabel({}), undefined);
  assert.equal(chatNoticeLabel(undefined), undefined);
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
