import assert from "node:assert/strict";
import { test } from "node:test";
import { SESSION_STATES } from "../../../../shared/session-states.js";
import type { SupervisorState } from "../../../../shared/types.js";
import {
  chatStatus,
  compactionLabel,
  formatNotice,
  shortDuration,
  thinkingLabel,
  turnFooter,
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

test("the format notice names unknown entries and a version mismatch", () => {
  const tested = "2.1.339";
  assert.equal(
    formatNotice({
      unknownCount: 0,
      versions: [tested],
      testedVersion: tested,
    }),
    null,
  );
  assert.equal(
    formatNotice({ unknownCount: 0, versions: [], testedVersion: tested }),
    null,
  );
  assert.equal(
    formatNotice({
      unknownCount: 1,
      versions: [tested],
      testedVersion: tested,
    }),
    "1 transcript entry was not recognized.",
  );
  assert.equal(
    formatNotice({
      unknownCount: 3,
      versions: ["2.2.0"],
      testedVersion: tested,
    }),
    "3 transcript entries were not recognized. Chat was tested with Claude Code 2.1.339; this session wrote 2.2.0.",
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
  assert.equal(turnFooter(65_000, 0.4231), "Turn took 1m 5s · $0.42");
  assert.equal(turnFooter(undefined, 1), "$1.00");
  assert.equal(compactionLabel(undefined, undefined), "Conversation compacted");
  assert.equal(
    compactionLabel("manual", 151_200),
    "Conversation compacted by request from 151k tokens",
  );
});
