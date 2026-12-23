import test, { mock, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import {
  holdTestQuestion,
  holdTestPermission,
  permissionPost,
} from "../../test-support/held-question.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../../shared/board-key.js";
import { chatStatus } from "../../../shared/chat-view.js";
import type { BoardKey } from "../../../shared/types.js";
import type { RuleStep } from "../../test-support/in-progress-rule.js";
import type { PendingEntry } from "../../modules/card-status/index.js";
import { startedGroup } from "../../test-support/group-fixtures.js";

isolateEnv();
const { redactCard, store } = await import("../../store/board.store.js");
const { applyHookEvent } = await import("./hook-events.js");
const { questionOpen } = await import("../../modules/questions/index.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });

async function cardWithSession(title: string) {
  await store.load();
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = store.getCard(created.id)!;
  return { cardId: card.id, sessionId: card.activeSessionId! };
}

const nodesOf = (cardId: string, sessionId: string) =>
  store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)
    ?.claudeSessions;

void test("applyHookEvent appends a node per distinct session_id and logs no mismatch", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-nodes");
  const warn = mock.method(console, "warn", () => undefined);
  try {
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "Unknown",
      session_id: "conv-first",
    });
    assert.deepEqual(
      nodesOf(cardId, sessionId)?.map((n) => n.id),
      ["conv-first"],
    );
    assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-first");

    await new Promise((r) => setTimeout(r, 2));
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "Unknown",
      session_id: "conv-after-clear",
    });
    assert.deepEqual(
      nodesOf(cardId, sessionId)?.map((n) => n.id),
      ["conv-first", "conv-after-clear"],
    );
    assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-after-clear");

    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "Unknown",
      session_id: "conv-after-clear",
    });
    assert.equal(
      nodesOf(cardId, sessionId)?.length,
      2,
      "known id, no new node",
    );
  } finally {
    warn.mock.restore();
  }
  assert.equal(
    warn.mock.calls.some((c) =>
      /mismatch/i.test(c.arguments.map(String).join(" ")),
    ),
    false,
  );
});

void test("applyHookEvent ignores a malformed session_id and an unresolvable session", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-bad");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Unknown",
    session_id: "bad id with spaces",
  });
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Unknown",
    session_id: "x".repeat(257),
  });
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Unknown",
    session_id: 42,
  });
  assert.equal(nodesOf(cardId, sessionId), undefined);
  assert.equal(store.getCard(cardId)?.claudeSessionId, undefined);

  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Unknown",
    session_id: "y".repeat(256),
  });
  assert.equal(nodesOf(cardId, sessionId)?.length, 1, "256 chars is accepted");

  await applyHookEvent(cardId, "ghost-session", {
    hook_event_name: "Unknown",
    session_id: "conv-orphan",
  });
  assert.equal(nodesOf(cardId, sessionId)?.length, 1);
  assert.equal(
    store.getCard(cardId)?.sessions?.some((s) => s.id === "ghost-session"),
    false,
  );
});

void test("a session_id that starts with a dash is not stored, so it cannot become a CLI flag", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-dash");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Unknown",
    session_id: "conv-safe",
  });
  for (const bad of ["--dangerously-skip-permissions", "-x", "-"]) {
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "Unknown",
      session_id: bad,
    });
  }
  assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-safe");
  assert.equal(nodesOf(cardId, sessionId)?.length, 1);
});

void test("applyHookEvent on one session never touches a sibling session's nodes", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-sibling");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Unknown",
    session_id: "conv-primary",
  });
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  await applyHookEvent(cardId, reserved!.sessionId, {
    hook_event_name: "Unknown",
    session_id: "conv-second",
  });
  assert.deepEqual(
    nodesOf(cardId, sessionId)?.map((n) => n.id),
    ["conv-primary"],
  );
  assert.deepEqual(
    nodesOf(cardId, reserved!.sessionId)?.map((n) => n.id),
    ["conv-second"],
  );
  assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-primary");
});

void test("a Stop hook with a DONE marker leaves a parked card parked and records the marker", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-parked-stop");
  await store.moveCardManual(cardId, "parked");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    session_id: "conv-parked",
    last_assistant_message:
      "all wrapped up\nDISPATCH_STATUS: DONE - shipped it",
  });
  const card = store.getCard(cardId)!;
  assert.equal(card.column, "parked");
  assert.ok(card.lastMarker, "marker consumed, key recorded");
  assert.ok(
    store
      .listEvents(DEFAULT_BOARD_KEY, cardId, 50)
      .every((e) => e.type !== "status_agent_done"),
    "no status event while parked",
  );
});

void test("a UserPromptSubmit hook moves a parked card to in_progress", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-parked-prompt");
  await store.moveCardManual(cardId, "parked");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "UserPromptSubmit",
    session_id: "conv-parked-prompt",
  });
  assert.equal(store.getCard(cardId)?.column, "in_progress");
});

void test("SessionStart ranks conversations by start: a late Stop of an older one keeps the newer, a resume start brings the older back", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-start-order");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "SessionStart",
    session_id: "conv-a",
    source: "startup",
  });
  await new Promise((r) => setTimeout(r, 2));
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "SessionStart",
    session_id: "conv-b",
    source: "clear",
  });
  await new Promise((r) => setTimeout(r, 2));
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    session_id: "conv-a",
    last_assistant_message: "late",
  });
  assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-b");
  assert.ok(nodesOf(cardId, sessionId)?.every((n) => n.startedAt != null));

  await new Promise((r) => setTimeout(r, 2));
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "SessionStart",
    session_id: "conv-a",
    source: "resume",
  });
  assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-a");
});

void test("UserPromptSubmit, Stop and StopFailure set the turn state; the pane channel records none", async () => {
  const { recordedTurnState } = await import("./session-turn.js");
  const { cardId, sessionId } = await cardWithSession("hook-turn");
  try {
    assert.equal(recordedTurnState(cardId, sessionId), "unknown");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "UserPromptSubmit",
    });
    assert.equal(recordedTurnState(cardId, sessionId), "busy");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "Stop",
      last_assistant_message: "done",
    });
    assert.equal(recordedTurnState(cardId, sessionId), "idle");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "StopFailure",
      error: "rate_limit",
    });
    assert.equal(recordedTurnState(cardId, sessionId), "limit");

    setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "UserPromptSubmit",
    });
    assert.equal(recordedTurnState(cardId, sessionId), "limit");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "SessionStart",
      session_id: "conv-pane",
    });
    assert.equal(nodesOf(cardId, sessionId)?.length ?? 0, 0);
  } finally {
    setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
  }
});

void test("the first SessionStart latches hook routing for its own session only, so the pane watcher yields at startup", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-latch");
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  await store.mintHookChannel(
    cardId,
    "latch-token-primary-0123456789",
    sessionId,
  );
  await store.mintHookChannel(
    cardId,
    "latch-token-reserved-0123456789",
    reserved!.sessionId,
  );
  const latchOf = (id: string) =>
    store.getCard(cardId)?.sessions?.find((s) => s.id === id)?.hookRoutedAt;
  assert.equal(latchOf(sessionId), undefined);

  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "SessionStart",
    session_id: "conv-latch",
    source: "startup",
  });
  const stamped = latchOf(sessionId);
  assert.equal(typeof stamped, "string");
  assert.equal(latchOf(reserved!.sessionId), undefined);

  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    session_id: "conv-latch",
  });
  assert.equal(latchOf(sessionId), stamped, "the latch is written once");
});

void test("a SessionStart under the pane channel latches nothing", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-latch-pane");
  await store.mintHookChannel(cardId, "latch-token-pane-0123456789", sessionId);
  try {
    setHooksRuntime({ capable: true, port: 1, statusChannel: "pane" });
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "SessionStart",
      session_id: "conv-latch-pane",
      source: "startup",
    });
    assert.equal(
      store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)
        ?.hookRoutedAt,
      undefined,
    );
  } finally {
    setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
  }
});

const columnOf = (cardId: string) => store.getCard(cardId)?.column;

void test("a subagent AskUserQuestion leaves the card in progress", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-subagent-pause");
  assert.equal(columnOf(cardId), "in_progress");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_subagent",
    agent_id: "a0473ff8813982962",
    agent_type: "review-edge-cases",
  });
  assert.equal(columnOf(cardId), "in_progress");
  assert.equal(store.getCard(cardId)?.lastMarker, undefined);
});

void test("a main-session AskUserQuestion that fails flips the card back", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-pause-failure");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_failed",
  });
  assert.equal(columnOf(cardId), "needs_input");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUseFailure",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_failed",
    error: "no dialog",
  });
  assert.equal(columnOf(cardId), "in_progress");
});

