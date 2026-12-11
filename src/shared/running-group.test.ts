import assert from "node:assert/strict";
import { test } from "node:test";
import {
  hasAnyRunningSession,
  hasLoopProgress,
  hasRunningSession,
  isActiveCard,
  isLoopCard,
} from "./running-group.js";
import type { Card, LoopProgress, LoopUnit, Session } from "./types.js";

const group = (over: Partial<Card> = {}): Card =>
  ({ source: "group", column: "in_progress", ...over }) as Card;

test("a card runs a session when its active session or another live session record runs", () => {
  const sessions = [
    { id: "a", createdAt: "", updatedAt: "" },
    { id: "b", createdAt: "", updatedAt: "", tmuxSession: "dsp-1-2" },
  ] as Session[];
  assert.equal(hasAnyRunningSession(group({ tmuxSession: "dsp-1" })), true);
  assert.equal(
    hasAnyRunningSession(group({ sessions, activeSessionId: "a" })),
    true,
  );
  assert.equal(
    hasAnyRunningSession(
      group({ sessions: [sessions[0]], activeSessionId: "a" }),
    ),
    false,
  );
  assert.equal(
    hasAnyRunningSession(
      group({
        sessions,
        activeSessionId: "b",
        tmuxSession: "dsp-1-2",
        sessionLost: true,
      }),
    ),
    false,
  );
});

test("loop progress counts only with at least one unit", () => {
  const loop = (units: LoopUnit[]) => ({ units }) as LoopProgress;
  assert.equal(hasLoopProgress(group()), false);
  assert.equal(hasLoopProgress(group({ loopProgress: loop([]) })), false);
  assert.equal(
    hasLoopProgress(group({ loopProgress: loop([{} as LoopUnit]) })),
    true,
  );
});

test("an active card is not Done and has a live session or a provisioning step", () => {
  assert.equal(isActiveCard(group({ tmuxSession: "dsp-1" })), true);
  assert.equal(isActiveCard(group({ provisioningStep: "worktrees" })), true);
  assert.equal(isActiveCard(group()), false);
  assert.equal(
    isActiveCard(group({ column: "done", tmuxSession: "dsp-1" })),
    false,
  );
  assert.equal(
    isActiveCard(group({ source: "linear", tmuxSession: "dsp-1" })),
    true,
  );
});

const launched = (over: Partial<Card> = {}): Card =>
  ({
    source: "linear",
    column: "in_progress",
    launch: { direction: "x" },
    ...over,
  }) as Card;

test("a loop card is a group or a ticket with a launch", () => {
  assert.equal(isLoopCard(group()), true);
  assert.equal(isLoopCard(launched()), true);
  assert.equal(isLoopCard(group({ source: "linear" })), false);
});

test("a store card whose active session runs on the stream runtime is running without tmux", () => {
  const stream = (over: Partial<Card> = {}) =>
    group({
      activeSessionId: "s1",
      sessions: [{ id: "s1", runtime: "stream" } as Session],
      ...over,
    });
  assert.equal(hasRunningSession(stream()), true);
  assert.equal(hasRunningSession(stream({ sessionLost: true })), false);
  assert.equal(
    hasRunningSession(stream({ provisioningStep: "worktrees" })),
    false,
  );
  assert.equal(hasRunningSession(group()), false);
});
