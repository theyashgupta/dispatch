import assert from "node:assert/strict";
import test from "node:test";
import {
  parkedSessionNotice,
  isParked,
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