void test("main-session tool output after a pause-tool marker flips the card back, a bare Stop keeps it", async () => {
  for (const { column, ...next } of [
    {
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      column: "in_progress",
    },
    {
      hook_event_name: "Stop",
      last_assistant_message: "still working",
      column: "needs_input",
    },
  ]) {
    const { cardId, sessionId } = await cardWithSession(
      `hook-ran-on-${next.hook_event_name}`,
    );
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "PreToolUse",
      tool_name: "AskUserQuestion",
      tool_use_id: `toolu_${next.hook_event_name}`,
    });
    assert.equal(columnOf(cardId), "needs_input");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      agent_id: "a-subagent",
    });
    assert.equal(columnOf(cardId), "needs_input", "subagent output is ignored");
    await applyHookEvent(cardId, sessionId, next);
    assert.equal(columnOf(cardId), column, next.hook_event_name);
  }
});

void test("main-session tool output after a text NEEDS_INPUT marker proves a running turn and flips the card back", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-text-pause");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    last_assistant_message: "DISPATCH_STATUS: NEEDS_INPUT - pick a name",
  });
  assert.equal(columnOf(cardId), "needs_input");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
  });
  assert.equal(columnOf(cardId), "in_progress");
});

const LOOP_BOARD = parseBoardKey("HKL") as BoardKey;
const SLUG = "hkl-174";
const DONE_TEXT = `All phases are green.\nDISPATCH_STATUS: DONE - ${SLUG} built`;
const PROMISE_DONE_TEXT = `All phases are green.\n<promise>RALPH COMPLETE ${SLUG}</promise>\nDISPATCH_STATUS: DONE - ${SLUG} built`;

async function loopBoard(supervisor: "on" | "off"): Promise<void> {
  await store.load();
  if (!store.getBoard(LOOP_BOARD)) {
    await store.createBoard({
      key: LOOP_BOARD,
      name: "Hook loop",
      workspaceRoot: "/hkl/sessions",
      repositories: [],
      linearTeamKeys: [],
    });
  }
  await store.setBoardPolicy(LOOP_BOARD, {
    ...store.getBoard(LOOP_BOARD)!.policy,
    supervisor,
  });
}

async function loopCardOn(
  title: string,
  opts: { supervisor?: "on" | "off"; phases: number | "none" },
) {
  await loopBoard(opts.supervisor ?? "on");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `${title}-`));
  const engine = path.join(root, ".claude", "ralph-loop.local.md");
  const prd = path.join(root, "plan", ".planning", "prds", "demo.md");
  fs.mkdirSync(path.dirname(engine), { recursive: true });
  const head = `---\nactive: true\niteration: 1\nsession_id: sess-174\ncompletion_promise: "RALPH COMPLETE ${SLUG}"\n---\n`;
  if (opts.phases === "none") {
    fs.writeFileSync(engine, `${head}Keep going until the work is done.\n`);
  } else {
    const feature = path.join(root, "plan", ".planning", SLUG);
    fs.mkdirSync(path.dirname(prd), { recursive: true });
    fs.mkdirSync(feature, { recursive: true });
    fs.writeFileSync(
      engine,
      `${head}Execute the PRD at ${prd} per the ralph-loop skill.\n`,
    );
    fs.writeFileSync(
      prd,
      "# HKL 174\n\n### Phase 1: One\n\n### Phase 2: Two\n",
    );
    fs.writeFileSync(
      path.join(feature, "state.md"),
      [
        "phase 1 One GREEN 2026-10-16T04:00:00Z gate=pass",
        "phase 2 Two GREEN 2026-10-16T05:00:00Z gate=pass",
      ]
        .slice(0, opts.phases)
        .join("\n") + "\n",
    );
  }
  const created = await store.createLocalCard(LOOP_BOARD, title, "");
  await store.setCardLaunch(created.id, { direction: "ship it" });
  await store.completeStart(created.id, undefined, {
    workspacePath: root,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = store.getCard(created.id)!;
  return { cardId: card.id, sessionId: card.activeSessionId!, engine };
}

const closeRows = (cardId: string) =>
  store
    .listOrchestrationEvents(LOOP_BOARD, 0, 500)
    .filter((e) => e.cardId === cardId && e.kind === "supervisor_action");

const stop = (cardId: string, sessionId: string, message: string) =>
  applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    last_assistant_message: message,
  });

void test("a Stop DONE marker closes the engine file of a complete loop with done_marker", async () => {
  const { cardId, sessionId, engine } = await loopCardOn("hook-close", {
    phases: 2,
  });
  await stop(cardId, sessionId, DONE_TEXT);
  assert.equal(fs.existsSync(engine), false);
  assert.match(
    fs.readFileSync(`${engine}.done`, "utf8"),
    /^closed_reason: done_marker$/m,
  );
  assert.equal(closeRows(cardId).length, 1);
  assert.equal(closeRows(cardId)[0].data.action, "close_loop");
  assert.equal(closeRows(cardId)[0].data.result, "closed");
  assert.equal(store.getCard(cardId)?.loopProgress?.engine?.closed, true);
});

void test("a Stop DONE marker with the promise line closes a single PRD loop that has no phase model", async () => {
  const { cardId, sessionId, engine } = await loopCardOn("hook-no-phases", {
    phases: "none",
  });
  await stop(cardId, sessionId, PROMISE_DONE_TEXT);
  assert.equal(fs.existsSync(`${engine}.done`), true);
  assert.equal(closeRows(cardId).length, 1);
});

void test("a bare Stop DONE marker closes nothing on a loop with no phase model", async () => {
  const { cardId, sessionId, engine } = await loopCardOn(
    "hook-no-phases-bare",
    {
      phases: "none",
    },
  );
  await stop(cardId, sessionId, DONE_TEXT);
  assert.equal(fs.existsSync(engine), true);
  assert.equal(closeRows(cardId).length, 0);
});

void test("a Stop DONE marker closes nothing while phases are left", async () => {
  const { cardId, sessionId, engine } = await loopCardOn("hook-running", {
    phases: 1,
  });
  await stop(cardId, sessionId, DONE_TEXT);
  assert.equal(fs.existsSync(engine), true);
  assert.equal(closeRows(cardId).length, 0);
});

void test("a Stop DONE marker from a session that is not the active one closes nothing", async () => {
  const { cardId, sessionId, engine } = await loopCardOn("hook-other", {
    phases: 2,
  });
  await stop(cardId, `${sessionId}-other`, DONE_TEXT);
  assert.equal(fs.existsSync(engine), true);
  assert.equal(closeRows(cardId).length, 0);
});

void test("a Stop DONE marker on a board with the supervisor off closes nothing", async () => {
  const { cardId, sessionId, engine } = await loopCardOn("hook-off", {
    phases: 2,
    supervisor: "off",
  });
  await stop(cardId, sessionId, DONE_TEXT);
  assert.equal(fs.existsSync(engine), true);
  assert.equal(closeRows(cardId).length, 0);
});

void test("a Stop NEEDS_INPUT marker closes nothing", async () => {
  const { cardId, sessionId, engine } = await loopCardOn("hook-needs", {
    phases: 2,
  });
  await stop(cardId, sessionId, "DISPATCH_STATUS: NEEDS_INPUT - pick a name");
  assert.equal(fs.existsSync(engine), true);
  assert.equal(closeRows(cardId).length, 0);
});

void test("a tool that ends beside a held question keeps the card waiting", async (t) => {
  const { cardId, sessionId } = await cardWithSession("held-parallel");
  const ask = {
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_1",
  };
  await applyHookEvent(cardId, sessionId, ask);
  const held = await holdTestQuestion(t, cardId, sessionId);
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Read",
    tool_use_id: "toolu_2",
  });
  assert.equal(columnOf(cardId), "needs_input");
  await held.end();
});

for (const body of [
  { hook_event_name: "Stop" },
  { hook_event_name: "StopFailure" },
  { hook_event_name: "UserPromptSubmit" },
  { hook_event_name: "SessionStart" },
]) {
  void test(`a ${body.hook_event_name} of the main session ends its held question, one of a subagent does not`, async (t) => {
    const { cardId, sessionId } = await cardWithSession(
      `held-${body.hook_event_name}`,
    );
    const held = await holdTestQuestion(t, cardId, sessionId);
    await applyHookEvent(cardId, sessionId, { ...body, agent_id: "a1" });
    assert.equal(questionOpen(sessionId), true);
    await applyHookEvent(cardId, sessionId, body);
    assert.equal(questionOpen(sessionId), false);
    assert.equal((await held.reply).status, 204);
    await held.end();
  });
}

