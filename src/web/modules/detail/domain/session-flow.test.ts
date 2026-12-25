import test from "node:test";
import assert from "node:assert/strict";
import {
  hasSessionFlow,
  codexTerminal,
  resetCodexTab,
  needsTerminal,
  noConversationBody,
  showMoveToChat,
  showTerminalReconnect,
  canRunInTerminal,
  parkedSessionNotice,
  isActiveSessionLost,
  sessionFlowLamp,
  sessionFlowStage,
  showsParkedLamp,
  terminalReady,
} from "./session-flow.js";

void test("the terminal is ready only with a port, an active session and no error", () => {
  const ready = { ttydPort: 7681, activeSessionId: "s-1" };
  assert.equal(terminalReady(ready), true);
  assert.equal(
    terminalReady({ ...ready, terminalError: { variant: "died" } }),
    false,
  );
  assert.equal(terminalReady({ activeSessionId: "s-1" }), false);
  assert.equal(terminalReady({ ttydPort: 7681 }), false);
});

type Fields = Parameters<typeof sessionFlowStage>[0];

function card(fields: Partial<Fields>): Fields {
  return { column: "todo", ...fields };
}

const startError = { step: "creating worktrees", stderr: "boom" };

void test("a start error reads agent failed whatever the column", () => {
  assert.deepEqual(
    sessionFlowStage(card({ column: "in_progress", startError })),
    { stage: "agent", state: "failed" },
  );
});

void test("a provisioning step reads agent working", () => {
  assert.deepEqual(
    sessionFlowStage(card({ column: "todo", provisioningStep: "worktree" })),
    { stage: "agent", state: "working" },
  );
});

void test("a lost session never reads as working or waiting", () => {
  for (const column of ["in_progress", "needs_input"] as const) {
    assert.deepEqual(
      sessionFlowStage(card({ column, activeSessionId: "s-1" })),
      { stage: "terminal", state: "lost" },
    );
  }
});

void test("in progress with a live tmux session reads terminal working", () => {
  assert.deepEqual(
    sessionFlowStage(card({ column: "in_progress", tmuxSession: "dsp-L-1" })),
    { stage: "terminal", state: "working" },
  );
  assert.deepEqual(sessionFlowStage(card({ column: "in_progress" })), {
    stage: "item",
    state: "idle",
  });
});

void test("needs input reads terminal waiting", () => {
  assert.deepEqual(sessionFlowStage(card({ column: "needs_input" })), {
    stage: "terminal",
    state: "waiting",
  });
});

void test("result reads done only from agent_done on", () => {
  for (const column of ["agent_done", "in_review", "done"] as const) {
    assert.deepEqual(sessionFlowStage(card({ column })), {
      stage: "result",
      state: "done",
    });
  }
  for (const column of [
    "todo",
    "inbox",
    "in_progress",
    "needs_input",
    "parked",
  ] as const) {
    assert.notEqual(sessionFlowStage(card({ column })).state, "done");
  }
});

void test("parked reads terminal idle and anything else item idle", () => {
  assert.deepEqual(sessionFlowStage(card({ column: "parked" })), {
    stage: "terminal",
    state: "idle",
  });
  for (const column of ["todo", "inbox"] as const) {
    assert.deepEqual(sessionFlowStage(card({ column })), {
      stage: "item",
      state: "idle",
    });
  }
});

void test("the row shows only for a card with a session or a start attempt", () => {
  assert.equal(hasSessionFlow({}), false);
  assert.equal(hasSessionFlow({ activeSessionId: "" }), false);
  assert.equal(hasSessionFlow({ tmuxSession: "dsp-LOCAL-1" }), true);
  assert.equal(hasSessionFlow({ activeSessionId: "s-LOCAL-2" }), true);
  assert.equal(hasSessionFlow({ provisioningStep: "worktree" }), true);
  assert.equal(hasSessionFlow({ startError }), true);
});

void test("a start error wins over provisioning, which wins over a lost session", () => {
  assert.deepEqual(
    sessionFlowStage(
      card({
        column: "in_progress",
        startError,
        provisioningStep: "worktree",
        activeSessionId: "s-1",
      }),
    ),
    { stage: "agent", state: "failed" },
  );
  assert.deepEqual(
    sessionFlowStage(
      card({
        column: "needs_input",
        provisioningStep: "worktree",
        activeSessionId: "s-1",
      }),
    ),
    { stage: "agent", state: "working" },
  );
});

