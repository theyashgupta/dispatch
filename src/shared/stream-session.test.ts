import test from "node:test";
import assert from "node:assert/strict";
import { chatSessionRuns, isLiveAgentSession } from "./stream-session.js";

void test("lost and stopped sessions cannot supply evidence of work", () => {
  const session = {
    id: "a",
    createdAt: "",
    updatedAt: "",
    tmuxSession: "dsp-a",
  };
  const card = { activeSessionId: "a", sessionLost: true };
  assert.equal(isLiveAgentSession(card, session), false);
  assert.equal(isLiveAgentSession(card, { ...session, id: "b" }), true);
  for (const state of ["lost", "stopped"] as const)
    assert.equal(
      isLiveAgentSession(card, { ...session, id: "b", state }),
      false,
    );
});

void test("a chat session with no state counts as running", () => {
  const chat = { runtime: "stream" } as const;
  assert.equal(chatSessionRuns(chat), true);
  assert.equal(chatSessionRuns({ ...chat, state: "lost" }), true);
  assert.equal(chatSessionRuns({ ...chat, state: "stopped" }), false);
  assert.equal(chatSessionRuns({ ...chat, sessionLost: true }), false);
  assert.equal(chatSessionRuns({}), false);
});