const {
  ARMED_WAKE,
  assertRule,
  endedPane,
  fakeSessionList,
  playSteps,
  PROMPT,
  runningTask,
  stopStep,
} = await import("../../test-support/in-progress-rule.js");
fakeSessionList();

const { startCardStatus } = await import("../../modules/card-status/index.js");

const pendingOf = (cardId: string, sessionId: string) =>
  store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)?.pendingWork;

void test("a SubagentStop never cancels the idle check of the main session and keeps the conversation id", async () => {
  const { cardId, sessionId } = await cardWithSession("sub-keeps-check");
  mock.timers.enable({ apis: ["setTimeout"] });
  let reads = 0;
  const stop = startCardStatus({
    readSession: () => {
      reads += 1;
      return Promise.resolve({ status: "idle" });
    },
    dispatchWorks: () => false,
    delayMs: 5_000,
  });
  try {
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "Stop",
      session_id: "conv-sub-check",
      last_assistant_message: "Done here.",
      background_tasks: [],
      session_crons: [],
    });
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "SubagentStop",
      session_id: "conv-sub-check",
      agent_id: "task-foreground",
      background_tasks: [],
      session_crons: [],
    });
    mock.timers.tick(5_000);
    for (let i = 0; i < 4; i++) {
      await new Promise((resolve) => setImmediate(resolve));
      await store.clearNotice("no-such-card");
    }
    assert.equal(reads, 1);
    assert.equal(columnOf(cardId), "needs_input");
    assert.equal(store.getCard(cardId)?.claudeSessionId, "conv-sub-check");
  } finally {
    stop();
    mock.timers.reset();
    fakeSessionList();
  }
});

for (const [word, column] of [
  ["DISPATCH_STATUS: NEEDS_INPUT - pick a name", "needs_input"],
  ["DISPATCH_STATUS: DONE - built it", "agent_done"],
] as const) {
  void test(`a SubagentStop on a ${column} card does not move it back`, async () => {
    const ids = await cardWithSession(`sub-attention-${column}`);
    await playSteps(ids, [PROMPT, stopStep(word), { expect: column }]);
    await applyHookEvent(ids.cardId, ids.sessionId, {
      hook_event_name: "SubagentStop",
      agent_id: "task-subagent",
      background_tasks: [],
      session_crons: [],
    });
    assert.equal(columnOf(ids.cardId), column);
  });
}

for (const word of [
  "DISPATCH_STATUS: DONE - built it",
  "DISPATCH_STATUS: NEEDS_INPUT - pick a name",
]) {
  void test(`a status word in the subagent's last message is not read as the session's word: ${word.slice(17, 30)}`, async () => {
    const ids = await cardWithSession(`sub-word-${word.length}`);
    await playSteps(ids, [PROMPT]);
    await applyHookEvent(ids.cardId, ids.sessionId, {
      hook_event_name: "SubagentStop",
      agent_id: "task-subagent",
      last_assistant_message: word,
      background_tasks: [],
      session_crons: [],
    });
    assert.equal(columnOf(ids.cardId), "in_progress");
    assert.equal(
      store.getCard(ids.cardId)?.sessions?.find((s) => s.id === ids.sessionId)
        ?.lastMarker,
      undefined,
    );
  });
}

void test("a foreground SubagentStop in a running turn changes nothing", async () => {
  const ids = await cardWithSession("sub-foreground");
  await playSteps(ids, [PROMPT]);
  await applyHookEvent(ids.cardId, ids.sessionId, {
    hook_event_name: "SubagentStop",
    agent_id: "task-foreground",
    background_tasks: [],
    session_crons: [],
  });
  assert.equal(columnOf(ids.cardId), "in_progress");
  assert.equal(pendingOf(ids.cardId, ids.sessionId), undefined);
});

void test("a SubagentStop after a main Stop drops the entry of its agent from the pending work", async () => {
  const ids = await cardWithSession("sub-refresh");
  await playSteps(ids, [
    PROMPT,
    stopStep("Two reviews run.", {
      background_tasks: [
        runningTask("subagent"),
        { ...runningTask("subagent"), id: "task-two" },
      ],
    }),
  ]);
  assert.equal(pendingOf(ids.cardId, ids.sessionId)?.agents, 2);
  await applyHookEvent(ids.cardId, ids.sessionId, {
    hook_event_name: "SubagentStop",
    agent_id: "task-subagent",
    background_tasks: [{ ...runningTask("subagent"), id: "task-two" }],
    session_crons: [],
  });
  assert.equal(pendingOf(ids.cardId, ids.sessionId)?.agents, 1);
  assert.equal(columnOf(ids.cardId), "in_progress");
});

interface RuleRow {
  name: string;
  steps: RuleStep[];
  works: boolean;
  todo?: string;
}

const dialog = (tool: string): RuleStep => ({
  event: {
    hook_event_name: "PreToolUse",
    tool_name: tool,
    tool_use_id: `toolu_rule_${tool}`,
  },
});
const NEEDS_NAME = stopStep("DISPATCH_STATUS: NEEDS_INPUT - pick a name");
const BUILT = stopStep("DISPATCH_STATUS: DONE - built the list");

const ENDED_ROWS: RuleRow[] = [
  ...Object.entries({
    "plain text": "I changed the two files.",
    "the unknown word FIXES PUSHED":
      "DISPATCH_STATUS: FIXES PUSHED - round two",
    "the unknown word WORKING": "DISPATCH_STATUS: WORKING - on the list",
    "a bold DONE line": "**DISPATCH_STATUS: DONE - built the list**",
    "a lower case DONE line": "dispatch_status: done - built the list",
    "a colon after DONE": "DISPATCH_STATUS: DONE: built the list",
    "a plain text question": "Which of the two names do you want?",
  }).map(([what, text]) => ({
    name: `a turn that ends with ${what}`,
    steps: [PROMPT, stopStep(text)],
    works: false,
  })),
  {
    name: "the same NEEDS_INPUT line again after a user reply",
    steps: [
      NEEDS_NAME,
      { expect: "needs_input" },
      PROMPT,
      { expect: "in_progress" },
      NEEDS_NAME,
    ],
    works: false,
  },
  {
    name: "the same DONE line again after a drag back and a prompt",
    steps: [
      BUILT,
      { expect: "agent_done" },
      { drag: "in_progress" },
      { expect: "in_progress" },
      PROMPT,
      BUILT,
    ],
    works: false,
  },
  ...["AskUserQuestion", "ExitPlanMode"].map((tool) => ({
    name: `a turn that ends with plain text after ${tool}`,
    steps: [
      PROMPT,
      dialog(tool),
      { expect: "needs_input" } as const,
      stopStep("I will leave it as it is."),
    ],
    works: false,
  })),
  ...["AskUserQuestion", "ExitPlanMode"].map((tool) => ({
    name: `an open ${tool} dialog`,
    steps: [PROMPT, dialog(tool)],
    works: false,
  })),
  {
    name: "a turn that the user interrupts",
    steps: [
      PROMPT,
      {
        event: {
          hook_event_name: "Interrupt",
          source: "user",
          reason: "stop",
        },
      },
    ],
    works: false,
    todo: "no handler reads an interrupt",
  },
  {
    name: "a permission request that waits for the user",
    steps: [
      PROMPT,
      {
        event: {
          hook_event_name: "PermissionRequest",
          tool_name: "Bash",
          tool_input: { command: "make clean" },
        },
      },
    ],
    works: false,
  },
  ...["server_error", "authentication_failed"].map((error) => ({
    name: `a turn that ends with the API error ${error}`,
    steps: [PROMPT, { event: { hook_event_name: "StopFailure", error } }],
    works: false,
    todo: "a failed turn writes the turn state only",
  })),
  {
    name: "a clear with no new prompt",
    steps: [
      {
        event: {
          hook_event_name: "SessionStart",
          source: "clear",
          session_id: "conv-rule-clear",
        },
      },
    ],
    works: false,
    todo: "a session start never moves the card",
  },
  {
    name: "a compaction after the turn ended",
    steps: [
      PROMPT,
      stopStep("I changed the two files."),
      {
        event: {
          hook_event_name: "SessionStart",
          source: "compact",
          session_id: "conv-rule-compact",
        },
      },
    ],
    works: false,
  },
  {
    name: "a background subagent that ends with no new turn",
    steps: [
      PROMPT,
      stopStep("The review runs.", {
        background_tasks: [runningTask("subagent")],
      }),
      { expect: "in_progress" },
      {
        event: {
          hook_event_name: "SubagentStop",
          agent_id: "task-subagent",
          agent_type: "general-purpose",
          background_tasks: [],
          session_crons: [],
        },
      },
      {
        watchdog: { status: "idle", pane: endedPane("The review runs.") },
      },
    ],
    works: false,
  },
];

