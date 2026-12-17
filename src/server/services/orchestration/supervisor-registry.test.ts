import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../../shared/board-key.js";
import type { BoardKey } from "../../../shared/types.js";
import type { ActionDeps } from "./supervisor-actions.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const {
  ensureWatcher,
  watcherNames,
  dropWatcher,
  supervisePane,
  superviseLost,
  observePermissionDialog,
} = await import("./supervisor-registry.js");
const { applyHookEvent } = await import("./hook-events.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
const {
  closePermissionWait,
  forgetPermissionWait,
  openPermissionWait,
  permissionWaitOf,
  showRefusal,
} = await import("./supervisor-record.js");
const { actionTools } = await import("./supervisor-actions.js");
const { resumeLostAtBoot } = await import("./supervisor-boot.js");
const { planActions, initialPlanMemory } =
  await import("../domain/supervisor-plan.js");
const { recordMemory } = await import("../../test-support/memory-fixtures.js");
const { LOOP_PROGRESS } =
  await import("../../test-support/supervised-session.js");
await store.load();
const realTools = { ...actionTools };
after(() => {
  Object.assign(actionTools, realTools);
  env.cleanup();
});

const SBX = parseBoardKey("SBX")!;
const MINUTE = 60_000;
await store.createBoard({
  key: SBX,
  name: "Sandbox",
  workspaceRoot: "/sbx/sessions",
  repositories: [],
  linearTeamKeys: [],
});

const PANES = new URL("../../test-support/fixtures/panes/", import.meta.url);
const pane = (name: string) => readFileSync(new URL(name, PANES), "utf8");

async function startedCard(
  board: BoardKey,
  title: string,
  workspacePath = `/tmp/ws-${title}`,
) {
  const created = await store.createLocalCard(board, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = store.getCard(created.id)!;
  const session = card.sessions!.find((s) => s.id === card.activeSessionId)!;
  return {
    cardId: card.id,
    sessionId: session.id,
    tmuxSession: `dsp-${title}`,
  };
}

function stateEvents(board: BoardKey, cardId: string) {
  return store
    .listOrchestrationEvents(board, 0, 100)
    .filter((e) => e.cardId === cardId && e.kind === "supervisor_state");
}

function sessionOf(cardId: string) {
  const card = store.getCard(cardId);
  return card?.sessions?.find((s) => s.id === card.activeSessionId);
}

void test("two concurrent ensureWatcher calls for one session give one entry", async () => {
  const [a, b] = await Promise.all([
    Promise.resolve().then(() => ensureWatcher("dsp-twice")),
    Promise.resolve().then(() => ensureWatcher("dsp-twice")),
  ]);
  assert.equal(a, b);
  assert.equal(watcherNames().filter((n) => n === "dsp-twice").length, 1);
  dropWatcher("dsp-twice");
  assert.ok(!watcherNames().includes("dsp-twice"));
});

void test("a session on a supervisor off board gets no watcher, no state and no event", async () => {
  const ids = await startedCard(DEFAULT_BOARD_KEY, "off-board");
  await supervisePane({ ...ids, pane: pane("working.txt") });
  await supervisePane({ ...ids, pane: pane("needs-input-question.txt") });
  assert.ok(!watcherNames().includes(ids.tmuxSession));
  assert.equal(sessionOf(ids.cardId)?.state, undefined);
  assert.equal(stateEvents(DEFAULT_BOARD_KEY, ids.cardId).length, 0);
  assert.notEqual(store.getCard(ids.cardId)?.column, "needs_input");
});

void test("one event per transition and none for a repeated state", async () => {
  const ids = await startedCard(SBX, "on-board");
  await supervisePane({ ...ids, pane: pane("working.txt") });
  await supervisePane({ ...ids, pane: pane("working.txt") });
  await supervisePane({ ...ids, pane: pane("working.txt") });
  assert.ok(watcherNames().includes(ids.tmuxSession));
  const session = sessionOf(ids.cardId);
  assert.equal(session?.state, "working");
  assert.ok(session?.stateSince);
  const events = stateEvents(SBX, ids.cardId);
  assert.equal(events.length, 1);
  assert.deepEqual(
    { from: events[0].data.from, to: events[0].data.to },
    { from: null, to: "working" },
  );
  assert.equal(events[0].sessionId, ids.sessionId);
  assert.equal(events[0].boardKey, SBX);
});

void test("a needs_input state moves the card to the needs_input column once", async () => {
  const ids = await startedCard(SBX, "asks");
  await supervisePane({ ...ids, pane: pane("working.txt") });
  await supervisePane({ ...ids, pane: pane("needs-input-question.txt") });
  await supervisePane({ ...ids, pane: pane("needs-input-question.txt") });
  assert.equal(sessionOf(ids.cardId)?.state, "needs_input");
  assert.equal(store.getCard(ids.cardId)?.column, "needs_input");
  const events = stateEvents(SBX, ids.cardId);
  assert.deepEqual(
    events.map((e) => e.data.to),
    ["working", "needs_input"],
  );
  assert.equal(events[1].data.from, "working");
  const moves = store
    .listEvents(SBX, ids.cardId, 50)
    .filter((e) => e.type === "status_needs_input");
  assert.equal(moves.length, 1);
});

void test("a sample for a tmux name the session does not own is ignored", async () => {
  const ids = await startedCard(SBX, "owner");
  await supervisePane({
    ...ids,
    tmuxSession: "dsp-other",
    pane: pane("working.txt"),
  });
  assert.equal(sessionOf(ids.cardId)?.state, undefined);
  assert.ok(!watcherNames().includes("dsp-other"));
});

void test("a server restart with the session still idle writes no new event", async () => {
  const ids = await startedCard(SBX, "restart-idle");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "idle");
  const before = stateEvents(SBX, ids.cardId).length;
  dropWatcher(ids.tmuxSession);
  await supervisePane({ ...ids, pane: pane("idle.txt") });
  await supervisePane({ ...ids, pane: pane("idle.txt") });
  assert.equal(sessionOf(ids.cardId)?.state, "idle");
  assert.equal(stateEvents(SBX, ids.cardId).length, before);
  await supervisePane({ ...ids, pane: pane("working.txt") });
  assert.equal(sessionOf(ids.cardId)?.state, "working");
  assert.deepEqual(
    stateEvents(SBX, ids.cardId).map((e) => [e.data.from, e.data.to]),
    [["idle", "working"]],
  );
});

void test("a stored usage_limit_wait read by a fresh watcher runs the limit duty once, and the next sample does not", async () => {
  const ids = await startedCard(SBX, "restart-limit");
  await store.setSessionStateIfSession(
    ids.cardId,
    ids.sessionId,
    "usage_limit_wait",
  );
  dropWatcher(ids.tmuxSession);
  const limitWaits = () =>
    store
      .listOrchestrationEvents(SBX, 0, 500)
      .filter(
        (e) =>
          e.cardId === ids.cardId &&
          e.kind === "supervisor_action" &&
          e.data.action === "limit_wait",
      ).length;
  await supervisePane({ ...ids, pane: pane("auto-continue.txt") });
  assert.equal(sessionOf(ids.cardId)?.state, "usage_limit_wait");
  assert.equal(stateEvents(SBX, ids.cardId).length, 0);
  assert.equal(limitWaits(), 1);
  await supervisePane({ ...ids, pane: pane("auto-continue.txt") });
  assert.equal(limitWaits(), 1);
  dropWatcher(ids.tmuxSession);
});

void test("a paused card gets the paused state and no action even over an api error pane", async () => {
  const ids = await startedCard(SBX, "paused-card");
  await supervisePane({ ...ids, pane: pane("working.txt") });
  await store.markCardPaused(ids.cardId, ids.sessionId, {
    at: "2026-10-13T00:00:00.000Z",
    by: "user",
    sessionId: ids.sessionId,
    pids: [101],
  });
  await supervisePane({ ...ids, pane: pane("api-error.txt") });
  const session = sessionOf(ids.cardId);
  assert.equal(session?.state, "paused");
  assert.deepEqual(
    store
      .listOrchestrationEvents(SBX, 0, 100)
      .filter((e) => e.cardId === ids.cardId)
      .map((e) => [e.kind, e.data.to]),
    [
      ["supervisor_state", "working"],
      ["supervisor_state", "paused"],
    ],
  );
  await store.clearCardPaused(ids.cardId);
  await supervisePane({ ...ids, pane: pane("working.txt") });
  assert.equal(sessionOf(ids.cardId)?.state, "working");
});

function supervisorEvents(board: BoardKey, cardId: string) {
  return store
    .listOrchestrationEvents(board, 0, 500)
    .filter(
      (e) =>
        e.cardId === cardId &&
        (e.kind === "supervisor_state" || e.kind === "supervisor_action"),
    );
}

void test("superviseLost does nothing for a partial loss whose card still has a live session", async () => {
  const ids = await startedCard(SBX, "partial-loss");
  const reserved = await store.reserveNewSession(
    ids.cardId,
    store.getCard(ids.cardId)!.identifier,
  );
  await store.completeStart(ids.cardId, reserved!.sessionId, {
    workspacePath: "/tmp/ws-partial-loss-2",
    tmuxSession: "dsp-partial-loss-2",
    branch: "partial-loss-2",
  });
  await store.markSessionLost(
    ids.cardId,
    store.getCard(ids.cardId)!.activeSessionId,
  );
  const card = store.getCard(ids.cardId)!;
  assert.equal(card.sessionLost, false);
  assert.equal(card.activeSessionId, ids.sessionId);
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "working");
  const before = supervisorEvents(SBX, ids.cardId).length;
  await superviseLost(ids.cardId);
  assert.equal(supervisorEvents(SBX, ids.cardId).length, before);
  assert.equal(sessionOf(ids.cardId)?.state, "working");
});