void test("an active session with no tmux session reads terminal lost though sessionLost is unset", () => {
  for (const column of ["in_progress", "needs_input", "done"] as const) {
    assert.deepEqual(
      sessionFlowStage(card({ column, activeSessionId: "s-1" })),
      { stage: "terminal", state: "lost" },
    );
  }
  assert.equal(isActiveSessionLost({ activeSessionId: "s-1" }), true);
  assert.equal(
    isActiveSessionLost({ activeSessionId: "s-1", tmuxSession: "dsp-1" }),
    false,
  );
  assert.equal(isActiveSessionLost({}), false);
});

void test("a Done card whose active session is stopped reads terminal stopped, not lost", () => {
  assert.deepEqual(
    sessionFlowStage(
      card({
        column: "done",
        activeSessionId: "s-1",
        sessionSummaries: [
          {
            id: "s-1",
            ordinal: 1,
            lost: true,
            active: true,
            createdAt: "2026-12-01T00:00:00.000Z",
            updatedAt: "2026-12-01T00:00:00.000Z",
            state: "stopped",
          },
        ],
      }),
    ),
    { stage: "terminal", state: "stopped" },
  );
});

void test("a live stream card has no tmux session and still reads as live", () => {
  const stream = {
    activeSessionId: "s-1",
    sessionRuntime: "stream" as const,
    column: "in_progress" as const,
  };
  assert.equal(isActiveSessionLost(stream), false);
  assert.deepEqual(sessionFlowStage(stream), {
    stage: "terminal",
    state: "working",
  });
  assert.equal(isActiveSessionLost({ ...stream, sessionLost: true }), true);
  assert.deepEqual(sessionFlowStage({ ...stream, sessionLost: true }), {
    stage: "terminal",
    state: "lost",
  });
  assert.equal(
    hasSessionFlow({ sessionRuntime: "stream", activeSessionId: "s-1" }),
    true,
  );
});

void test("a chat card's lamp reads the chat state, not the column", () => {
  const chat = {
    column: "in_progress" as const,
    activeSessionId: "s-1",
    sessionRuntime: "stream" as const,
  };
  assert.deepEqual(sessionFlowLamp({ ...chat, state: "idle" }), {
    prefix: "chat",
    label: "Idle",
    tone: "muted",
    pulse: false,
  });
  assert.deepEqual(sessionFlowLamp({ ...chat, state: "permission_prompt" }), {
    prefix: "chat",
    label: "Permission prompt",
    tone: "attention",
    pulse: false,
  });
  assert.equal(sessionFlowLamp({ ...chat, state: "working" }).pulse, true);
  assert.deepEqual(
    sessionFlowLamp({ ...chat, state: "idle", tmuxSession: "dsp-1" }),
    { prefix: "terminal", label: "Idle", tone: "muted", pulse: false },
  );
  assert.deepEqual(
    sessionFlowLamp({
      column: "in_progress",
      activeSessionId: "s-1",
      tmuxSession: "dsp-1",
      state: "idle",
    }),
    { prefix: "terminal", label: "working", tone: "neutral", pulse: true },
  );
});

void test("terminal loss takes priority over a parked state", () => {
  for (const sessionLost of [true, false]) {
    const parked = {
      column: "in_progress",
      activeSessionId: "s",
      state: "released",
      tmuxSession: sessionLost ? undefined : "t",
      sessionLost,
    } as const;
    assert.equal(isActiveSessionLost(parked), sessionLost);
    assert.equal(showsParkedLamp(parked), !sessionLost);
    assert.deepEqual(sessionFlowLamp(parked), {
      prefix: "terminal",
      label: sessionLost ? "lost" : "Parked",
      tone: sessionLost ? "error" : "muted",
      pulse: false,
    });
  }
});

void test("a released terminal hides Run and cannot promise a resume without history", () => {
  const ready = { ttydPort: 7681, activeSessionId: "s", tmuxSession: "t" };
  assert.equal(canRunInTerminal(ready), true);
  assert.equal(canRunInTerminal({ ...ready, groupId: "g" }), false);
  const released = { ...ready, state: "released" } as const;
  assert.equal(canRunInTerminal(released), false);
  assert.equal(parkedSessionNotice(released), undefined);
});

void test("Move to chat excludes an unsaved parked terminal", () => {
  const parked = {
    state: "released",
    activeSessionId: "s",
    tmuxSession: "term",
  } as const;
  assert.equal(showMoveToChat(parked, false), false);
  assert.equal(
    showMoveToChat({ ...parked, claudeSessionId: "saved" }, false),
    true,
  );
  assert.equal(showMoveToChat({ ...parked, state: "idle" }, true), false);
});