const WORKING_ROWS: RuleRow[] = [
  {
    name: "a compaction in the middle of a turn",
    steps: [
      PROMPT,
      {
        event: {
          hook_event_name: "SessionStart",
          source: "compact",
          session_id: "conv-rule-mid-turn",
        },
      },
      { event: { hook_event_name: "PostToolUse", tool_name: "Bash" } },
    ],
    works: true,
  },
  ...(["subagent", "shell", "monitor"] as const).map((type) => ({
    name: `a turn that ends while a background ${type} runs`,
    steps: [
      PROMPT,
      stopStep("It runs in the background.", {
        background_tasks: [runningTask(type)],
      }),
    ],
    works: true,
  })),
  {
    name: "a turn that ends while a scheduled wake is armed",
    steps: [
      PROMPT,
      stopStep("I look again later.", { session_crons: [ARMED_WAKE] }),
    ],
    works: true,
  },
  {
    name: "a turn that ends with a question mark while a background shell runs",
    steps: [
      PROMPT,
      stopStep("The suite runs. What will it find?", {
        background_tasks: [runningTask("shell")],
      }),
    ],
    works: true,
  },
  {
    name: "a new turn after DONE that a background task starts with a prompt event",
    steps: [BUILT, { expect: "agent_done" }, PROMPT],
    works: true,
  },
  {
    name: "a new turn after DONE that shows only a tool event",
    steps: [
      stopStep("DISPATCH_STATUS: DONE - built the list", {
        background_tasks: [runningTask("shell")],
      }),
      { expect: "agent_done" },
      { event: { hook_event_name: "PostToolUse", tool_name: "Bash" } },
    ],
    works: true,
  },
];

for (const [i, row] of [...ENDED_ROWS, ...WORKING_ROWS].entries()) {
  void test(
    `supervisor off: ${row.name} ${row.works ? "keeps the card in" : "takes the card out of"} In progress`,
    { todo: row.todo },
    async () => {
      const ids = await cardWithSession(`hook-rule-${i}`);
      assert.equal(
        store.getBoard(DEFAULT_BOARD_KEY)?.policy.supervisor,
        "off",
        "setup: supervisor off",
      );
      assert.equal(columnOf(ids.cardId), "in_progress", "setup: start column");
      await playSteps(ids, row.steps);
      assertRule(ids.cardId, row.works);
    },
  );
}

void test("supervisor off: a loop turn that ends with the promise line and no DONE line takes the card out of In progress", async () => {
  const ids = await loopCardOn("hook-rule-promise", {
    phases: 2,
    supervisor: "off",
  });
  assert.equal(columnOf(ids.cardId), "in_progress", "setup: start column");
  await playSteps(ids, [
    PROMPT,
    stopStep(`<promise>RALPH COMPLETE ${SLUG}</promise>`),
  ]);
  assertRule(ids.cardId, false);
});

void test("a DONE line of one session keeps the card in In progress while its other session runs a turn", async () => {
  const { cardId, sessionId } = await cardWithSession("hook-rule-sibling");
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  assert.ok(reserved, "setup: second session");
  await store.completeStart(cardId, reserved.sessionId, {
    workspacePath: "/tmp/ws-hook-rule-sibling-2",
    tmuxSession: "dsp-hook-rule-sibling-2",
    branch: "hook-rule-sibling-2",
  });
  await playSteps({ cardId, sessionId }, [PROMPT]);
  await playSteps({ cardId, sessionId: reserved.sessionId }, [
    PROMPT,
    { expect: "in_progress" },
    BUILT,
  ]);
  assertRule(cardId, true);
});

for (const row of [
  { name: "plain text", step: stopStep("Both are built.") },
  { name: "a DONE line", step: BUILT },
]) {
  void test(`a group turn that ends with ${row.name} takes each member out of In progress`, async () => {
    const { g, a, b } = await startedGroup(store);
    for (const id of [g.id, a.id, b.id])
      assert.equal(columnOf(id), "in_progress", "setup: start column");
    await playSteps({ cardId: g.id, sessionId: g.activeSessionId! }, [
      PROMPT,
      row.step,
    ]);
    for (const id of [a.id, b.id]) assertRule(id, false);
  });
}

const RM = { command: "rm -rf build" };

const noticed: (string | null | undefined)[] = [];
store.on("activity", (e: { type: string; cardId?: string | null }) => {
  if (e.type === "status_needs_input") noticed.push(e.cardId);
});
const needsInputEvents = (cardId: string): number =>
  noticed.filter((id) => id === cardId).length;

const ask = (extra: Record<string, unknown> = {}) => ({
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: RM,
  ...extra,
});

void test("a permission request moves the card to Needs input with one notice and the tool name", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-open");
  await applyHookEvent(cardId, sessionId, ask());
  const card = store.getCard(cardId)!;
  assert.equal(card.column, "needs_input");
  assert.equal(card.statusReason, "waiting on permission for Bash");
  assert.equal(needsInputEvents(cardId), 1);
});

void test("the tool run that was approved moves the card back, another tool run does not", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-close");
  await applyHookEvent(cardId, sessionId, ask());
  for (const other of [
    { tool_name: "Read", tool_input: { file_path: "/a" } },
    { tool_name: "Bash", tool_input: { command: "ls" } },
    { tool_name: "Bash", tool_input: RM, agent_id: "agent-1" },
  ]) {
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "PostToolUse",
      ...other,
    });
    assert.equal(store.getCard(cardId)?.column, "needs_input");
  }
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: RM,
  });
  assert.equal(store.getCard(cardId)?.column, "in_progress");
});

void test("a failed run of the approved tool and the end of the turn also move the card back", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-fail");
  await applyHookEvent(cardId, sessionId, ask());
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUseFailure",
    tool_name: "Bash",
    tool_input: RM,
  });
  assert.equal(store.getCard(cardId)?.column, "in_progress");
  await applyHookEvent(cardId, sessionId, ask());
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    last_assistant_message: "I did not delete it.",
  });
  assert.equal(store.getCard(cardId)?.column, "in_progress");
});

void test("two permission requests in a row give two notices, a subagent request included", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-two");
  await applyHookEvent(cardId, sessionId, ask());
  await applyHookEvent(cardId, sessionId, ask({ agent_id: "agent-1" }));
  assert.equal(needsInputEvents(cardId), 2);
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: RM,
  });
  assert.equal(store.getCard(cardId)?.column, "needs_input");
});

void test("a pause tool gives one notice, from its PreToolUse event only", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-pause-tool");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PreToolUse",
    tool_name: "ExitPlanMode",
    tool_use_id: "toolu_1",
  });
  await applyHookEvent(cardId, sessionId, ask({ tool_name: "ExitPlanMode" }));
  assert.equal(needsInputEvents(cardId), 1);
});

void test("an answered question does not move a card that waits for a permission", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-in-question");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_q",
  });
  await applyHookEvent(cardId, sessionId, ask());
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_q",
  });
  assert.equal(store.getCard(cardId)?.column, "needs_input");
});

void test("a text NEEDS_INPUT line after a permission request is not cleared by the tool run", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-text-marker");
  await applyHookEvent(cardId, sessionId, ask());
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "Stop",
    last_assistant_message: "DISPATCH_STATUS: NEEDS_INPUT - choose a name",
  });
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: RM,
  });
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  assert.equal(store.getCard(cardId)?.statusReason, "choose a name");
});

void test("a very long command and a tool name with control characters never reach the notice", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-control");
  await applyHookEvent(
    cardId,
    sessionId,
    ask({
      tool_name: "Bash\u001b[2J",
      tool_input: { command: `rm ${"a".repeat(200_000)}\u001b[31m` },
    }),
  );
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  assert.equal(
    store.getCard(cardId)?.statusReason,
    "waiting on permission for a tool",
  );
});

void test("a permission that ends while an older question is open leaves the card in Needs input until the answer", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-over-question");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_q",
  });
  const asked = store.getCard(cardId)?.statusReason;
  await applyHookEvent(cardId, sessionId, ask({ agent_id: "agent-1" }));
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: RM,
    agent_id: "agent-1",
  });
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  assert.equal(store.getCard(cardId)?.statusReason, asked);
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_q",
  });
  assert.equal(store.getCard(cardId)?.column, "in_progress");
});

