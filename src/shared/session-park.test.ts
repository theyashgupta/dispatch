import assert from "node:assert/strict";
import test from "node:test";
import {
  parkedSessionNotice,
  isParked,
  parkedWithoutConversation,
  retryStartAction,
  canStartAnotherSession,
  PARK_REFUSALS,
} from "./session-park.js";

void test("only released sessions are parked and refusals have text", () => {
  assert.equal(isParked({ state: "released" }), true);
  assert.equal(isParked({ state: "idle" }), false);
  assert.equal(isParked({}), false);
  for (const text of Object.values(PARK_REFUSALS)) assert.ok(text.trim());
});
void test("a parked session shows the message notice until resume starts, even when lost", () => {
  const parked = {
    state: "released",
    activeSessionId: "s",
    tmuxSession: "t",
    claudeSessionId: "saved",
  } as const;
  assert.equal(
    parkedSessionNotice(parked),
    "Parked. A message resumes the session.",
  );
  assert.equal(parkedSessionNotice(parked, true), "Resuming the session");
  assert.equal(
    parkedSessionNotice({ ...parked, statusReason: "Resuming the session" }),
    "Resuming the session",
  );
  assert.equal(
    parkedSessionNotice({ ...parked, sessionLost: true }),
    "Parked. A message resumes the session.",
  );
  assert.equal(parkedSessionNotice({ ...parked, state: "idle" }), undefined);
});

void test("only an active parked terminal without a conversation needs a fresh session", () => {
  const parked = { state: "released", activeSessionId: "s" } as const;
  assert.equal(parkedWithoutConversation(parked), true);
  assert.equal(parkedWithoutConversation({ ...parked, state: "idle" }), false);
  assert.equal(parkedWithoutConversation({ state: "released" }), false);
  assert.equal(
    parkedWithoutConversation({ ...parked, sessionRuntime: "stream" }),
    false,
  );
  assert.equal(
    parkedWithoutConversation({ ...parked, claudeSessionId: "saved" }),
    false,
  );
});

void test("Retry opens the dialog for a live parked terminal or missing conversation", () => {
  const parked = { state: "released", activeSessionId: "s" } as const;
  assert.equal(retryStartAction(parked), "dialog");
  const saved = { ...parked, claudeSessionId: "saved" };
  assert.equal(retryStartAction(saved), "dialog");
  assert.equal(retryStartAction({ ...saved, sessionLost: true }), "repeat");
  assert.equal(retryStartAction({ ...parked, sessionLost: true }), "dialog");
  assert.equal(
    retryStartAction({ ...parked, sessionRuntime: "stream" }),
    "repeat",
  );
  assert.equal(retryStartAction({ state: "released" }), "repeat");
  assert.equal(retryStartAction({ ...parked, state: "idle" }), "repeat");
});

void test("another session requires an eligible column, standalone workspace and no pause", () => {
  const card = { column: "in_progress", workspacePath: "/workspace" } as const;
  assert.equal(canStartAnotherSession(card), true);
  assert.equal(canStartAnotherSession({ ...card, column: "done" }), false);
  assert.equal(canStartAnotherSession({ ...card, column: "inbox" }), false);
  assert.equal(canStartAnotherSession({ ...card, groupId: "group" }), false);
  assert.equal(canStartAnotherSession({ column: "in_progress" }), false);
  assert.equal(
    canStartAnotherSession({
      ...card,
      paused: { by: "user", at: "", sessionId: "s", pids: [] },
    }),
    false,
  );
});
