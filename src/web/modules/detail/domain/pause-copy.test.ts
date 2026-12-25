import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import {
  frozenNote,
  pauseTitle,
  pauseAction,
  pauseFailureCopy,
  pausedNote,
  runClaudeBlockedTitle,
  sessionStarting,
  sessionSwitcherState,
  startAnotherBlockedTitle,
} from "./pause-copy.js";

function card(extra: Partial<Card>): Card {
  return {
    id: "c1",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "c1",
    identifier: "LOCAL-1",
    title: "A card",
    description: null,
    priority: 0,
    column: "in_progress",
    updatedAt: "2026-10-14T00:00:00.000Z",
    ...extra,
  };
}

const mark = (by: "memory" | "user") => ({
  at: "2026-10-14T00:00:00.000Z",
  by,
  sessionId: "s1",
  pids: [1],
});

test("each refusal code maps to its copy", () => {
  const status = 409;
  assert.equal(
    pauseFailureCopy({ status, error: "already-paused" }),
    "This loop is already paused.",
  );
  assert.equal(
    pauseFailureCopy({ status, error: "not-paused" }),
    "This loop is not paused.",
  );
  assert.equal(
    pauseFailureCopy({ status, error: "not-pausable", reason: "no session" }),
    "Can't pause: no session.",
  );
  assert.equal(
    pauseFailureCopy({ status, error: "busy" }),
    "Another action is running on this card. Try again.",
  );
  assert.equal(
    pauseFailureCopy({
      status,
      error: "unpause-incomplete",
      reason: "pid gone",
    }),
    "Can't resume: pid gone.",
  );
});

test("a 404 reads as a vanished card and anything else as the network copy", () => {
  assert.equal(
    pauseFailureCopy({ status: 404, error: "unknown card id: c1" }),
    "This card no longer exists.",
  );
  assert.equal(
    pauseFailureCopy({ status: null }),
    "Couldn't reach the server. Try again.",
  );
  assert.equal(
    pauseFailureCopy({ status: 500 }),
    "Couldn't reach the server. Try again.",
  );
});

test("a paused card shows the note of who paused it and a running card none", () => {
  assert.equal(
    pausedNote(card({ paused: mark("memory") })),
    "Paused for memory. Dispatch resumes it when swap falls.",
  );
  assert.equal(
    pausedNote(card({ paused: mark("user") })),
    "Paused. Resume it when you are ready.",
  );
  assert.equal(pausedNote(card({})), null);
  assert.equal(pausedNote(card({ paused: null })), null);
});

test("a frozen card with a start time shows the frozen note and any other card none", () => {
  const stateSince = "2026-10-21T13:25:00.000Z";
  assert.equal(frozenNote(card({})), null);
  assert.equal(frozenNote(card({ state: "working", stateSince })), null);
  assert.equal(frozenNote(card({ state: "frozen" })), null);
  assert.equal(frozenNote(card({ state: "frozen", stateSince: "x" })), null);
  const start = "Frozen after an idle compaction since ";
  const end = " Dispatch relaunches Claude with resume 15 minutes after that.";
  const note = frozenNote(card({ state: "frozen", stateSince })) ?? "";
  assert.ok(note.startsWith(start));
  assert.ok(note.endsWith(end));
  assert.match(
    note.slice(start.length, note.length - end.length),
    /^\d{1,2}:\d{2}/,
  );
});

test("Pause shows for a loop card with a live session, Resume for a paused card, else neither", () => {
  const live = { tmuxSession: "dispatch-1" };
  assert.equal(pauseAction(card({ source: "group", ...live })), "pause");
  assert.equal(
    pauseAction(card({ launch: { direction: "go" }, ...live })),
    "pause",
  );
  assert.equal(pauseAction(card({ ...live })), null);
  assert.equal(
    pauseAction(card({ source: "group", ...live, sessionLost: true })),
    null,
  );
  assert.equal(pauseAction(card({ source: "group" })), null);
  assert.equal(
    pauseAction(card({ source: "group", ...live, paused: mark("user") })),
    "resume",
  );
});

test("Pause is hidden for a parked group card", () => {
  const parked = card({
    source: "group",
    tmuxSession: "dispatch-1",
    state: "released",
  });
  assert.equal(pauseAction(parked), null);
});