void test("an answered permission puts the replaced marker back", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-marker");
  await store.clearLastMarker(cardId, sessionId, "NEEDS_INPUT old line");
  await applyHookEvent(cardId, sessionId, ask());
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: RM,
  });
  assert.equal(store.getCard(cardId)?.column, "in_progress");
  assert.equal(store.getCard(cardId)?.lastMarker, "NEEDS_INPUT old line");
});

async function secondSession(cardId: string, title: string) {
  const reserved = await store.reserveNewSession(
    cardId,
    store.getCard(cardId)!.identifier,
  );
  const sessionId = reserved!.sessionId;
  await store.completeStart(cardId, sessionId, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  return sessionId;
}

const ranRm = {
  hook_event_name: "PostToolUse",
  tool_name: "Bash",
  tool_input: RM,
};

void test("an answered question of one session does not block the answered permission of another", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-sibling-old");
  for (const hook_event_name of ["PreToolUse", "PostToolUse"])
    await applyHookEvent(cardId, sessionId, {
      hook_event_name,
      tool_name: "AskUserQuestion",
      tool_use_id: "toolu_s",
    });
  const other = await secondSession(cardId, "perm-sibling-new");
  await applyHookEvent(cardId, other, ask());
  assert.equal(store.getCard(cardId)?.column, "needs_input");
  await applyHookEvent(cardId, other, ranRm);
  assert.equal(store.getCard(cardId)?.column, "in_progress");
});

void test("a card chat that waits for a permission holds the card when another session is answered", async () => {
  const { cardId, sessionId } = await cardWithSession("perm-chat-sibling");
  const other = await secondSession(cardId, "perm-chat-sibling-b");
  await applyHookEvent(cardId, sessionId, ask());
  await store.setSessionRuntime(cardId, sessionId, "stream");
  await store.detachSessionTerminal(cardId, sessionId);
  await store.setSessionStateIfSession(cardId, sessionId, "permission_prompt");
  await applyHookEvent(cardId, other, ask());
  await applyHookEvent(cardId, other, ranRm);
  assert.equal(store.getCard(cardId)?.column, "needs_input");
});

const { permissionWaitOf } = await import("../../modules/card-status/index.js");

const saDELAY = 5_000;
const saCONV = "conv-sub";

let saStop: (() => void) | undefined;

function subTest(name: string, fn: () => Promise<void>) {
  void test(name, async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      await fn();
    } finally {
      saStop?.();
      saStop = undefined;
      mock.timers.reset();
      fakeSessionList();
    }
  });
}

let saSeen = { reads: 0 };

function saWire() {
  const seen = { reads: 0 };
  saSeen = seen;
  saStop = startCardStatus({
    readSession: () => {
      seen.reads += 1;
      return Promise.resolve({ status: "idle" });
    },
    dispatchWorks: () => false,
  });
  return seen;
}

async function saPass(ms: number): Promise<void> {
  mock.timers.tick(ms);
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await store.clearNotice("no-such-card");
  }
}

async function saFreshCard(title: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  return { cardId: created.id, sessionId };
}

type saIds = Awaited<ReturnType<typeof saFreshCard>>;
type saBody = NonNullable<Parameters<typeof applyHookEvent>[2]> &
  Record<string, unknown>;

const saSend = (ids: saIds, body: saBody) =>
  applyHookEvent(ids.cardId, ids.sessionId, { session_id: saCONV, ...body });
const saPrompt = (ids: saIds) =>
  saSend(ids, { hook_event_name: "UserPromptSubmit", prompt: "go" });
const saAgent = (id: string, description = id): PendingEntry => ({
  id,
  type: "agent",
  description,
});
const saStopWith = (
  ids: saIds,
  tasks: unknown[],
  wakes: unknown[] = [],
  text = "Working.",
) =>
  saSend(ids, {
    hook_event_name: "Stop",
    last_assistant_message: text,
    background_tasks: tasks,
    session_crons: wakes,
  });
const saSubStop = (ids: saIds, body: Record<string, unknown>) =>
  saSend(ids, { hook_event_name: "SubagentStop", ...body });

const saColumn = (ids: saIds) => store.getCard(ids.cardId)?.column;
const saPending = (ids: saIds) =>
  store.getCard(ids.cardId)?.sessions?.find((s) => s.id === ids.sessionId)
    ?.pendingWork;
const saMarker = (ids: saIds) =>
  store.getCard(ids.cardId)?.sessions?.find((s) => s.id === ids.sessionId)
    ?.lastMarker;
const saRows = (ids: saIds) =>
  store.listEvents(DEFAULT_BOARD_KEY, ids.cardId, 200).length;
async function saArmed(): Promise<boolean> {
  const before = saSeen.reads;
  await saPass(saDELAY);
  return saSeen.reads > before;
}

async function saHostile(title: string) {
  const seen = saWire();
  const ids = await saFreshCard(title);
  await saPrompt(ids);
  await saStopWith(ids, [saAgent("a"), saAgent("b", "bee")], [{ id: "w1" }]);
  assert.equal(saPending(ids)?.agents, 2);
  assert.equal(saPending(ids)?.wakes, 1);
  return { ids, seen };
}

subTest("A1 a subagent end on a card with no turn is a no-op", async () => {
  saWire();
  const ids = await saFreshCard("a1");
  const before = saColumn(ids);
  const eventRows = saRows(ids);
  await saSubStop(ids, {
    agent_id: "x",
    background_tasks: [],
    session_crons: [],
  });
  assert.equal(saColumn(ids), before);
  assert.equal(saPending(ids), undefined);
  assert.equal(saRows(ids), eventRows);
  assert.equal(await saArmed(), false);
});

subTest(
  "A2 a subagent end in a running turn leaves no saPending work",
  async () => {
    saWire();
    const ids = await saFreshCard("a2");
    await saPrompt(ids);
    await saSubStop(ids, { agent_id: "x", background_tasks: [] });
    assert.equal(saColumn(ids), "in_progress");
    assert.equal(saPending(ids), undefined);
    assert.equal(await saArmed(), false);
  },
);

subTest(
  "A3 one of two agents ends: the other stays, the card stays, no check is armed",
  async () => {
    const seen = saWire();
    const ids = await saFreshCard("a3");
    await saPrompt(ids);
    await saStopWith(ids, [saAgent("a", "first"), saAgent("b", "second")]);
    await saSubStop(ids, {
      agent_id: "a",
      background_tasks: [saAgent("b", "second")],
    });
    assert.equal(saColumn(ids), "in_progress");
    assert.equal(saPending(ids)?.agents, 1);
    assert.equal(saPending(ids)?.description, "second");
    assert.equal(await saArmed(), false);
    await saPass(saDELAY);
    assert.equal(seen.reads, 0);
  },
);

subTest(
  "A4 the last saAgent ends: saPending clears, the subagent end does not move the card or arm a check",
  async () => {
    const seen = saWire();
    const ids = await saFreshCard("a4");
    await saPrompt(ids);
    await saStopWith(ids, [saAgent("a")]);
    await saSubStop(ids, { agent_id: "a", background_tasks: [] });
    assert.equal(saPending(ids), undefined);
    assert.equal(saColumn(ids), "in_progress");
    assert.equal(await saArmed(), false);
    await saPass(saDELAY * 2);
    assert.equal(seen.reads, 0);
    assert.equal(saColumn(ids), "in_progress");
  },
);

subTest(
  "A8 a subagent end after a new saPrompt is ignored and brings nothing back",
  async () => {
    saWire();
    const ids = await saFreshCard("a8");
    await saPrompt(ids);
    await saStopWith(ids, [saAgent("a")]);
    await saPrompt(ids);
    assert.equal(saPending(ids), undefined);
    await saSubStop(ids, { agent_id: "a", background_tasks: [] });
    assert.equal(saPending(ids), undefined);
    assert.equal(saColumn(ids), "in_progress");
  },
);

subTest(
  "B3 lists that are not arrays make the subagent end a no-op",
  async () => {
    const { ids } = await saHostile("b3");
    for (const tasks of ["nope", {}]) {
      await saSubStop(ids, { agent_id: "a", background_tasks: tasks });
      assert.equal(saPending(ids)?.agents, 2);
      assert.equal(saPending(ids)?.wakes, 1);
    }
  },
);

subTest(
  "B4 an entry that is null or has no usable id does not throw, and the listed ids decide",
  async () => {
    const { ids } = await saHostile("b4");
    await saSubStop(ids, {
      agent_id: "a",
      background_tasks: [{ type: "agent" }, null, { id: 5 }],
    });
    assert.equal(saPending(ids), undefined);
    assert.equal(saColumn(ids), "in_progress");
  },
);