void test("superviseLost records lost and runs the duty once for a whole-card loss", async () => {
  const ids = await startedCard(SBX, "whole-loss");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "working");
  await store.markSessionLost(ids.cardId, ids.sessionId);
  assert.equal(store.getCard(ids.cardId)?.sessionLost, true);
  store.beginStart(ids.cardId);
  try {
    await superviseLost(ids.cardId);
    const events = supervisorEvents(SBX, ids.cardId);
    assert.equal(sessionOf(ids.cardId)?.state, "lost");
    assert.deepEqual(
      events.map((e) => [e.kind, e.data.to ?? e.data.action]),
      [
        ["supervisor_state", "lost"],
        ["supervisor_action", "resume"],
      ],
    );
    assert.equal(events[0].data.from, "working");
    await superviseLost(ids.cardId);
    assert.equal(supervisorEvents(SBX, ids.cardId).length, events.length);
  } finally {
    store.endStart(ids.cardId);
  }
});

const JOB = 5100;

function frozenFixture() {
  const calls = { kill: 0, relaunch: 0 };
  let atPrompt = false;
  const fake: Partial<ActionDeps> = {
    paneTerminal: () =>
      Promise.resolve({ pgid: 5000, tpgid: atPrompt ? 5000 : JOB }),
    kill: () => {
      calls.kill++;
      atPrompt = true;
    },
    relaunch: () => {
      calls.relaunch++;
      atPrompt = false;
      return Promise.resolve("launched");
    },
    resume: () => Promise.resolve(),
    atShellPrompt: () => Promise.resolve(atPrompt),
    shellRoot: () => Promise.resolve(true),
    send: () => Promise.resolve("confirmed"),
    claudeUpMs: 50,
    grace: { hangupMs: 50, killMs: 50, pollMs: 10 },
  };
  return { calls, fake };
}