test("Pause is hidden for a parked card with a launch", () => {
  const parked = card({
    launch: { direction: "go" },
    tmuxSession: "dispatch-1",
    state: "released",
  });
  assert.equal(pauseAction(parked), null);
});

test("Run Claude is blocked with its title only on a paused card", () => {
  assert.equal(
    runClaudeBlockedTitle(card({ paused: mark("memory") })),
    "Resume the loop first",
  );
  assert.equal(runClaudeBlockedTitle(card({})), null);
});

test("Run Claude is blocked while the session works, paused wins", () => {
  assert.equal(
    runClaudeBlockedTitle(card({ state: "working" })),
    "Claude is working in this session",
  );
  assert.equal(
    runClaudeBlockedTitle(card({ state: "working", paused: mark("user") })),
    "Resume the loop first",
  );
  assert.equal(runClaudeBlockedTitle(card({ state: "idle" })), null);
});

test("Start another session stays allowed while the session works", () => {
  assert.equal(startAnotherBlockedTitle(card({ state: "working" })), null);
  assert.equal(
    startAnotherBlockedTitle(card({ paused: mark("user") })),
    "Resume the loop first",
  );
});

function labeledCard(agentLabel?: string) {
  return card({
    activeSessionId: "s",
    sessions: [{ id: "s", agentLabel, createdAt: "", updatedAt: "" }],
    state: "frozen",
    stateSince: "2026-10-14T00:00:00.000Z",
  });
}
test("The card messages name Claude", () => {
  const c = labeledCard("Claude");
  const time = new Date("2026-10-14T00:00:00.000Z").toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });
  assert.equal(
    frozenNote(c),
    `Frozen after an idle compaction since ${time}. Dispatch relaunches Claude with resume 15 minutes after that.`,
  );
  assert.equal(
    runClaudeBlockedTitle({ ...c, state: "working" }),
    "Claude is working in this session",
  );
  assert.equal(
    pauseTitle(c),
    "Stop Claude and its commands until you resume the loop",
  );
});

test("The card messages use the active session summary", () => {
  const c = card({
    ...labeledCard(),
    sessions: undefined,
    sessionSummaries: [
      {
        id: "s",
        ordinal: 1,
        active: true,
        lost: false,
        agentLabel: "Helper",
        createdAt: "",
        updatedAt: "",
      },
    ],
  });
  assert.match(frozenNote(c) ?? "", /Dispatch relaunches Helper with resume/);
  assert.equal(
    runClaudeBlockedTitle({ ...c, state: "working" }),
    "Helper is working in this session",
  );
  assert.equal(
    pauseTitle(c),
    "Stop Helper and its commands until you resume the loop",
  );
});

test("The card messages use Claude for a session with no label", () => {
  const c = labeledCard();
  assert.match(frozenNote(c) ?? "", /Dispatch relaunches Claude with resume/);
  assert.equal(
    runClaudeBlockedTitle({ ...c, state: "working" }),
    "Claude is working in this session",
  );
  assert.equal(
    pauseTitle(c),
    "Stop Claude and its commands until you resume the loop",
  );
});

test("a pending start blocks Run Claude and lost session controls", () => {
  const starting = card({ provisioningStep: "worktree", state: "working" });
  assert.equal(runClaudeBlockedTitle(starting), "A session is starting");
  assert.equal(sessionStarting(starting), true);
  assert.equal(sessionStarting(card({})), false);
});

test("the switcher stays visible but blocked during a pause", () => {
  const summaries = Array.from({ length: 20 }, (_, index) => ({
    id: String(index),
    ordinal: index + 1,
    active: index === 0,
    lost: index === 1,
    createdAt: "",
    updatedAt: "",
  }));
  assert.equal(sessionSwitcherState(card({})), null);
  assert.equal(
    sessionSwitcherState(card({ sessionSummaries: summaries.slice(0, 1) })),
    null,
  );
  for (const sessionSummaries of [summaries.slice(0, 2), summaries]) {
    assert.deepEqual(sessionSwitcherState(card({ sessionSummaries })), {
      blockedTitle: null,
    });
    for (const by of ["user", "memory"] as const) {
      assert.deepEqual(
        sessionSwitcherState(card({ sessionSummaries, paused: mark(by) })),
        { blockedTitle: "Press Resume loop first." },
      );
    }
  }
});