subTest("B5 an empty agent_id is a main event with no refresh", async () => {
  const { ids } = await saHostile("b5");
  await saSubStop(ids, {
    agent_id: "",
    background_tasks: [saAgent("b", "bee")],
  });
  assert.equal(saPending(ids)?.agents, 2);
  assert.equal(saColumn(ids), "in_progress");
  assert.equal(saMarker(ids), undefined);
});

subTest(
  "B6 a numeric or null agent_id is a main event with no refresh and no status word read",
  async () => {
    const { ids } = await saHostile("b6");
    for (const agentId of [123, null]) {
      await saSubStop(ids, {
        agent_id: agentId,
        background_tasks: [saAgent("b", "bee")],
        last_assistant_message: "DISPATCH_STATUS: DONE - x",
      });
      assert.equal(saPending(ids)?.agents, 2);
      assert.equal(saColumn(ids), "in_progress");
      assert.equal(saMarker(ids), undefined);
    }
  },
);

subTest(
  "B7 an agent_id of 256 characters refreshes, one of 257 does not, both stay a subagent event",
  async () => {
    saWire();
    const ids = await saFreshCard("b7");
    await saPrompt(ids);
    const long = "a".repeat(256);
    await saStopWith(ids, [saAgent(long), saAgent("b", "bee")]);
    await saSubStop(ids, {
      agent_id: long,
      background_tasks: [saAgent("b", "bee")],
    });
    assert.equal(saPending(ids)?.agents, 1);

    const longer = "a".repeat(257);
    await saPrompt(ids);
    await saStopWith(ids, [saAgent(longer), saAgent("b", "bee")]);
    await saSubStop(ids, {
      agent_id: longer,
      background_tasks: [saAgent(longer), saAgent("b", "bee")],
    });
    assert.equal(saPending(ids)?.agents, 2);

    await saPrompt(ids);
    await saStopWith(ids, []);
    await saSubStop(ids, { agent_id: longer, background_tasks: [] });
    assert.equal(await saArmed(), true);
  },
);

subTest(
  "C1 an internal saAgent with no entry of its own keeps the saPending work",
  async () => {
    const { ids } = await saHostile("c1");
    await saSubStop(ids, {
      agent_id: "internal",
      agent_type: "",
      background_tasks: [saAgent("b", "bee")],
    });
    assert.equal(saPending(ids)?.agents, 1);
    assert.equal(saPending(ids)?.description, "bee");
    await saSubStop(ids, {
      agent_id: "internal",
      background_tasks: [saAgent("b", "bee")],
    });
    assert.equal(saPending(ids)?.agents, 1);
    assert.equal(saColumn(ids), "in_progress");
  },
);

subTest(
  "C2 a status word in a subagent's last message moves no card and writes no row",
  async () => {
    saWire();
    for (const [title, word] of [
      ["c2-needs", "DISPATCH_STATUS: NEEDS_INPUT - pick"],
      ["c2-done", "DISPATCH_STATUS: DONE - built"],
    ] as const) {
      const ids = await saFreshCard(title);
      await saPrompt(ids);
      await saStopWith(ids, [], [], word);
      const col = saColumn(ids);
      const last = saMarker(ids);
      const eventRows = saRows(ids);
      assert.notEqual(col, "in_progress");
      for (const text of [
        "DISPATCH_STATUS: DONE - hi",
        "DISPATCH_STATUS: NEEDS_INPUT - ask",
      ])
        await saSubStop(ids, {
          agent_id: "x",
          last_assistant_message: text,
          background_tasks: [],
        });
      assert.equal(saColumn(ids), col);
      assert.equal(saMarker(ids), last);
      assert.equal(saRows(ids), eventRows);
    }
  },
);

subTest(
  "C3 the status word of a subagent never reaches the next Stop",
  async () => {
    saWire();
    const ids = await saFreshCard("c3");
    await saPrompt(ids);
    await saSubStop(ids, {
      agent_id: "x",
      last_assistant_message: "DISPATCH_STATUS: DONE - built",
    });
    assert.equal(saColumn(ids), "in_progress");
    assert.equal(saMarker(ids), undefined);
    await saStopWith(ids, [], [], "Plain text only.");
    assert.equal(saMarker(ids), undefined);
  },
);

subTest(
  "C4 the report-back turn after a subagent end arms exactly one idle check",
  async () => {
    const seen = saWire();
    const ids = await saFreshCard("c4");
    await saPrompt(ids);
    await saStopWith(ids, [saAgent("a")]);
    await saSubStop(ids, { agent_id: "a", background_tasks: [] });
    assert.equal(saPending(ids), undefined);
    assert.equal(await saArmed(), false);
    await saPrompt(ids);
    assert.equal(saColumn(ids), "in_progress");
    await saStopWith(ids, [], [], "Report done.");
    assert.equal(seen.reads, 0);
    await saPass(saDELAY);
    assert.equal(seen.reads, 1);
    assert.equal(saColumn(ids), "needs_input");
  },
);

const saBash = {
  hook_event_name: "PermissionRequest",
  tool_name: "Bash",
  tool_input: { command: "ls" },
};

subTest(
  "D1 a subagent end while a permission wait is open keeps the wait, the saMarker and the card",
  async () => {
    saWire();
    const ids = await saFreshCard("d1");
    await saPrompt(ids);
    await saStopWith(ids, [saAgent("a")]);
    await saSend(ids, saBash);
    assert.equal(saColumn(ids), "needs_input");
    const last = saMarker(ids);
    await saSubStop(ids, { agent_id: "a", background_tasks: [] });
    assert.equal(saPending(ids), undefined);
    assert.equal(saColumn(ids), "needs_input");
    assert.equal(
      store.getCard(ids.cardId)?.statusReason,
      "waiting on permission for Bash",
    );
    assert.ok(permissionWaitOf(ids.cardId, ids.sessionId));
    assert.equal(saMarker(ids), last);
  },
);

subTest(
  "D2 a subagent end in a running turn leaves an open permission wait intact",
  async () => {
    saWire();
    const ids = await saFreshCard("d2");
    await saPrompt(ids);
    await saSend(ids, saBash);
    const eventRows = saRows(ids);
    const last = saMarker(ids);
    await saSubStop(ids, { agent_id: "x" });
    assert.equal(saColumn(ids), "needs_input");
    assert.ok(permissionWaitOf(ids.cardId, ids.sessionId));
    assert.equal(saMarker(ids), last);
    assert.equal(saRows(ids), eventRows);
  },
);

for (const event of [
  "PostToolUse",
  "PostToolUseFailure",
  "Stop",
  "StopFailure",
  "UserPromptSubmit",
  "SessionStart",
]) {
  void test(`${event} ends the permission hold silently even when the pane saw the dialog`, async (t) => {
    const { cardId, sessionId } = await cardWithSession("permission-" + event);
    await applyHookEvent(cardId, sessionId, permissionPost);
    const held = await holdTestPermission(t, cardId, sessionId);
    permissionWaitOf(cardId, sessionId)!.seenInPane = true;
    await applyHookEvent(cardId, sessionId, {
      ...permissionPost,
      hook_event_name: "PostToolUse",
      tool_input: { command: "other" },
    });
    assert.deepEqual(held.replies, []);
    await applyHookEvent(cardId, sessionId, {
      ...permissionPost,
      hook_event_name: event,
    });
    assert.deepEqual(held.replies, [null]);
    const { answerQuestion } = await import("../../modules/questions/index.js");
    await assert.rejects(
      answerQuestion(sessionId, held.id, { choice: "allow_once" }),
      /unknown-request/,
    );
  });
}

for (const order of ["before", "after"]) {
  void test(`the first approved call finishes ${order} an equal second hold arrives`, async (t) => {
    const { answerQuestion, permissionHeld } =
      await import("../../modules/questions/index.js");
    const { cardId, sessionId } = await cardWithSession("equal-" + order);
    const askAgain = () => applyHookEvent(cardId, sessionId, permissionPost);
    const complete = () =>
      applyHookEvent(cardId, sessionId, {
        ...permissionPost,
        hook_event_name: "PostToolUse",
      });
    await askAgain();
    const first = await holdTestPermission(t, cardId, sessionId);
    await answerQuestion(sessionId, first.id, { choice: "allow_once" });
    assert.equal(permissionWaitOf(cardId, sessionId), undefined);
    if (order === "before") await complete();
    await askAgain();
    const second = await holdTestPermission(t, cardId, sessionId, "11-1000");
    if (order === "after") await complete();
    assert.ok(permissionWaitOf(cardId, sessionId));
    assert.equal(store.getCard(cardId)?.column, "needs_input");
    assert.equal(permissionHeld(sessionId), true);
    assert.deepEqual(second.replies, []);
    await answerQuestion(sessionId, second.id, { choice: "allow_once" });
    assert.deepEqual(second.replies, first.replies);
  });
}

