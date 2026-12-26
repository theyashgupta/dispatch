import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_STATES } from "./session-states.js";
import type { SupervisorState } from "./types.js";
import {
  showsSessionTabs,
  chatStatus,
  compactionLabel,
  formatNotice,
  shortDuration,
  thinkingLabel,
  turnFooter,
  foldedUserText,
  foldsUserMessage,
  workingSince,
} from "./chat-view.js";

test("the status line reads every supervisor state from SESSION_STATES", () => {
  for (const state of Object.keys(SESSION_STATES) as SupervisorState[]) {
    assert.deepEqual(
      chatStatus({ tmuxSession: "dsp-a", state }),
      SESSION_STATES[state],
    );
  }
  assert.equal(chatStatus({ tmuxSession: "dsp-a" }), null);
});

test("the status line reads finished and paused before the state", () => {
  assert.deepEqual(chatStatus({ state: "working" }), {
    label: "Session finished",
    tone: "muted",
  });
  assert.deepEqual(
    chatStatus({ tmuxSession: "dsp-a", sessionLost: true, state: "working" })
      ?.label,
    "Session finished",
  );
  assert.deepEqual(
    chatStatus({
      tmuxSession: "dsp-a",
      state: "working",
      paused: { at: "t", by: "user", sessionId: "s", pids: [] },
    }),
    SESSION_STATES.paused,
  );
});

test("session tabs show for a session card and never for a PR review card", () => {
  const review = {
    repo: "acme/app",
    number: 7,
    url: "https://example.test/pr/7",
    head: "feature",
    base: "main",
  };
  assert.equal(showsSessionTabs({ activeSessionId: "s1" }), true);
  assert.equal(showsSessionTabs({ tmuxSession: "dsp-1" }), true);
  assert.equal(
    showsSessionTabs({ tmuxSession: "dsp-1", sessionLost: true }),
    false,
  );
  assert.equal(showsSessionTabs({}), false);
  assert.equal(
    showsSessionTabs({
      reviewPr: review,
      activeSessionId: "s1",
      tmuxSession: "dsp-1",
    }),
    false,
  );
});

test("the format notice counts unknown entries and ", () => {
  assert.equal(
    formatNotice({
      unknownCount: 0,
    }),
    null,
  );
  assert.equal(formatNotice({ unknownCount: 0 }), null);
  assert.equal(
    formatNotice({
      unknownCount: 1,
    }),
    "1 transcript entry was not recognized.",
  );
  assert.equal(
    formatNotice({
      unknownCount: 0,
    }),
    null,
  );
  assert.equal(
    formatNotice({
      unknownCount: 3,
    }),
    "3 transcript entries were not recognized.",
  );
});

test("durations, thinking labels, turn footers and compaction labels", () => {
  assert.equal(shortDuration(400), "0s");
  assert.equal(shortDuration(12_400), "12s");
  assert.equal(shortDuration(184_000), "3m 4s");
  assert.equal(shortDuration(3_720_000), "1h 2m");
  assert.equal(thinkingLabel(undefined), "Thought");
  assert.equal(thinkingLabel(5_000), "Thought for 5s");
  assert.equal(turnFooter(undefined, undefined), null);
  assert.equal(turnFooter(65_000, 0.4231), "Worked for 1m 5s · $0.42");
  assert.equal(turnFooter(undefined, 1), "$1.00");
  assert.equal(compactionLabel(undefined), "Context compacted");
  assert.equal(compactionLabel(151_200), "Context compacted from 151k tokens");
});

test("a live stream card shows the tabs and reads its state, a lost one reads finished", () => {
  const stream = { sessionRuntime: "stream" as const };
  assert.equal(
    chatStatus({ ...stream, state: "shell_prompt" }, "Codex")?.label,
    "Codex exited",
  );
  assert.equal(showsSessionTabs(stream), true);
  assert.deepEqual(
    chatStatus({ ...stream, state: "working" }),
    SESSION_STATES.working,
  );
  assert.deepEqual(chatStatus({ ...stream, sessionLost: true }), {
    label: "Session finished",
    tone: "muted",
  });
});

test("workingSince reads the newest top level user message's time", () => {
  assert.equal(
    workingSince([
      { id: "u1", seq: 1, type: "user", text: "a", at: "t1" },
      { id: "u2", seq: 2, type: "user", text: "b", at: "t2" },
      { id: "s", seq: 2, type: "user", text: "c", at: "t3", parent: "k" },
      { id: "a", seq: 3, type: "assistant", text: "d" },
    ]),
    "t2",
  );
  assert.equal(
    workingSince([{ id: "u", seq: 1, type: "user", text: "a" }]),
    null,
  );
});

test("a user message folds only at twice the folded height, by wrapped lines", () => {
  assert.equal(foldsUserMessage("short"), false);
  assert.equal(foldsUserMessage("x".repeat(80 * 11)), false);
  assert.equal(foldsUserMessage("x".repeat(80 * 11 + 1)), true);
  assert.equal(foldsUserMessage("a\n".repeat(11)), false);
  assert.equal(foldsUserMessage("a\n".repeat(12)), true);
  assert.equal(foldsUserMessage("word ".repeat(300)), true);
});

test("foldedUserText drops blank and whitespace only lines so the clamp ends on text", () => {
  assert.equal(
    foldedUserText("One.\n\nTwo.\n \t\n\nThree.\nFour.\n\n"),
    "One.\nTwo.\nThree.\nFour.",
  );
  assert.equal(foldedUserText("\n\n  indented\n\nnext"), "  indented\nnext");
});

test("a lost released session has the finished status", () => {
  assert.deepEqual(chatStatus({ state: "released", sessionLost: true }), {
    label: "Session finished",
    tone: "muted",
  });
});

test("only the active terminal session end mark changes Working to idle", () => {
  const end = "2026-01-01T00:00:00.000Z";
  const session = {
    id: "active",
    active: true,
    lost: false,
    ordinal: 1,
    createdAt: end,
    updatedAt: end,
  };
  const card = {
    tmuxSession: "dsp-a",
    activeSessionId: session.id,
    state: "working" as const,
    sessionSummaries: [{ ...session, turnEndedAt: end }],
  };
  assert.deepEqual(chatStatus(card), SESSION_STATES.idle);
  const statusSince = (stateSince: string) =>
    chatStatus({
      ...card,
      sessionSummaries: [{ ...session, turnEndedAt: end, stateSince }],
    });
  assert.deepEqual(
    statusSince("2026-01-01T00:59:59+01:00"),
    SESSION_STATES.idle,
  );
  assert.deepEqual(statusSince(end), SESSION_STATES.working);
  assert.deepEqual(
    chatStatus({
      ...card,
      sessionSummaries: [
        { ...session, id: "other", active: false, turnEndedAt: end },
        session,
      ],
    }),
    SESSION_STATES.working,
  );
  assert.deepEqual(
    chatStatus({ ...card, sessionRuntime: "stream" }),
    SESSION_STATES.working,
  );
});
