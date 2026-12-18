import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { parseBoardKey } from "../../../shared/board-key.js";

isolateEnv();
const { store } = await import("../../store/board.store.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { applyHookEvent } =
  await import("../../services/orchestration/hook-events.js");
const { forgetCardStatus, sessionActive, startCardStatus, turnEnded } =
  await import("./index.js");
const { initialWatchdogMemory, runWatchdogTick, startCardWatchdog } =
  await import("./card-watchdog.service.js");
const { fakeWatchdogDeps, listWorkerIn } =
  await import("../../test-support/fake-watchdog-deps.js");
const { endedPane } = await import("../../test-support/in-progress-rule.js");

setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
mock.timers.enable({ apis: ["setTimeout"] });

const CONV = "11111111-2222-4333-8444-555555555555";
const TICK = 20_000;
const HOLD = 5 * 60_000;

const stops: (() => void)[] = [];
const made: string[] = [];
let works = false;
let dialog = false;
let readAnswers: (string | null)[] = [null];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const id of made.splice(0)) await store.moveCardManual(id, "parked");
  works = false;
  dialog = false;
  readAnswers = [null];
});

function wireOwner(): void {
  let reads = 0;
  stops.push(
    startCardStatus({
      readSession: () => {
        const answer = readAnswers[Math.min(reads++, readAnswers.length - 1)];
        return Promise.resolve(answer === null ? null : { status: answer });
      },
      dispatchWorks: () => works,
      dialogWaits: () => dialog,
    }),
  );
}

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    await store.clearNotice("no-such-card");
  }
}

async function pass(ms: number): Promise<void> {
  mock.timers.tick(ms);
  await settle();
}

async function startedCard(title: string, board = DEFAULT_BOARD_KEY) {
  const created = await store.createLocalCard(board, title, "");
  made.push(created.id);
  await store.completeStart(created.id, undefined, {
    workspacePath: `/tmp/ws-${title}`,
    tmuxSession: `dsp-${title}`,
    branch: title,
  });
  const card = () => store.getCard(created.id)!;
  const ref = { cardId: created.id, sessionId: card().activeSessionId! };
  return { ref, card, tmux: `dsp-${title}`, id: created.id };
}

const end = (text: string) => ({
  text,
  promptId: undefined,
  claudeSessionId: undefined,
  tasks: undefined,
  wakes: undefined,
});

const stopEvent = (text: string) => ({
  hook_event_name: "Stop",
  session_id: CONV,
  last_assistant_message: text,
  stop_hook_active: false,
  background_tasks: [],
  session_crons: [],
});

const statusRows = (id: string) =>
  store
    .listEvents(DEFAULT_BOARD_KEY, id, 50)
    .filter((e) => /^status_/.test(e.type));

function rig() {
  const fake = fakeWatchdogDeps();
  const memory = initialWatchdogMemory(0);
  let now = 0;
  fake.deps.clock = () => now;
  const tick = async (): Promise<void> => {
    await runWatchdogTick(memory, fake.deps, now);
    now += TICK;
  };
  const skip = (ms: number): void => {
    now += ms;
  };
  return { ...fake, memory, tick, skip };
}

void test("gap: a compaction inside the 5 s check leaves the card for the watchdog, which moves it after two idle ticks", async () => {
  readAnswers = [null];
  wireOwner();
  const { deps, world } = fakeWatchdogDeps();
  const { ref, card, tmux, id } = await startedCard("gap-compaction");
  world.pids?.set(tmux, [100]);
  world.table?.set(100, [101]);
  stops.push(startCardWatchdog(deps));

  await applyHookEvent(ref.cardId, ref.sessionId, stopEvent("Done for now."));
  await pass(1_000);
  await applyHookEvent(ref.cardId, ref.sessionId, {
    hook_event_name: "SessionStart",
    session_id: CONV,
    source: "compact",
  });
  listWorkerIn(
    world,
    "/folder-a",
    tmux,
    { sessionId: CONV, status: "idle" },
    101,
  );

  await pass(5_000);
  assert.equal(card().column, "in_progress");
  await pass(TICK);
  assert.equal(card().column, "in_progress");
  await pass(TICK);
  assert.equal(card().column, "needs_input");
  assert.equal(statusRows(id).length, 1);
});