function relaunchEvents(cardId: string) {
  return store
    .listOrchestrationEvents(SBX, 0, 500)
    .filter(
      (e) =>
        e.cardId === cardId &&
        e.kind === "supervisor_action" &&
        e.data.action === "relaunch_frozen",
    );
}

async function frozenSession(title: string) {
  const workspace = path.join(env.root, "ws", title);
  mkdirSync(workspace, { recursive: true });
  const ids = await startedCard(SBX, title, workspace);
  const file = path.join(env.root, "projects", title, "transcript.jsonl");
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '{"type":"summary"}\n');
  await store.setTranscriptPath(ids.cardId, ids.sessionId, file);
  await store.setSessionMetersIfSession(ids.cardId, ids.tmuxSession, {
    contextPercent: 0,
    model: "Opus 5.5",
    cost: null,
    usage: { fiveHourPercent: null, sevenDayPercent: null },
  });
  recordMemory(2048, 1000);
  const base = Date.now();
  await supervisePane({ ...ids, pane: pane("frozen-compacted.txt") }, base);
  await supervisePane(
    { ...ids, pane: pane("frozen-compacted.txt") },
    base + 60_000,
  );
  const session = sessionOf(ids.cardId);
  assert.equal(session?.state, "frozen");
  return { ids, since: Date.parse(session.stateSince!) };
}

void test("a session frozen for 15 minutes is relaunched once and later samples add nothing", async () => {
  delete process.env.DISPATCH_FROZEN_RELAUNCH_MS;
  const { calls, fake } = frozenFixture();
  Object.assign(actionTools, fake);
  try {
    const { ids, since } = await frozenSession("frozen-15");
    const frozen = { ...ids, pane: pane("frozen-compacted.txt") };
    await supervisePane(frozen, since + 15 * 60_000 - 1_000);
    assert.equal(calls.kill, 0);
    assert.equal(relaunchEvents(ids.cardId).length, 0);
    await supervisePane(frozen, since + 15 * 60_000);
    assert.equal(calls.kill, 1);
    assert.equal(calls.relaunch, 1);
    assert.equal(relaunchEvents(ids.cardId).length, 1);
    await supervisePane(frozen, since + 16 * 60_000);
    await supervisePane(frozen, since + 17 * 60_000);
    assert.equal(calls.kill, 1);
    assert.equal(calls.relaunch, 1);
    assert.equal(relaunchEvents(ids.cardId).length, 1);
    assert.equal(sessionOf(ids.cardId)?.state, "frozen");
    assert.equal(Date.parse(sessionOf(ids.cardId)!.stateSince!), since);
  } finally {
    Object.assign(actionTools, realTools);
  }
});

void test("DISPATCH_FROZEN_RELAUNCH_MS moves the relaunch time", async () => {
  process.env.DISPATCH_FROZEN_RELAUNCH_MS = "120000";
  const { calls, fake } = frozenFixture();
  Object.assign(actionTools, fake);
  try {
    const { ids, since } = await frozenSession("frozen-env");
    const frozen = { ...ids, pane: pane("frozen-compacted.txt") };
    await supervisePane(frozen, since + 119_000);
    assert.equal(calls.kill, 0);
    await supervisePane(frozen, since + 120_000);
    assert.equal(calls.kill, 1);
    assert.equal(relaunchEvents(ids.cardId).length, 1);
  } finally {
    delete process.env.DISPATCH_FROZEN_RELAUNCH_MS;
    Object.assign(actionTools, realTools);
  }
});

void test("a second freeze in the same phase gives needs_input with resume_failed and never flaps back to frozen", async () => {
  delete process.env.DISPATCH_FROZEN_RELAUNCH_MS;
  const { calls, fake } = frozenFixture();
  Object.assign(actionTools, fake);
  try {
    const { ids, since } = await frozenSession("frozen-twice");
    const frozen = { ...ids, pane: pane("frozen-compacted.txt") };
    await supervisePane(frozen, since + 15 * 60_000);
    assert.equal(calls.kill, 1);
    assert.equal(calls.relaunch, 1);
    const healthy = since + 16 * 60_000;
    await supervisePane({ ...ids, pane: pane("working.txt") }, healthy);
    assert.notEqual(sessionOf(ids.cardId)?.state, "frozen");
    await new Promise((resolve) => setTimeout(resolve, 5));
    await supervisePane(frozen, healthy + 60_000);
    await supervisePane(frozen, healthy + 120_000);
    const second = sessionOf(ids.cardId);
    assert.equal(second?.state, "frozen");
    const due = Math.max(
      Date.parse(second.stateSince!) + 15 * 60_000,
      healthy + 180_000,
    );
    await supervisePane(frozen, due);
    assert.equal(sessionOf(ids.cardId)?.state, "needs_input");
    assert.equal(sessionOf(ids.cardId)?.stateReason, "resume_failed");
    await supervisePane(frozen, due + 60_000);
    await supervisePane(frozen, due + 120_000);
    assert.equal(sessionOf(ids.cardId)?.state, "needs_input");
    assert.equal(sessionOf(ids.cardId)?.stateReason, "resume_failed");
    assert.equal(calls.kill, 1);
    assert.equal(calls.relaunch, 1);
    assert.equal(relaunchEvents(ids.cardId).length, 1);
  } finally {
    Object.assign(actionTools, realTools);
  }
});

