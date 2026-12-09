import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionSummary } from "../../../../shared/types.js";
import {
  cleanupDateLine,
  doneSessionKind,
  stopFailureCopy,
} from "./done-session.js";

const DUE = Date.UTC(2026, 11, 8, 12, 0, 0);

function summary(extra: Partial<SessionSummary>): SessionSummary {
  return {
    id: "s1",
    ordinal: 1,
    lost: true,
    active: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...extra,
  };
}

test("a Done card with a tmux session is running", () => {
  assert.equal(
    doneSessionKind({
      column: "done",
      tmuxSession: "dsp-1",
      sessionSummaries: [summary({ lost: false, state: "idle" })],
    }),
    "running",
  );
});

test("a Done card whose active session summary is stopped is stopped", () => {
  assert.equal(
    doneSessionKind({
      column: "done",
      sessionSummaries: [
        summary({ active: false, state: "working" }),
        summary({ id: "s2", ordinal: 2, state: "stopped" }),
      ],
    }),
    "stopped",
  );
});

test("a Done card with a lost session, no session or only a stopped sibling is null", () => {
  assert.equal(
    doneSessionKind({
      column: "done",
      sessionSummaries: [summary({ state: "lost" })],
    }),
    null,
  );
  assert.equal(doneSessionKind({ column: "done" }), null);
  assert.equal(
    doneSessionKind({
      column: "done",
      sessionSummaries: [
        summary({ state: "idle" }),
        summary({ id: "s2", ordinal: 2, active: false, state: "stopped" }),
      ],
    }),
    null,
  );
});

test("a card outside Done is always null", () => {
  for (const column of [
    "in_progress",
    "in_review",
    "parked",
    "todo",
  ] as const) {
    assert.equal(
      doneSessionKind({ column, tmuxSession: "dsp-1" }),
      null,
      column,
    );
    assert.equal(
      doneSessionKind({
        column,
        sessionSummaries: [summary({ state: "stopped" })],
      }),
      null,
      column,
    );
  }
});

test("cleanupDateLine reads the card's cleanupDueAt", () => {
  assert.equal(
    cleanupDateLine({ cleanupDueAt: DUE }, "en-US"),
    "Cleanup on Dec 8, 2026",
  );
});

test("cleanupDateLine is null without a schedule", () => {
  assert.equal(cleanupDateLine({}), null);
  assert.equal(cleanupDateLine({ cleanupDueAt: Number.NaN }), null);
});

test("stopFailureCopy names a 409, a vanished card and a network failure", () => {
  assert.match(stopFailureCopy({ status: 409 }), /not in Done/);
  assert.equal(stopFailureCopy({ status: 404 }), "This card no longer exists.");
  assert.equal(
    stopFailureCopy({ status: null }),
    "Couldn't reach the server. Try again.",
  );
  assert.equal(
    stopFailureCopy({ status: 500 }),
    "Couldn't reach the server. Try again.",
  );
});

test("a live stream session in Done is running, a lost one is not", () => {
  assert.equal(
    doneSessionKind({ column: "done", sessionRuntime: "stream" }),
    "running",
  );
  assert.equal(
    doneSessionKind({
      column: "done",
      sessionRuntime: "stream",
      sessionLost: true,
      sessionSummaries: [summary({ state: "stopped" })],
    }),
    "stopped",
  );
});