void test("gap: a failed idle check read leaves the card for the watchdog list, which says idle", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  try {
    readAnswers = [null];
    wireOwner();
    const { deps, world } = fakeWatchdogDeps();
    const { ref, card, tmux } = await startedCard("gap-failed-read");
    world.pids?.set(tmux, [100]);
    world.table?.set(100, [101]);
    listWorkerIn(
      world,
      "/folder-a",
      tmux,
      { sessionId: CONV, status: "idle" },
      101,
    );
    await applyHookEvent(ref.cardId, ref.sessionId, stopEvent("Done for now."));
    await pass(5_000);
    assert.equal(card().column, "in_progress");
    stops.push(startCardWatchdog(deps));
    await settle();
    assert.equal(card().column, "in_progress");
    await pass(TICK);
    assert.equal(card().column, "needs_input");
  } finally {
    warn.mock.restore();
  }
});

void test("gap: both list reads failing leave the hook and a ready pane, which move the card after two ticks", async () => {
  const warn = mock.method(console, "warn", () => undefined);
  try {
    readAnswers = [null];
    wireOwner();
    const { deps, world } = fakeWatchdogDeps();
    const { ref, card, tmux } = await startedCard("gap-both-fail");
    world.pids?.set(tmux, [100]);
    world.table?.set(100, [101]);
    world.lists.set("/folder-a", null);
    world.text.set(`=${tmux}:`, endedPane("Done for now."));
    await applyHookEvent(ref.cardId, ref.sessionId, stopEvent("Done for now."));
    await pass(5_000);
    stops.push(startCardWatchdog(deps));
    await settle();
    assert.equal(card().column, "in_progress");
    await pass(TICK);
    assert.equal(card().column, "needs_input");
  } finally {
    warn.mock.restore();
  }
});

void test("no live session makes no list, process or tmux call", async () => {
  const r = rig();
  await r.tick();
  assert.deepEqual(r.world.calls, {
    lists: [],
    panePids: 0,
    table: 0,
    captures: [],
    prompts: [],
  });
});

void test("one list call serves each config folder, and one pane and process read serves the tick", async () => {
  wireOwner();
  const r = rig();
  for (const [name, folder] of [
    ["folder-one", "/folder-a"],
    ["folder-two", "/folder-a"],
    ["folder-three", "/folder-b"],
  ] as const) {
    const c = await startedCard(name);
    r.world.folderOf.set(c.id, folder);
    listWorkerIn(r.world, folder, c.tmux, { sessionId: CONV, status: "busy" });
  }
  await r.tick();
  assert.deepEqual([...r.world.calls.lists].sort(), ["/folder-a", "/folder-b"]);
  assert.equal(r.world.calls.panePids, 1);
  assert.equal(r.world.calls.table, 1);
  assert.deepEqual(r.world.calls.captures, []);
});

void test("the first run is at once, the next after 20 s, and stop ends the timer", async () => {
  wireOwner();
  const { deps, world } = fakeWatchdogDeps();
  const { tmux } = await startedCard("boot-run");
  listWorkerIn(world, "/folder-a", tmux, { sessionId: CONV, status: "busy" });
  const stop = startCardWatchdog(deps);
  await settle();
  assert.equal(world.calls.lists.length, 1);
  await pass(TICK - 1);
  assert.equal(world.calls.lists.length, 1);
  await pass(1);
  assert.equal(world.calls.lists.length, 2);
  stop();
  await pass(TICK * 3);
  assert.equal(world.calls.lists.length, 2);
});

void test("an idle verdict moves the card on the second tick, not the first", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("two-ticks");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  await turnEnded(ref, end("Text."));
  await r.tick();
  assert.equal(card().column, "in_progress");
  await r.tick();
  assert.equal(card().column, "needs_input");
});