void test("a server restart keeps a frozen session frozen with the same stateSince", async () => {
  const { ids } = await frozenSession("frozen-restart");
  const before = sessionOf(ids.cardId);
  const events = stateEvents(SBX, ids.cardId).length;
  dropWatcher(ids.tmuxSession);
  const frozen = { ...ids, pane: pane("frozen-compacted.txt") };
  await supervisePane(frozen, Date.now());
  await supervisePane(frozen, Date.now() + 1_000);
  const kept = sessionOf(ids.cardId);
  assert.equal(kept?.state, "frozen");
  assert.equal(kept?.stateSince, before?.stateSince);
  assert.equal(stateEvents(SBX, ids.cardId).length, events);
});

void test("a released session that samples a shell prompt keeps its state, records no event and plans no resume", async () => {
  const fake = installFakeTmux(env);
  const calls = { resume: 0, relaunch: 0 };
  Object.assign(actionTools, {
    resume: () => {
      calls.resume++;
      return Promise.resolve();
    },
    relaunch: () => {
      calls.relaunch++;
      return Promise.resolve("launched" as const);
    },
  });
  writeFileSync(path.join(fake.state, "at-prompt"), "");
  const shell = (title: string) => startedCard(SBX, title);

  const control = await shell("exited-idle");
  await store.setSessionStateIfSession(
    control.cardId,
    control.sessionId,
    "idle",
  );
  await supervisePane({ ...control, pane: pane("working.txt") });
  assert.ok(
    stateEvents(SBX, control.cardId).some((e) => e.data.to === "shell_prompt"),
    "without the hold, the same sample records shell_prompt",
  );
  calls.resume = 0;
  calls.relaunch = 0;

  const ids = await shell("released-shell");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "released");
  const events = stateEvents(SBX, ids.cardId).length;
  await supervisePane({ ...ids, pane: pane("working.txt") });
  await supervisePane({ ...ids, pane: pane("working.txt") });
  assert.equal(sessionOf(ids.cardId)?.state, "released");
  assert.equal(stateEvents(SBX, ids.cardId).length, events);
  assert.deepEqual(calls, { resume: 0, relaunch: 0 });
});

void test("a released session whose pane shows another foreground command writes no supervisor_state event and stays released", async () => {
  rmSync(path.join(env.root, "fake-tmux", "at-prompt"), { force: true });
  const control = await startedCard(SBX, "idle-working");
  await store.setSessionStateIfSession(
    control.cardId,
    control.sessionId,
    "idle",
  );
  await supervisePane({ ...control, pane: pane("working.txt") });
  assert.ok(
    stateEvents(SBX, control.cardId).some((e) => e.data.to === "working"),
    "without the hold, the same sample records working",
  );

  const ids = await startedCard(SBX, "released-working");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "released");
  const git = "$ git log\ncommit 1a2b3c\nAuthor: someone\n:";
  await supervisePane({ ...ids, pane: git });
  await supervisePane({ ...ids, pane: git });
  assert.equal(stateEvents(SBX, ids.cardId).length, 0);
  assert.equal(sessionOf(ids.cardId)?.state, "released");
});

void test("a released session whose pane shows an idle Claude with the ready footer ends the hold and writes a state event", async () => {
  rmSync(path.join(env.root, "fake-tmux", "at-prompt"), { force: true });
  const ids = await startedCard(SBX, "released-claude");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "released");
  await supervisePane({ ...ids, pane: pane("idle.txt") });
  assert.notEqual(sessionOf(ids.cardId)?.state, "released");
  assert.equal(
    stateEvents(SBX, ids.cardId).filter((e) => e.data.from === "released")
      .length,
    1,
  );
});

void test("superviseLost on a card whose active session is released plans no resume and keeps released", async () => {
  const calls = { resume: 0 };
  Object.assign(actionTools, {
    resume: () => {
      calls.resume++;
      return Promise.resolve();
    },
  });
  const ids = await startedCard(SBX, "released-lost");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "released");
  await store.markSessionLost(ids.cardId, ids.sessionId);
  assert.equal(store.getCard(ids.cardId)?.sessionLost, true);
  await superviseLost(ids.cardId);
  assert.equal(calls.resume, 0);
  assert.equal(supervisorEvents(SBX, ids.cardId).length, 0);
  assert.equal(sessionOf(ids.cardId)?.state, "released");
});

