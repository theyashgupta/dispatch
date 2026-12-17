import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_BOARD_KEY } from "../../../../shared/board-key.js";
import type { Card } from "../../../../shared/types.js";
import { liveResumeFailure, sessionNotice } from "./live-resume-failure.js";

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

const refused: Partial<Card> = {
  tmuxSession: "dsp-x",
  state: "needs_input",
  stateReason: "resume_failed",
  statusReason: "resume: Resume failed: workspace-missing: /w/x",
  column: "needs_input",
};

test("a live session refused with resume_failed shows the reason without the resume lead", () => {
  assert.equal(
    liveResumeFailure(card(refused)),
    "Resume failed: workspace-missing: /w/x",
  );
});

test("a lost session, a card with no tmux session, another state, another reason, an empty reason or an older reason shows no alert", () => {
  const variants: Partial<Card>[] = [
    { sessionLost: true },
    { tmuxSession: undefined },
    { state: "working" },
    { stateReason: "supervisor_gave_up" },
    { statusReason: undefined },
    { statusReason: "resume: " },
    { statusReason: "Which branch should I use?" },
  ];
  for (const variant of variants) {
    assert.equal(liveResumeFailure(card({ ...refused, ...variant })), null);
  }
});

test("a live stream card shows its resume failure, a lost one does not", () => {
  const failed = {
    sessionRuntime: "stream" as const,
    state: "needs_input" as const,
    stateReason: "resume_failed" as const,
    statusReason: "resume: claude would not start",
  };
  assert.equal(liveResumeFailure(card(failed)), "claude would not start");
  assert.equal(liveResumeFailure(card({ ...failed, sessionLost: true })), null);
});

test("only an available move for the active session offers a retry", () => {
  const selected = card({
    ...refused,
    activeSessionId: "second",
    statusReason: "resume: Server explanation",
    terminalMove: { accountId: "target", phase: "available" },
  });
  assert.deepEqual(sessionNotice(selected, "Team", false), {
    text: "Server explanation",
    action: "move",
  });
  assert.deepEqual(
    sessionNotice({ ...selected, terminalMove: undefined }, "Team", false),
    { text: "Server explanation", action: null },
  );
  assert.equal(
    sessionNotice({ ...selected, sessionLost: true }, "Team", false),
    null,
  );
  assert.equal(sessionNotice(card({ state: "idle" }), "Team", false), null);
});

test("waiting opens the terminal once and recovery has no action", () => {
  const waiting = card({
    ...refused,
    activeSessionId: "first",
    terminalMove: { accountId: "target", phase: "waiting" },
  });
  assert.deepEqual(sessionNotice(waiting, "Team", false), {
    text: "Answer in the Terminal tab to finish the move to Team.",
    action: "open",
  });
  assert.equal(sessionNotice(waiting, "Team", true)?.action, null);
  assert.equal(
    sessionNotice(
      {
        ...waiting,
        terminalMove: { accountId: "target", phase: "recovering" },
      },
      "Team",
      false,
    )?.action,
    null,
  );
});

test("an available move preserves a server explanation without a resume prefix", () => {
  const selected = card({
    ...refused,
    activeSessionId: "selected",
    statusReason: "Still on Personal.",
    terminalMove: { accountId: "target", phase: "available" },
  });
  assert.deepEqual(sessionNotice(selected, "Team", false), {
    text: "Still on Personal.",
    action: "move",
  });
});