void test("a flip-flop or a new fact resets the streak", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("reset");
  listWorkerIn(
    r.world,
    "/folder-a",
    tmux,
    { sessionId: CONV, status: "idle" },
    5001,
  );
  await turnEnded(ref, end("Text."));
  const entry = r.world.lists.get("/folder-a")![0];
  await r.tick();
  entry.status = "busy";
  await r.tick();
  entry.status = "idle";
  await r.tick();
  assert.equal(card().column, "in_progress");
  sessionActive(ref.cardId, ref.sessionId);
  await r.tick();
  assert.equal(card().column, "in_progress");
  await r.tick();
  assert.equal(card().column, "needs_input");
});

void test("a tick that fires late after a sleep clears the streaks", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("late");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  await turnEnded(ref, end("Text."));
  const log = mock.method(console, "log", () => undefined);
  try {
    await r.tick();
    r.skip(2 * TICK + 1);
    await r.tick();
    assert.equal(card().column, "in_progress");
    assert.equal(log.mock.calls.length, 1);
    await r.tick();
    assert.equal(card().column, "needs_input");
  } finally {
    log.mock.restore();
  }
});

void test("the work of Dispatch holds the card for 5 minutes, then the watchdog moves it", async () => {
  works = true;
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("hold");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  await turnEnded(ref, end("Text."));
  for (let t = 0; t <= HOLD; t += TICK) await r.tick();
  assert.equal(card().column, "in_progress");
  for (let t = 0; t < 4; t++) await r.tick();
  assert.equal(card().column, "needs_input");
});

void test("a waiting dialog that another writer holds blocks the verdict", async () => {
  dialog = true;
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("dialog-blocks");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  await turnEnded(ref, end("Text."));
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
});

void test("a busy shell under a card that said DONE keeps Agent Done", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("done-busy");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "busy" });
  await turnEnded(ref, end("DISPATCH_STATUS: DONE - built it"));
  assert.equal(card().column, "agent_done");
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "agent_done");
});

void test("a card in Needs Input never goes to Agent Done", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("ask-idle");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  await turnEnded(ref, end("DISPATCH_STATUS: NEEDS_INPUT - pick a name"));
  assert.equal(card().column, "needs_input");
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "needs_input");
});

void test("a list entry whose pid is outside the pane tree is not the session", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("other-pid");
  r.world.pids?.set(tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.lists.set("/folder-a", [
    { sessionId: CONV, status: "idle", pid: 999 },
  ]);
  await turnEnded(ref, end("Text."));
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
  assert.equal(r.world.calls.captures.length, 3);
});

void test("a card whose terminal is lost goes to Needs Input when its board has the supervisor off", async () => {
  wireOwner();
  const r = rig();
  const { ref, card } = await startedCard("lost-off");
  await store.markSessionLost(ref.cardId, ref.sessionId);
  assert.equal(card().sessionLost, true);
  await r.tick();
  assert.equal(card().column, "in_progress");
  await r.tick();
  assert.equal(card().column, "needs_input");
  assert.deepEqual(r.world.calls.lists, []);
});

void test("a lost card of a board with the supervisor on is skipped", async () => {
  wireOwner();
  const r = rig();
  const key = parseBoardKey("WDOG") as typeof DEFAULT_BOARD_KEY;
  await store.createBoard({
    key,
    name: "Watchdog board",
    workspaceRoot: "/wdog/sessions",
    repositories: [],
    linearTeamKeys: [],
  });
  assert.equal(store.getBoard(key)?.policy.supervisor, "on");
  const { ref, card } = await startedCard("lost-on", key);
  await store.markSessionLost(ref.cardId, ref.sessionId);
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
});

void test("the work of Dispatch does not pull a card back from Agent Done after a status word", async () => {
  works = true;
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("hold-word");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  await turnEnded(ref, end("DISPATCH_STATUS: DONE - built it"));
  assert.equal(card().column, "agent_done");
  const notice = card().notice;
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "agent_done");
  assert.deepEqual(card().notice, notice);
});

void test("a hold that stopped counting starts again when it comes back", async () => {
  works = true;
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("hold-restart");
  listWorkerIn(r.world, "/folder-a", tmux, { sessionId: CONV, status: "idle" });
  const entry = r.world.lists.get("/folder-a")![0];
  await turnEnded(ref, end("Text."));
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
  works = false;
  delete entry.status;
  for (let t = 0; t <= HOLD; t += TICK) await r.tick();
  works = true;
  entry.status = "idle";
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
});