void test("the supervisor never restarts a stopped Done session, in superviseLost, the plan and the boot sweep", async () => {
  const calls = { resume: 0 };
  Object.assign(actionTools, {
    resume: () => {
      calls.resume++;
      return Promise.resolve();
    },
  });
  const ids = await startedCard(SBX, "stopped-done");
  await store.setSessionStateIfSession(ids.cardId, ids.sessionId, "idle");
  await store.moveCardManual(ids.cardId, "done");
  const seen: string[] = [];
  const listener = (event: { type: string }) => seen.push(event.type);
  store.on("activity", listener);
  await store.markSessionStopped(ids.cardId, ids.sessionId);
  store.off("activity", listener);
  assert.ok(!seen.includes("session_lost"));
  assert.equal(store.getCard(ids.cardId)?.sessionLost, true);
  assert.equal(sessionOf(ids.cardId)?.state, "stopped");

  await superviseLost(ids.cardId);
  const swept: string[] = [];
  await resumeLostAtBoot({
    supervise: (id) => {
      swept.push(id);
      return Promise.resolve();
    },
    sample: () => Promise.resolve(),
    log: () => undefined,
  });
  assert.ok(!swept.includes(ids.cardId));
  assert.equal(calls.resume, 0);
  assert.equal(supervisorEvents(SBX, ids.cardId).length, 0);
  assert.equal(sessionOf(ids.cardId)?.state, "stopped");

  const planned = planActions({
    from: "stopped",
    to: "stopped",
    loop: { engineActive: true, handoffPending: false, unitPhase: "1/1" },
    usageLimit: "wait",
    wokeAt: null,
    now: 1_000_000,
    memory: initialPlanMemory(),
  });
  assert.deepEqual(planned.actions, []);
});

async function finishedLoop(title: string, completion: "running" | "complete") {
  const ids = await startedCard(SBX, title);
  await store.setCardLaunch(ids.cardId, { direction: "run the loop" });
  await store.setLoopProgress(ids.cardId, {
    ...LOOP_PROGRESS,
    completion,
    engine: {
      active: true,
      iteration: 1,
      sessionId: "s-1",
      handoffPending: false,
      startedAt: null,
      closed: false,
    },
  });
  await store.applyMarker(
    ids.cardId,
    ids.sessionId,
    "agent_done",
    undefined,
    "DONE built",
    "status_agent_done",
  );
  ensureWatcher(ids.tmuxSession, null).progressRead = true;
  return ids;
}

async function idleTwice(ids: Awaited<ReturnType<typeof startedCard>>) {
  const t0 = Date.now();
  const at = (minute: number, name: string) =>
    supervisePane({ ...ids, pane: pane(name) }, t0 + minute * 60_000);
  for (const minute of [0, 1, 2]) await at(minute, "idle.txt");
  await at(3, "working.txt");
  for (const minute of [4, 5, 6]) await at(minute, "idle.txt");
}

void test("an unchanged pane keeps a complete loop in Agent done with its DONE marker", async () => {
  const ids = await finishedLoop("done-frozen", "complete");
  try {
    await idleTwice(ids);
    const card = store.getCard(ids.cardId);
    assert.equal(sessionOf(ids.cardId)?.state, "needs_input");
    assert.equal(card?.column, "agent_done");
    assert.equal(card?.lastMarker, "DONE built");
  } finally {
    dropWatcher(ids.tmuxSession);
  }
});

void test("an unchanged pane still moves a running loop in Agent done to Needs input", async () => {
  const ids = await finishedLoop("done-running", "running");
  try {
    await idleTwice(ids);
    assert.equal(sessionOf(ids.cardId)?.state, "needs_input");
    assert.equal(store.getCard(ids.cardId)?.column, "needs_input");
  } finally {
    dropWatcher(ids.tmuxSession);
  }
});

void test("an idle loop whose engine Dispatch only kept open gets no restart prompt", async () => {
  const ids = await startedCard(SBX, "kept-open");
  await store.setCardLaunch(ids.cardId, { direction: "run the loop" });
  await store.setLoopProgress(ids.cardId, {
    ...LOOP_PROGRESS,
    engine: {
      active: true,
      iteration: 1,
      sessionId: "s-1",
      handoffPending: false,
      startedAt: null,
      closed: false,
      keptOpen: true,
    },
  });
  ensureWatcher(ids.tmuxSession, null).progressRead = true;
  try {
    const t0 = Date.now();
    for (const minute of [0, 1, 2])
      await supervisePane(
        { ...ids, pane: pane("idle.txt") },
        t0 + minute * 60_000,
      );
    assert.equal(sessionOf(ids.cardId)?.state, "idle");
    const actions = store
      .listOrchestrationEvents(SBX, 0, 500)
      .filter((e) => e.cardId === ids.cardId && e.kind === "supervisor_action");
    assert.deepEqual(actions, []);
  } finally {
    dropWatcher(ids.tmuxSession);
  }
});

const LOOP_SLUG = LOOP_PROGRESS.slug;
const ENGINE_REL = path.join(".claude", "ralph-loop.local.md");
const PROMISE_PANE = `⏺ All units are green.\n  <promise>RALPH COMPLETE ${LOOP_SLUG}</promise>\n✻ Worked for 6s · done 4:01 AM\n❯ \n  Opus 5.5 · high  │  ██░░░░░░░░   17%  174k/1.0M\n`;
const DONE_PANE = PROMISE_PANE.replace(
  "✻ Worked",
  "  DISPATCH_STATUS: DONE - built\n✻ Worked",
);

