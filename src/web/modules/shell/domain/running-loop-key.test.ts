import assert from "node:assert/strict";
import { test } from "node:test";
import type { Card } from "../../../../shared/types.js";
import { runningLoopKey } from "./running-loop-key.js";

const card = (over: Partial<Card>): Card =>
  ({ source: "group", column: "in_progress", ...over }) as Card;

test("runningLoopKey gives the same key for the same cards in another order", () => {
  const a = card({ id: "a", tmuxSession: "dsp-a" });
  const b = card({ id: "b", tmuxSession: "dsp-b" });
  assert.equal(runningLoopKey([a, b]), runningLoopKey([b, a]));
});

test("runningLoopKey tracks a live group card in Done only for its session", () => {
  const live = card({ id: "a", tmuxSession: "dsp-a" });
  const done = { ...live, column: "done" as const };
  assert.notEqual(runningLoopKey([done]), runningLoopKey([]));
  assert.notEqual(runningLoopKey([done]), runningLoopKey([live]));
});

test("runningLoopKey changes when a ticket gains or loses a live session", () => {
  const ticket = card({ id: "a", source: "linear" });
  const live = { ...ticket, tmuxSession: "dsp-a" };
  const lost = { ...live, sessionLost: true };
  assert.notEqual(runningLoopKey([ticket]), runningLoopKey([live]));
  assert.notEqual(runningLoopKey([live]), runningLoopKey([lost]));
  assert.equal(runningLoopKey([lost]), runningLoopKey([ticket]));
});

test("runningLoopKey changes when a group starts provisioning and goes live", () => {
  const starting = card({ id: "a", provisioningStep: "worktree" });
  const live = card({ id: "a", tmuxSession: "dsp-a" });
  assert.notEqual(runningLoopKey([starting]), runningLoopKey([]));
  assert.notEqual(runningLoopKey([starting]), runningLoopKey([live]));
});

test("runningLoopKey skips a group card with a lost session", () => {
  assert.equal(
    runningLoopKey([
      card({ id: "a", tmuxSession: "dsp-a", sessionLost: true }),
    ]),
    "",
  );
});

test("runningLoopKey is empty when no card runs", () => {
  assert.equal(runningLoopKey([card({ id: "a" })]), "");
  assert.equal(runningLoopKey([]), "");
});

test("runningLoopKey changes when a terminal parks and wakes with the same name", () => {
  const live = card({ id: "a", tmuxSession: "dsp-a", state: "idle" });
  const parked = card({ ...live, state: "released" });
  const awake = card({ ...parked, state: "idle" });
  assert.notEqual(runningLoopKey([live]), runningLoopKey([parked]));
  assert.equal(runningLoopKey([awake]), runningLoopKey([live]));
});

test("runningLoopKey counts a parked ticket only with another live session", () => {
  const summary = { createdAt: "", updatedAt: "", lost: false };
  const active = {
    ...summary,
    id: "a",
    ordinal: 1,
    active: true,
    state: "released" as const,
  };
  const other = {
    ...summary,
    id: "b",
    ordinal: 2,
    active: false,
    state: "idle" as const,
  };
  const ticket = card({
    id: "ticket",
    source: "linear",
    state: "released",
    tmuxSession: "dsp-a",
    sessionSummaries: [active, other],
  });
  assert.notEqual(runningLoopKey([ticket]), "");
  assert.equal(
    runningLoopKey([{ ...ticket, provisioningStep: "worktree" }]),
    "",
  );
  ticket.sessionSummaries = [active, { ...other, lost: true }];
  assert.equal(runningLoopKey([ticket]), "");
  ticket.sessionSummaries = [active, { ...other, state: "released" }];
  assert.equal(runningLoopKey([ticket]), "");
});

test("runningLoopKey counts a ticket with a dead active session and a live sibling", () => {
  const summary = { createdAt: "", updatedAt: "" };
  const ticket = card({
    id: "ticket",
    source: "linear",
    sessionSummaries: [
      { ...summary, id: "a", ordinal: 1, active: true, lost: true },
      { ...summary, id: "b", ordinal: 2, active: false, lost: false },
    ],
  });
  assert.notEqual(runningLoopKey([ticket]), "");
  const lost = { ...ticket, tmuxSession: "dsp-a", sessionLost: true };
  assert.notEqual(runningLoopKey([lost]), "");
});