void test("the listed pid nearest to the pane decides when two are in one tree", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, tmux } = await startedCard("nearest-pid");
  r.world.pids?.set(tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.table?.set(101, [102]);
  r.world.lists.set("/folder-a", [
    { sessionId: CONV, status: "busy", pid: 102 },
    { sessionId: CONV, status: "idle", pid: 101 },
  ]);
  await turnEnded(ref, end("Text."));
  await r.tick();
  await r.tick();
  assert.equal(card().column, "needs_input");
});

void test("a sibling session at a shell prompt does not move the card, and its folder is not read", async () => {
  wireOwner();
  const r = rig();
  const { id, card, tmux } = await startedCard("sibling");
  const sibling = card().activeSessionId!;
  const reserved = await store.reserveNewSession(id, card().identifier);
  await store.completeStart(id, reserved!.sessionId, {
    workspacePath: "/tmp/ws-sibling-2",
    tmuxSession: "dsp-sibling-2",
    branch: "sibling-2",
  });
  assert.notEqual(card().activeSessionId, sibling);
  r.world.folderOf.set(sibling, "/folder-b");
  r.world.lists.set("/folder-b", []);
  r.world.pids?.set(tmux, [200]);
  r.world.table?.set(200, [201]);
  r.world.prompt.set(tmux, true);
  listWorkerIn(r.world, "/folder-a", "dsp-sibling-2", {
    sessionId: CONV,
    status: "busy",
  });
  await r.tick();
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
  assert.deepEqual([...new Set(r.world.calls.lists)], ["/folder-a"]);
});

void test("after a restart a stored shell clears when the list says idle, and a stored agent keeps the card", async () => {
  wireOwner();
  const r = rig();
  const stored = (
    c: { card: () => ReturnType<typeof store.getCard> },
    sid: string,
  ) => c.card()?.sessions?.find((s) => s.id === sid)?.pendingWork;

  const shell = await startedCard("restart-shell");
  listWorkerIn(r.world, "/folder-a", shell.tmux, {
    sessionId: CONV,
    status: "idle",
  });
  await turnEnded(shell.ref, {
    ...end("Text."),
    tasks: [{ id: "s", type: "shell", description: "run the suite" }],
    wakes: [],
  });
  forgetCardStatus(shell.ref.cardId, shell.ref.sessionId);
  await r.tick();
  await r.tick();
  assert.equal(shell.card().column, "needs_input");
  assert.equal(stored(shell, shell.ref.sessionId), undefined);

  const agent = await startedCard("restart-agent");
  listWorkerIn(r.world, "/folder-a", agent.tmux, {
    sessionId: CONV,
    status: "idle",
  });
  await turnEnded(agent.ref, {
    ...end("Text."),
    tasks: [{ id: "a", type: "agent", description: "review" }],
    wakes: [],
  });
  forgetCardStatus(agent.ref.cardId, agent.ref.sessionId);
  await r.tick();
  await r.tick();
  assert.equal(agent.card().column, "in_progress");
  assert.ok(stored(agent, agent.ref.sessionId));
});

void test("parked sessions are ignored with and without tmux", async () => {
  wireOwner();
  const r = rig();
  const { ref, card, id } = await startedCard("released");
  await store.setSessionStateIfSession(id, ref.sessionId, "released");
  await r.tick();
  await r.tick();
  assert.deepEqual(r.world.calls.captures, []);
  assert.equal(card().column, "in_progress");
  await store.markSessionLost(id, ref.sessionId);
  await r.tick();
  await r.tick();
  assert.equal(card().column, "in_progress");
});

void test("a watchdog read that finishes after parking cannot move the card", async () => {
  wireOwner();
  const r = rig();
  const { ref, id, card } = await startedCard("park-during-read");
  await startedCard("another-live-session");
  await store.markSessionLost(id, ref.sessionId);
  await r.tick();
  r.deps.panePids = async () => {
    await store.setSessionStateIfSession(id, ref.sessionId, "released");
    return new Map();
  };
  await r.tick();
  assert.equal(card().sessions?.[0]?.state, "released");
  assert.equal(card().column, "in_progress");
});