async function completeLoop(title: string, blockedClose = false) {
  const root = mkdtempSync(path.join(env.root, `${title}-`));
  const ids = await startedCard(SBX, title, root);
  await store.setCardLaunch(ids.cardId, { direction: "run the loop" });
  const engine = path.join(root, ENGINE_REL);
  mkdirSync(path.dirname(engine), { recursive: true });
  writeFileSync(
    engine,
    `---\nactive: true\niteration: 1\nsession_id: s-1\ncompletion_promise: "RALPH COMPLETE ${LOOP_SLUG}"\n---\nbody\n`,
  );
  if (blockedClose)
    mkdirSync(path.join(`${engine}.done`, "keep"), { recursive: true });
  const seed = () =>
    store.setLoopProgress(ids.cardId, {
      ...LOOP_PROGRESS,
      completion: "complete",
      engine: {
        active: true,
        iteration: 1,
        sessionId: "s-1",
        handoffPending: false,
        startedAt: null,
        closed: false,
      },
    });
  await seed();
  ensureWatcher(ids.tmuxSession, null).progressRead = true;
  const closeRows = () =>
    store
      .listOrchestrationEvents(SBX, 0, 500)
      .filter(
        (e) =>
          e.cardId === ids.cardId &&
          e.kind === "supervisor_action" &&
          e.data.action === "close_loop",
      );
  return { ids, engine, seed, closeRows };
}

void test("a promise with no DONE line gives roadmap_complete and leaves the engine file in place", async () => {
  const loop = await completeLoop("promise-only");
  try {
    await supervisePane({ ...loop.ids, pane: PROMISE_PANE }, 10 * MINUTE);
    await supervisePane({ ...loop.ids, pane: PROMISE_PANE }, 20 * MINUTE);
    assert.equal(sessionOf(loop.ids.cardId)?.state, "roadmap_complete");
    assert.deepEqual(loop.closeRows(), []);
    assert.equal(existsSync(loop.engine), true);
    assert.equal(existsSync(`${loop.engine}.done`), false);
  } finally {
    dropWatcher(loop.ids.tmuxSession);
  }
});

void test("a promise and a DONE line close the engine with the reason done_marker", async () => {
  const loop = await completeLoop("promise-and-done");
  try {
    await supervisePane({ ...loop.ids, pane: DONE_PANE }, 10 * MINUTE);
    assert.equal(sessionOf(loop.ids.cardId)?.state, "roadmap_complete");
    assert.equal(loop.closeRows().length, 1);
    assert.equal(loop.closeRows()[0].data.result, "closed");
    assert.equal(loop.closeRows()[0].data.reason, "done_marker");
    assert.equal(existsSync(loop.engine), false);
    assert.match(
      readFileSync(`${loop.engine}.done`, "utf8"),
      /^closed_reason: done_marker$/m,
    );
  } finally {
    dropWatcher(loop.ids.tmuxSession);
  }
});

void test("a DONE line that arrives after the promise closes the engine on the next retry", async () => {
  const loop = await completeLoop("done-after-promise");
  try {
    await supervisePane({ ...loop.ids, pane: PROMISE_PANE }, 10 * MINUTE);
    assert.deepEqual(loop.closeRows(), []);
    await supervisePane({ ...loop.ids, pane: DONE_PANE }, 12 * MINUTE);
    assert.equal(loop.closeRows().length, 1);
    assert.equal(loop.closeRows()[0].data.reason, "done_marker");
    assert.equal(existsSync(loop.engine), false);
  } finally {
    dropWatcher(loop.ids.tmuxSession);
  }
});

void test("the close retry after a failed rename runs once a minute and only while the DONE line is seen", async () => {
  const loop = await completeLoop("retry-gated", true);
  try {
    const sample = async (pane: string, at: number) => {
      await loop.seed();
      await supervisePane({ ...loop.ids, pane }, at);
    };
    await sample(DONE_PANE, 10 * MINUTE);
    assert.equal(loop.closeRows().length, 1);
    assert.match(String(loop.closeRows()[0].data.result), /^failed/);
    await sample(DONE_PANE, 10 * MINUTE + 30_000);
    assert.equal(loop.closeRows().length, 1);
    await sample(DONE_PANE, 11 * MINUTE + 1_000);
    assert.equal(loop.closeRows().length, 2);
    await sample(PROMISE_PANE, 13 * MINUTE);
    await sample(PROMISE_PANE, 15 * MINUTE);
    assert.equal(loop.closeRows().length, 2);
    await sample(DONE_PANE, 17 * MINUTE);
    assert.equal(loop.closeRows().length, 3);
    assert.equal(existsSync(loop.engine), true);
  } finally {
    dropWatcher(loop.ids.tmuxSession);
  }
});

void test("a DONE line 10 s after a promise-only read closes the engine without waiting for the retry", async () => {
  const loop = await completeLoop("done-ten-seconds-after-promise");
  try {
    await supervisePane({ ...loop.ids, pane: PROMISE_PANE }, 10 * MINUTE);
    assert.equal(sessionOf(loop.ids.cardId)?.state, "roadmap_complete");
    assert.deepEqual(loop.closeRows(), []);
    await supervisePane({ ...loop.ids, pane: DONE_PANE }, 10 * MINUTE + 10_000);
    assert.equal(loop.closeRows().length, 1);
    assert.equal(loop.closeRows()[0].data.result, "closed");
    assert.equal(loop.closeRows()[0].data.reason, "done_marker");
    assert.equal(existsSync(loop.engine), false);
  } finally {
    dropWatcher(loop.ids.tmuxSession);
  }
});