for (const hook_event_name of ["SessionStart", "UserPromptSubmit"]) {
  void test(`${hook_event_name} revives a manually started terminal only outside an exit`, async () => {
    const { withSessionExit } = await import("./floor-release.js");
    const { cardId, sessionId } = await cardWithSession(
      "manual-" + hook_event_name,
    );
    assert.equal(store.getBoard(DEFAULT_BOARD_KEY)?.policy.supervisor, "off");
    const state = () =>
      store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)?.state;
    await store.setSessionStateIfSession(cardId, sessionId, "released");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name,
      agent_id: "child",
    });
    await applyHookEvent(cardId, sessionId, { hook_event_name: "PostToolUse" });
    assert.equal(state(), "released");
    await withSessionExit(sessionId, () =>
      applyHookEvent(cardId, sessionId, { hook_event_name }),
    );
    assert.equal(state(), "released");
    await applyHookEvent(cardId, sessionId, { hook_event_name });
    assert.equal(state(), "idle");
    await store.setSessionStateIfSession(cardId, sessionId, "working");
    await applyHookEvent(cardId, sessionId, { hook_event_name });
    assert.equal(state(), "working");
  });
}

void test("SessionStart holds a resuming session until ready", async () => {
  const { cardId, sessionId } = await cardWithSession("held-start");
  await store.setSessionStateIfSession(cardId, sessionId, "released");
  await store.setStatusReason(cardId, "Resuming the session");
  await applyHookEvent(cardId, sessionId, { hook_event_name: "SessionStart" });
  assert.equal(store.getCard(cardId)?.sessions?.[0].state, "released");
});

void test("hook bodies drive the conversation, turn and pause state", async () => {
  const { recordedTurnState } = await import("./session-turn.js");
  const { cardId, sessionId } = await cardWithSession("hook-sequence");
  const cases: [Parameters<typeof applyHookEvent>[2], string, string][] = [
    [
      { hook_event_name: "SessionStart", session_id: "conv-1" },
      "unknown",
      "in_progress",
    ],
    [
      { hook_event_name: "UserPromptSubmit", prompt: "go" },
      "busy",
      "in_progress",
    ],
    [
      { hook_event_name: "PreToolUse", tool_name: "Read", tool_use_id: "t1" },
      "busy",
      "in_progress",
    ],
    [
      { hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: "t1" },
      "busy",
      "in_progress",
    ],
    [
      {
        hook_event_name: "PreToolUse",
        tool_name: "AskUserQuestion",
        tool_use_id: "t2",
      },
      "busy",
      "needs_input",
    ],
    [
      {
        hook_event_name: "PostToolUseFailure",
        tool_name: "AskUserQuestion",
        tool_use_id: "t2",
        error: "closed",
      },
      "busy",
      "in_progress",
    ],
    [
      { hook_event_name: "SubagentStop", agent_id: "agent-1" },
      "busy",
      "in_progress",
    ],
    [
      { hook_event_name: "Stop", last_assistant_message: "done" },
      "idle",
      "in_progress",
    ],
    [{}, "idle", "in_progress"],
  ];
  for (const [body, turn, column] of cases) {
    await applyHookEvent(cardId, sessionId, body);
    assert.deepEqual(
      [
        store.getCard(cardId)?.claudeSessionId,
        recordedTurnState(cardId, sessionId),
        columnOf(cardId),
      ],
      ["conv-1", turn, column],
      JSON.stringify(body),
    );
  }
});

void test("local commands leave both turn records idle until a regular prompt", async () => {
  const { idleAfterClear } =
    await import("../../test-support/idle-after-clear.js");
  const { hookViewOf } = await import("../../modules/card-status/index.js");
  const { turnStateOf } = await import("./session-turn.js");
  const ref = await cardWithSession("local-commands");
  const submit = (prompt: string) =>
    applyHookEvent(ref.cardId, ref.sessionId, {
      hook_event_name: "UserPromptSubmit",
      prompt,
    });
  const state = () => [
    hookViewOf(ref).turn,
    turnStateOf(ref.cardId, ref.sessionId, idleAfterClear),
  ];
  const before = state();
  assert.equal(before[1], "idle");
  for (const command of [
    "/clear",
    "/model opus",
    "/effort high",
    "/rename test",
  ]) {
    await submit(command);
    assert.equal(startOf(ref), undefined, command);
    assert.deepEqual(state(), before, command);
  }
  await submit("please run the tests");
  assert.ok(startOf(ref));
  assert.deepEqual(state(), ["running", "busy"]);
});

for (const prompt of [
  "/compact",
  "/roadmap-loop foo",
  "/context",
  "/cost",
  "/usage",
]) {
  void test(`UserPromptSubmit starts a turn in both records for ${prompt}`, async () => {
    const { hookViewOf } = await import("../../modules/card-status/index.js");
    const { recordedTurnState } = await import("./session-turn.js");
    const ref = await cardWithSession(
      "command-" + prompt.slice(1).split(" ")[0],
    );
    await applyHookEvent(ref.cardId, ref.sessionId, {
      hook_event_name: "UserPromptSubmit",
      prompt,
    });
    assert.equal(recordedTurnState(ref.cardId, ref.sessionId), "busy");
    assert.equal(hookViewOf(ref).turn, "running");
  });
}

void test("PermissionRequest opens a wait for the requested tool", async () => {
  const { cardId, sessionId } = await cardWithSession("permission-request");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "PermissionRequest",
    tool_name: "Edit",
  });
  assert.equal(
    permissionWaitOf(cardId, sessionId)?.reason,
    "waiting on permission for Edit",
  );
});

void test("StopFailure distinguishes a rate limit from other errors", async () => {
  const { recordedTurnState } = await import("./session-turn.js");
  const { cardId, sessionId } = await cardWithSession("stop-failure");
  for (const error of ["rate_limit", "other"]) {
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "StopFailure",
      error,
    });
    assert.equal(
      recordedTurnState(cardId, sessionId),
      error === "rate_limit" ? "limit" : "idle",
    );
  }
});

void test("a non-object body leaves a busy turn unchanged", async () => {
  const { recordedTurnState } = await import("./session-turn.js");
  const { cardId, sessionId } = await cardWithSession("scalar-body");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "UserPromptSubmit",
  });
  await applyHookEvent(cardId, sessionId, "Stop");
  assert.equal(recordedTurnState(cardId, sessionId), "busy");
});

void test("only a main session clear stops the turn until the next prompt", async () => {
  const { idleAfterClear } =
    await import("../../test-support/idle-after-clear.js");
  const { sessionCleared, turnStopped, turnStateOf } =
    await import("./session-turn.js");
  const { cardId, sessionId } = await cardWithSession("clear-turn");
  await saPrompt({ cardId, sessionId });
  assert.ok(startOf({ cardId, sessionId }));
  const pane = "⏺ Previous reply.\n".repeat(80) + idleAfterClear;
  const state = () =>
    store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)?.state;
  await store.setSessionStateIfSession(cardId, sessionId, "working");
  for (const body of [
    { source: "startup" },
    { source: "resume" },
    { source: "clear", agent_id: "child" },
  ]) {
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "SessionStart",
      ...body,
    });
    assert.equal(turnStopped(cardId, sessionId), false);
    assert.equal(sessionCleared(cardId, sessionId), false);
    assert.equal(state(), "working");
  }
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "SessionStart",
    source: "clear",
  });
  assert.equal(turnStopped(cardId, sessionId), false);
  assert.equal(sessionCleared(cardId, sessionId), true);
  assert.equal(state(), "idle");
  assert.equal(startOf({ cardId, sessionId }), undefined);
  assert.equal(turnStateOf(cardId, sessionId, pane), "idle");
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "UserPromptSubmit",
    prompt: "/model opus",
  });
  assert.equal(sessionCleared(cardId, sessionId), true);
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "UserPromptSubmit",
    prompt: "Run the tests.",
  });
  assert.equal(turnStopped(cardId, sessionId), false);
  assert.equal(sessionCleared(cardId, sessionId), false);
});

void test("a clear during exit keeps the session released", async () => {
  const { withSessionExit } = await import("./floor-release.js");
  const { cardId, sessionId } = await cardWithSession("clear-exit");
  await store.setSessionStateIfSession(cardId, sessionId, "released");
  await withSessionExit(sessionId, () =>
    applyHookEvent(cardId, sessionId, {
      hook_event_name: "SessionStart",
      source: "clear",
    }),
  );
  assert.equal(store.getCard(cardId)?.sessions?.[0].state, "released");
});