void test("the notice explains how to start again for a group member or Done card", () => {
  assert.equal(
    noConversationBody({ column: "done", groupId: "G-4" }, false),
    "This session can't be resumed. Unwind G-4 to To Do, then start another session.",
  );
  assert.equal(
    noConversationBody({ column: "done" }, false),
    "This session can't be resumed. Move the card to To Do to start another session.",
  );
});

void test("the notice names the active session only when its ordinal is known and another session is allowed", () => {
  const session = {
    id: "second",
    ordinal: 2,
    lost: true,
    active: true,
    createdAt: "",
    updatedAt: "",
  };
  const current = {
    column: "todo" as const,
    activeSessionId: "second",
    sessionSummaries: [
      { ...session, id: "first", ordinal: 1, active: false },
      session,
    ],
  };
  assert.equal(
    noConversationBody(current, true),
    "This session can't be resumed. Start another session and select Build on Session 2 to keep its commits. Uncommitted changes stay in this session's folder.",
  );
  assert.equal(
    noConversationBody({ ...current, activeSessionId: "missing" }, true),
    "This session can't be resumed. Start another session and select the Build on option to keep its commits. Uncommitted changes stay in this session's folder.",
  );
  assert.equal(
    noConversationBody(current, false),
    "This session can't be resumed.",
  );
});

void test("Reconnect requires a saved conversation only for parked terminals", () => {
  const parked = { state: "released", activeSessionId: "s" } as const;
  assert.equal(showTerminalReconnect(parked), false);
  assert.equal(
    showTerminalReconnect({ ...parked, claudeSessionId: "saved" }),
    true,
  );
  assert.equal(showTerminalReconnect({ ...parked, state: "idle" }), true);
  const member = { ...parked, claudeSessionId: "saved", groupId: "g" };
  assert.equal(showTerminalReconnect(member), false);
  assert.equal(showTerminalReconnect({ ...member, state: "idle" }), false);
});

void test("only the selected Codex tab starts a shared view and Claude keeps its existing request rules", () => {
  const session = {
    id: "s",
    active: true,
    ordinal: 1,
    lost: false,
    createdAt: "",
    updatedAt: "",
    agentLabel: "Codex",
  };
  const stream = {
    activeSessionId: "s",
    sessionRuntime: "stream" as const,
    sessionSummaries: [session],
    claudeSessionId: "thread",
  };
  assert.equal(codexTerminal(stream), true);
  assert.equal(needsTerminal(stream, "chat"), false);
  assert.equal(needsTerminal(stream, "terminal"), true);
  assert.equal(needsTerminal({ ...stream, ttydPort: 1234 }, "terminal"), false);
  assert.equal(codexTerminal({ ...stream, sessionLost: true }), false);
  assert.equal(codexTerminal({ ...stream, claudeSessionId: undefined }), false);
  const claude = {
    ...stream,
    sessionSummaries: [{ ...session, agentLabel: "Claude" }],
  };
  assert.equal(codexTerminal(claude), false);
  for (const tab of ["chat", "terminal"] as const) {
    assert.equal(needsTerminal(claude, tab), false);
    assert.equal(
      needsTerminal({ ...claude, tmuxSession: "dsp-one" }, tab),
      true,
    );
  }
});

void test("switching from a Claude terminal to a Codex sibling without a port selects chat", () => {
  const summary = {
    id: "second",
    agentLabel: "Codex",
    active: true,
    ordinal: 2,
    lost: false,
    createdAt: "",
    updatedAt: "",
  };
  const card = {
    activeSessionId: "second",
    sessionRuntime: "stream" as const,
    sessionSummaries: [summary],
    claudeSessionId: "thread",
  };
  const previous = { id: "first", ready: false };
  assert.equal(resetCodexTab(card, previous), true);
  assert.equal(resetCodexTab({ ...card, ttydPort: 3456 }, previous), false);
  assert.equal(resetCodexTab(card, { id: "second", ready: false }), false);
  assert.equal(resetCodexTab(card, { id: "second", ready: true }), true);
  assert.equal(
    resetCodexTab(
      { ...card, terminalError: { variant: "died" } },
      { id: "second", ready: true },
    ),
    false,
  );
  assert.equal(
    resetCodexTab(
      { ...card, sessionSummaries: [{ ...summary, agentLabel: "Claude" }] },
      previous,
    ),
    false,
  );
});
