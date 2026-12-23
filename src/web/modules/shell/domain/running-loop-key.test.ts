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