for (const state of ["needs_input", "permission_prompt"] as const) {
  void test(`a clear preserves ${state} and leaves the stop mark unset`, async () => {
    const { sessionCleared, turnStopped } = await import("./session-turn.js");
    const { cardId, sessionId } = await cardWithSession(`clear-${state}`);
    await store.setSessionStateIfSession(cardId, sessionId, state);
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "SessionStart",
      source: "clear",
    });
    const current = store
      .getCard(cardId)
      ?.sessions?.find((s) => s.id === sessionId);
    assert.equal(current?.state, state);
    assert.equal(turnStopped(cardId, sessionId), false);
    assert.equal(sessionCleared(cardId, sessionId), false);
  });
}

const promptFrame = { hook_event_name: "UserPromptSubmit", prompt: "Check" };
const stopFrame = { hook_event_name: "Stop", last_assistant_message: "Ready" };
const failedFrame = { hook_event_name: "StopFailure", error: "api_error" };

async function stoppedTurn(t: TestContext, title: string) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const ids = await cardWithSession(title);
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "working");
  await saSend(ids, promptFrame);
  t.mock.timers.tick(1000);
  await saSend(ids, stopFrame);
  return ids;
}

void test("the composer stops showing Working after Stop with no pending work", async (t) => {
  const { cardId } = await stoppedTurn(t, "composer-stop");
  const card = redactCard(store.getCard(cardId)!);
  assert.notEqual(chatStatus(card)?.label, "Working");
});

for (const [name, endIndex, frames] of [
  ["short", 1, [promptFrame, stopFrame]],
  ["child-stop", -1, [promptFrame, { ...stopFrame, agent_id: "child" }]],
  [
    "last-agent",
    2,
    [
      promptFrame,
      { ...stopFrame, background_tasks: [saAgent("a")] },
      { hook_event_name: "SubagentStop", agent_id: "a", background_tasks: [] },
    ],
  ],
  ["thinking", -1, [promptFrame]],
  [
    "tool",
    3,
    [
      promptFrame,
      { hook_event_name: "PreToolUse", tool_name: "Bash" },
      { hook_event_name: "PostToolUse", tool_name: "Bash" },
      stopFrame,
    ],
  ],
  [
    "shell",
    -1,
    [promptFrame, { ...stopFrame, background_tasks: [runningTask("shell")] }],
  ],
  [
    "wake",
    -1,
    [promptFrame, { ...stopFrame, session_crons: [{ id: "wake" }] }],
  ],
  [
    "agent",
    3,
    [
      promptFrame,
      { ...stopFrame, background_tasks: [saAgent("a"), saAgent("b")] },
      {
        hook_event_name: "SubagentStop",
        agent_id: "a",
        background_tasks: [saAgent("b")],
      },
      stopFrame,
    ],
  ],
  [
    "question",
    1,
    [
      promptFrame,
      {
        ...stopFrame,
        last_assistant_message: "DISPATCH_STATUS: NEEDS_INPUT - Choose a file",
      },
    ],
  ],
  [
    "done",
    1,
    [
      promptFrame,
      { ...stopFrame, last_assistant_message: "DISPATCH_STATUS: DONE - Ready" },
    ],
  ],
  ["failure", 2, [promptFrame, { ...failedFrame, agent_id: "a" }, failedFrame]],
  ["queued", 1, [promptFrame, stopFrame, promptFrame]],
  ["no-hooks", -1, []],
] satisfies [string, number, saBody[]][]) {
  void test(`the session records the end of a turn with no pending work: ${name}`, async () => {
    const ids = await cardWithSession(`turn-${name}`);
    await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "working");
    const current = () =>
      store.getCard(ids.cardId)?.sessions?.find((s) => s.id === ids.sessionId);
    assert.equal(current()?.turnEndedAt, undefined);
    for (const [index, frame] of frames.entries()) {
      await saSend(ids, frame);
      assert.equal(current()?.state, "working");
      if (index === endIndex) {
        const value = current()?.turnEndedAt;
        assert.ok(value);
        assert.equal(new Date(value).toISOString(), value);
      } else assert.equal(current()?.turnEndedAt, undefined);
    }
  });
}

void test("Escape records an end without a Stop hook", async () => {
  const ids = await cardWithSession("turn-escape");
  await saPrompt(ids);
  const { recordTurnStopped } = await import("./session-turn.js");
  assert.ok(startOf(ids));
  await recordTurnStopped(ids.cardId, ids.sessionId);
  assert.equal(startOf(ids), undefined);
  assert.ok(
    store.getCard(ids.cardId)?.sessions?.find((s) => s.id === ids.sessionId)
      ?.turnEndedAt,
  );
});

void test("display batches publish only contiguous main answers without changing the card", async () => {
  const { cardId, sessionId } = await cardWithSession("display");
  const { subscribeChat } = await import("../../shared/session-activity.js");
  const seen: string[] = [];
  const off = subscribeChat(sessionId, (d) => seen.push(d.text));
  const before = structuredClone(store.getCard(cardId));
  const send = (index: number, delta: string, agent_id?: string) =>
    applyHookEvent(cardId, sessionId, {
      hook_event_name: "MessageDisplay",
      message_id: "m",
      turn_id: "t",
      index,
      final: index === 2,
      delta,
      agent_id,
    });
  await send(2, "c");
  await send(0, "child", "child");
  await send(0, "a\n");
  await send(0, "a\n");
  await send(1, "b\n");
  assert.deepEqual(seen, ["a\n", "a\nb\nc"]);
  assert.deepEqual(store.getCard(cardId), before);
  await applyHookEvent(cardId, sessionId, {
    hook_event_name: "UserPromptSubmit",
  });
  await send(2, "late");
  assert.equal(seen.at(-1), "a\nb\nc");
  await store.setSessionRuntime(cardId, sessionId, "stream");
  await send(0, "duplicate");
  assert.equal(seen.length, 3);
  off();
});

for (const turn of ["same", undefined]) {
  void test(`a prompt with ${turn ?? "no"} turn id preserves display batches`, async () => {
    const { cardId, sessionId } = await cardWithSession(
      `display-mid-turn-${turn ?? "missing"}`,
    );
    const { subscribeChat } = await import("../../shared/session-activity.js");
    const seen: string[] = [];
    const off = subscribeChat(sessionId, (event) => seen.push(event.text));
    const send = (index: number, delta: string) =>
      applyHookEvent(cardId, sessionId, {
        hook_event_name: "MessageDisplay",
        turn_id: "same",
        message_id: "a",
        index,
        delta,
        final: index === 2,
      });
    await send(0, "a");
    await send(2, "c");
    await applyHookEvent(cardId, sessionId, {
      hook_event_name: "UserPromptSubmit",
      ...(turn ? { turn_id: turn } : {}),
    });
    await send(1, "b");
    assert.deepEqual(seen, turn ? ["a", "abc"] : ["a", "a", "abc"]);
    off();
  });
}

void test("an unknown provider rejects a hook before it changes state", async () => {
  const { recordedTurnState } = await import("./session-turn.js");
  const { UnknownProviderError } =
    await import("../../modules/providers/index.js");
  const { cardId, sessionId } = await cardWithSession("hook-provider");
  const card = store.getCard(cardId)!;
  const session = card.sessions!.find((s) => s.id === sessionId)!;
  session.provider = "missing";
  const before = structuredClone(card);
  await assert.rejects(
    applyHookEvent(cardId, sessionId, {
      hook_event_name: "UserPromptSubmit",
      session_id: "conv-unexpected",
    }),
    UnknownProviderError,
  );
  assert.equal(recordedTurnState(cardId, sessionId), "unknown");
  assert.deepEqual(store.getCard(cardId), before);
});

function startOf({ cardId, sessionId }: { cardId: string; sessionId: string }) {
  return store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId)
    ?.turnStartedAt;
}

void test("StopFailure removes the start of the failed turn", async () => {
  const ids = await cardWithSession("failed-turn");
  await saPrompt(ids);
  assert.ok(startOf(ids));
  await saSend(ids, failedFrame);
  assert.equal(startOf(ids), undefined);
});

void test("the composer shows Working immediately on main PostToolUse after Stop", async (t) => {
  const ids = await stoppedTurn(t, "composer-resume");
  const status = () => chatStatus(redactCard(store.getCard(ids.cardId)!));
  assert.equal(status()?.label, "Idle");
  await saSend(ids, { hook_event_name: "PostToolUse", tool_name: "Bash" });
  assert.equal(status()?.label, "Working");
});