const PERMISSION = pane("permission-prompt.txt");
const DANGER = pane("dangerous-delete.txt");
const WORKING = pane("working.txt");

const observe = async (
  card: Awaited<ReturnType<typeof startedCard>>,
  ...panes: string[]
) => {
  for (const text of panes)
    await observePermissionDialog({ ...card, pane: text });
};

const columnOf = (cardId: string) => store.getCard(cardId)?.column;

const noticed: (string | null | undefined)[] = [];
store.on("activity", (e: { type: string; cardId?: string | null }) => {
  if (e.type === "status_needs_input") noticed.push(e.cardId);
});
const notices = (cardId: string) =>
  noticed.filter((id) => id === cardId).length;

void test("a permission dialog in the pane moves the card on the second sample, with no hook", async () => {
  for (const [title, text] of [
    ["pane-perm", PERMISSION],
    ["pane-danger", DANGER],
  ]) {
    const card = await startedCard(DEFAULT_BOARD_KEY, title);
    await observe(card, text);
    assert.equal(columnOf(card.cardId), "in_progress");
    await observe(card, text, text, text);
    assert.equal(columnOf(card.cardId), "needs_input");
    assert.equal(notices(card.cardId), 1);
  }
});

void test("the hook and the pane give one notice, and the card moves back when the dialog is gone", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-hook");
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  await observe(card, PERMISSION, PERMISSION);
  assert.equal(notices(card.cardId), 1);
  await observe(card, WORKING);
  assert.equal(columnOf(card.cardId), "needs_input");
  await observe(card, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a wait whose dialog the pane never showed ends after five empty samples, not two", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-unseen");
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  await observe(card, WORKING, WORKING, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "needs_input");
  await observe(card, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a wait the user answered while Dispatch was down ends after the restart", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-down");
  await observe(card, PERMISSION, PERMISSION);
  forgetPermissionWait(card.cardId, card.sessionId);
  await observe(card, WORKING, WORKING, WORKING, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a DONE line does not hide a dialog that is still open, and the same DONE works again after the answer", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-done");
  const done = () =>
    store.applyMarker(
      card.cardId,
      card.sessionId,
      "agent_done",
      "ok",
      "DONE ok",
      "status_agent_done",
    );
  await observe(card, PERMISSION, PERMISSION);
  await done();
  await observe(card, PERMISSION, PERMISSION);
  assert.equal(columnOf(card.cardId), "needs_input");
  await observe(card, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
  await done();
  assert.equal(columnOf(card.cardId), "agent_done");
});

void test("a question whose text looks like a permission dialog sends no second notice", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-question");
  await applyHookEvent(card.cardId, card.sessionId, {
    hook_event_name: "PreToolUse",
    tool_name: "AskUserQuestion",
    tool_use_id: "toolu_1",
  });
  await observe(card, PERMISSION, PERMISSION);
  assert.equal(notices(card.cardId), 1);
  assert.equal(
    store.getCard(card.cardId)?.statusReason,
    "waiting on AskUserQuestion",
  );
});

void test("a question right after an approved permission does not leave the card in Needs input", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-then-question");
  const question = (hook_event_name: string) =>
    applyHookEvent(card.cardId, card.sessionId, {
      hook_event_name,
      tool_name: "AskUserQuestion",
      tool_use_id: "toolu_2",
    });
  await observe(card, PERMISSION, PERMISSION);
  await question("PreToolUse");
  await question("PostToolUse");
  await observe(card, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a question answered over an open dialog leaves the card to the dialog", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-under-question");
  const event = (hook_event_name: string, tool_name: string) =>
    applyHookEvent(card.cardId, card.sessionId, {
      hook_event_name,
      tool_name,
      tool_use_id: "toolu_3",
    });
  await observe(card, PERMISSION, PERMISSION);
  await event("PreToolUse", "AskUserQuestion");
  await event("PostToolUse", "Read");
  assert.equal(columnOf(card.cardId), "needs_input");
  assert.equal(
    store.getCard(card.cardId)?.statusReason,
    "waiting on permission for a tool",
  );
  await observe(card, PERMISSION, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a card the user drags out of Needs input is not moved again by the same dialog", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-drag");
  await observe(card, PERMISSION, PERMISSION);
  await store.flipBack(card.cardId, card.sessionId);
  await observe(card, PERMISSION, PERMISSION);
  assert.equal(columnOf(card.cardId), "in_progress");
  assert.equal(notices(card.cardId), 1);
});

void test("a sample for a session the card does not own opens no wait", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-foreign");
  await observe({ ...card, tmuxSession: "dsp-other" }, PERMISSION, PERMISSION);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a server restart with the dialog open sends no second notice, and the answer still moves the card back", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-restart");
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  forgetPermissionWait(card.cardId, card.sessionId);
  await observe(card, PERMISSION, PERMISSION);
  assert.equal(notices(card.cardId), 1);
  await observe(card, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("a second dialog right after the first answer gives its own notice", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-second");
  await observe(card, PERMISSION, PERMISSION, WORKING, WORKING);
  assert.equal(columnOf(card.cardId), "in_progress");
  await observe(card, DANGER, DANGER);
  assert.equal(columnOf(card.cardId), "needs_input");
  assert.equal(notices(card.cardId), 2);
});

void test("a DONE line right after an answer does not hide the next dialog", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "pane-gap");
  await observe(card, PERMISSION, PERMISSION, WORKING);
  await store.applyMarker(
    card.cardId,
    card.sessionId,
    "agent_done",
    "ok",
    "DONE ok",
    "status_agent_done",
  );
  await observe(card, DANGER, DANGER);
  assert.equal(columnOf(card.cardId), "needs_input");
  assert.equal(notices(card.cardId), 2);
});

const REFUSED =
  /^Supervisor answered No: Dangerous rm operation on possibly-empty variable path/;

/** Script the fake pane so `Down` moves the cursor to No and `Enter` closes the dialog. */
function scriptDangerDialog(tmuxSession: string): void {
  const state = path.join(env.root, "fake-tmux");
  const onNo = DANGER.replace(" ❯ 1. Yes", "   1. Yes").replace(
    "   2. No",
    " ❯ 2. No",
  );
  rmSync(path.join(state, "at-prompt"), { force: true });
  writeFileSync(path.join(state, `pane.${tmuxSession}`), DANGER);
  writeFileSync(path.join(state, `next.${tmuxSession}.1`), onNo);
  writeFileSync(path.join(state, `next.${tmuxSession}.2`), WORKING);
}

void test("a dangerous delete that the supervisor refused shows the refusal on the card after it moves back", async () => {
  const card = await startedCard(SBX, "refused-hook");
  scriptDangerDialog(card.tmuxSession);
  await applyHookEvent(card.cardId, card.sessionId, {
    hook_event_name: "PermissionRequest",
    tool_name: "Bash",
    tool_input: { command: "rm -f $SB/*.out" },
  });
  assert.equal(columnOf(card.cardId), "needs_input");
  for (const text of [DANGER, DANGER, WORKING, WORKING]) {
    await observe(card, text);
    await supervisePane({ ...card, pane: text });
  }
  assert.equal(columnOf(card.cardId), "in_progress");
  assert.match(store.getCard(card.cardId)?.statusReason ?? "", REFUSED);
  assert.equal(notices(card.cardId), 1);
});

void test("a refusal with no open wait shows on the card at once and sends no notice", async () => {
  const card = await startedCard(SBX, "refused-no-wait");
  scriptDangerDialog(card.tmuxSession);
  await supervisePane({ ...card, pane: DANGER });
  await supervisePane({ ...card, pane: DANGER });
  assert.equal(columnOf(card.cardId), "in_progress");
  assert.match(store.getCard(card.cardId)?.statusReason ?? "", REFUSED);
  assert.equal(notices(card.cardId), 0);
});

void test("a refusal does not replace the reason of a sibling question that keeps the card in needs input", async () => {
  const card = await startedCard(SBX, "refused-sibling");
  const reserved = await store.reserveNewSession(
    card.cardId,
    store.getCard(card.cardId)!.identifier,
  );
  await store.completeStart(card.cardId, reserved!.sessionId, {
    workspacePath: "/tmp/ws-refused-sibling-2",
    tmuxSession: "dsp-refused-sibling-2",
    branch: "refused-sibling-2",
  });
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  await store.applyMarker(
    card.cardId,
    reserved!.sessionId,
    "needs_input",
    "sibling question",
    "NEEDS_INPUT sibling",
    "status_needs_input",
  );
  await showRefusal(card.cardId, card.sessionId, "pane: refused");
  await closePermissionWait(card.cardId, card.sessionId);
  assert.equal(columnOf(card.cardId), "needs_input");
  assert.equal(store.getCard(card.cardId)?.statusReason, "sibling question");
});

void test("a wait that ends before its open is written leaves the card in progress", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "wait-race");
  const opened = openPermissionWait(card.cardId, card.sessionId, "Bash");
  await closePermissionWait(card.cardId, card.sessionId);
  await opened;
  assert.equal(columnOf(card.cardId), "in_progress");
});

void test("an end of the first wait does not end a second one that opened meanwhile", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "wait-second");
  const first = openPermissionWait(card.cardId, card.sessionId, "Bash");
  const closed = closePermissionWait(card.cardId, card.sessionId);
  const second = openPermissionWait(card.cardId, card.sessionId, "Edit");
  await Promise.all([first, closed, second]);
  assert.equal(columnOf(card.cardId), "needs_input");
});

void test("a wait that is closing reads as none, and stays none after the card moved back", async () => {
  const card = await startedCard(DEFAULT_BOARD_KEY, "wait-closing");
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  assert.ok(permissionWaitOf(card.cardId, card.sessionId));
  const closed = closePermissionWait(card.cardId, card.sessionId);
  await Promise.resolve();
  assert.equal(permissionWaitOf(card.cardId, card.sessionId), undefined);
  await closed;
  assert.equal(columnOf(card.cardId), "in_progress");
  assert.equal(permissionWaitOf(card.cardId, card.sessionId), undefined);
});

void test("a refusal shown on a wait survives a second dialog that opens before the close", async () => {
  const card = await startedCard(SBX, "refused-second");
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  await showRefusal(card.cardId, card.sessionId, "pane: refused");
  await openPermissionWait(card.cardId, card.sessionId, "Bash");
  await closePermissionWait(card.cardId, card.sessionId);
  assert.equal(columnOf(card.cardId), "in_progress");
  assert.match(
    store.getCard(card.cardId)?.statusReason ?? "",
    /^Supervisor answered No/,
  );
});
