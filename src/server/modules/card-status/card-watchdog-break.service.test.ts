import test, { afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

isolateEnv();
const { store } = await import("../../store/board.store.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { applyHookEvent } =
  await import("../../services/orchestration/hook-events.js");
const {
  forgetCardStatus,
  paneMarkerSeen,
  startCardStatus,
  turnEnded,
  turnStarted,
} = await import("./index.js");
const { initialWatchdogMemory, runWatchdogTick } =
  await import("./card-watchdog.service.js");
const { fakeWatchdogDeps, listWorkerIn } =
  await import("../../test-support/fake-watchdog-deps.js");
const { endedPane } = await import("../../test-support/in-progress-rule.js");

setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
await store.load();
mock.timers.enable({ apis: ["setTimeout"] });

const CONV = "11111111-2222-4333-8444-555555555555";
const TICK = 20_000;

const stops: (() => void)[] = [];
const made: string[] = [];
let works = false;
let dialog = false;
let rejectRead = false;
let readAnswers: (string | null)[] = [null];

afterEach(async () => {
  for (const stop of stops.splice(0)) stop();
  for (const id of made.splice(0)) await store.moveCardManual(id, "parked");
  works = false;
  dialog = false;
  rejectRead = false;
  readAnswers = [null];
});

function wireOwner(): void {
  let reads = 0;
  stops.push(
    startCardStatus({
      readSession: () => {
        if (rejectRead) return Promise.reject(new Error("boom"));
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
  let ended = 0;
  fake.deps.clock = () => ended;
  const at = async (ms: number, endMs = ms): Promise<void> => {
    ended = endMs;
    await runWatchdogTick(memory, fake.deps, ms);
  };
  const tick = async (): Promise<void> => {
    await at(now);
    now += TICK;
  };
  const skip = (ms: number): void => {
    now += ms;
  };
  return { ...fake, memory, tick, skip, at };
}

type Rig = ReturnType<typeof rig>;
type Entry = { sessionId?: string; status?: string; waitingFor?: string };

let pidSeq = 1000;

function gate(): { promise: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** Make the next list read of `r` wait for the gate and then answer like the original. */
function hold(r: Rig): { open: () => void } {
  const original = r.deps.readList!;
  const g = gate();
  r.deps.readList = async (dir) => {
    r.deps.readList = original;
    await g.promise;
    return original(dir);
  };
  return g;
}

const moveAutoRows = (id: string) =>
  store
    .listEvents(DEFAULT_BOARD_KEY, id, 100)
    .filter(
      (e) =>
        e.type === "move_auto" &&
        JSON.stringify(e).includes("watchdog: agent is busy"),
    );

const reasonOf = (id: string) => store.getCard(id)?.statusReason;

function spaceMs(): void {
  const start = Date.now();
  while (Date.now() - start < 2) continue;
}

async function ticks(r: Rig, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    spaceMs();
    await r.tick();
  }
}

function listed(r: Rig, tmux: string, entry: Entry, folder = "/folder-a") {
  pidSeq += 10;
  listWorkerIn(
    r.world,
    folder,
    tmux,
    { sessionId: CONV, ...entry },
    pidSeq + 1,
  );
  return r.world.lists.get(folder)!.find((e) => e.pid === pidSeq + 1)!;
}

async function ended(r: Rig, name: string, entry: Entry | null = {}) {
  const c = await startedCard(name);
  const e =
    entry === null ? null : listed(r, c.tmux, { status: "idle", ...entry });
  await turnEnded(c.ref, end("Text."));
  await pass(5_000);
  return { ...c, e: e! };
}

async function running(r: Rig, name: string, entry: Entry) {
  const c = await startedCard(name);
  const e = listed(r, c.tmux, entry);
  await turnStarted(c.ref, "go");
  return { ...c, e };
}

const storedWork = (c: { card: () => ReturnType<typeof store.getCard> }) =>
  c.card()?.sessions?.find((s) => s.id === c.card()?.activeSessionId)
    ?.pendingWork;

const shellEnd = (wakes: object[] = []) => ({
  ...end("Text."),
  tasks: [{ id: "s", type: "shell", description: "run the suite" }],
  wakes,
});

function silence() {
  const log = mock.method(console, "log", () => undefined);
  const warn = mock.method(console, "warn", () => undefined);
  const lines = (m: typeof log) =>
    m.mock.calls.map((c) => String(c.arguments[0]));
  return {
    log,
    warn,
    logLines: () => lines(log),
    warnLines: () => lines(warn),
    restore: () => {
      log.mock.restore();
      warn.mock.restore();
    },
  };
}

void test("A1: a prompt inside tick 2 makes the idle verdict stale", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "a1");
  await r.tick();
  const g = hold(r);
  const t = r.tick();
  await settle();
  await turnStarted(c.ref, "go");
  c.e.status = "busy";
  g.open();
  await t;
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(moveAutoRows(c.id).length, 0);
  assert.equal(c.card().notice, undefined);
  await r.tick();
  await r.tick();
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

void test("A2: a Stop with a shell inside tick 2 makes the verdict stale", async () => {
  wireOwner();
  const r = rig();
  const c = await running(r, "a2", { status: "idle" });
  await r.tick();
  const g = hold(r);
  const t = r.tick();
  await settle();
  await turnEnded(c.ref, shellEnd());
  g.open();
  await t;
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(moveAutoRows(c.id).length, 0);
  assert.equal(c.card().notice, undefined);
  assert.equal(storedWork(c)?.description, "run the suite");
});

void test("A3: an armed owner check blocks the watchdog, then the owner wins once", async () => {
  readAnswers = ["idle"];
  wireOwner();
  const r = rig();
  const c = await startedCard("a3");
  listed(r, c.tmux, { status: "idle" });
  await applyHookEvent(c.ref.cardId, c.ref.sessionId, stopEvent("Text."));
  for (const ms of [0, 20_000, 40_000, 60_000]) await r.at(ms);
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  await pass(5_000);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(c.card().notice?.key, "turn_ended");
  assert.equal(c.card().notice?.repeat, undefined);
  const notice = c.card().notice;
  const s = silence();
  try {
    for (const ms of [80_000, 100_000, 120_000]) await r.at(ms);
    assert.equal(statusRows(c.id).length, 1);
    assert.deepEqual(c.card().notice, notice);
    assert.equal(
      s.logLines().filter((l) => l.includes("watchdog moved")).length,
      0,
    );
  } finally {
    s.restore();
  }
});

void test("A4: a rejected owner read does not block the watchdog for good", async () => {
  rejectRead = true;
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, "a4");
    await ticks(r, 2);
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
    assert.equal(c.card().notice?.key, "turn_ended");
  } finally {
    s.restore();
  }
});

void test("A5a: a card the user dragged back is moved again after two idle ticks", async () => {
  readAnswers = ["idle"];
  wireOwner();
  const r = rig();
  const c = await startedCard("a5a");
  listed(r, c.tmux, { status: "idle" });
  await applyHookEvent(c.ref.cardId, c.ref.sessionId, stopEvent("Text."));
  await pass(5_000);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  await store.moveCardManual(c.id, "in_progress");
  await ticks(r, 1);
  assert.equal(c.card().column, "in_progress");
  await ticks(r, 1);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 2);
  assert.equal(c.card().notice?.key, "turn_ended");
  console.log(`OBS A5a repeat=${String(c.card().notice?.repeat)}`);
});

void test("A5b: a card in Agent Done stays there under idle and busy ticks", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("a5b");
  const e = listed(r, c.tmux, { status: "idle" });
  await turnEnded(c.ref, end("DISPATCH_STATUS: DONE - built it"));
  assert.equal(c.card().column, "agent_done");
  const rows = statusRows(c.id).length;
  await ticks(r, 4);
  assert.equal(c.card().column, "agent_done");
  e.status = "busy";
  await ticks(r, 4);
  assert.equal(c.card().column, "agent_done");
  assert.equal(statusRows(c.id).length, rows);
  assert.equal(moveAutoRows(c.id).length, 0);
});

async function dragDuringHold(
  name: string,
  entry: Entry,
  target: "done" | "parked",
): Promise<void> {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, name, entry);
    await r.tick();
    const g = hold(r);
    const t = r.tick();
    await settle();
    await store.moveCardManual(c.id, target);
    g.open();
    await t;
    assert.equal(c.card().column, target);
    assert.equal(
      statusRows(c.id).filter((e) => e.type !== "status_done").length,
      0,
    );
    assert.equal(moveAutoRows(c.id).length, 0);
    await r.tick();
    assert.equal(r.memory.streaks.size, 0);
    assert.equal(s.warnLines().length, 0);
  } finally {
    s.restore();
  }
}

void test("A6a: a drag to Done during a held read wins", async () => {
  await dragDuringHold("a6a", {}, "done");
});

void test("A6b: a drag to Parked during a held read wins", async () => {
  await dragDuringHold("a6b", {}, "parked");
});

void test("A6c: a drag to Parked during a held dialog read wins", async () => {
  await dragDuringHold(
    "a6c",
    { status: "waiting", waitingFor: "permission prompt" },
    "parked",
  );
});

void test("B1a: a gap of exactly two periods is not a sleep", async () => {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, "b1a");
    await r.at(0);
    await r.at(40_000);
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
    assert.equal(
      s.logLines().filter((l) => l.includes("woke after sleep")).length,
      0,
    );
  } finally {
    s.restore();
  }
});

void test("B1b: a gap of two periods and 1 ms is a sleep", async () => {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, "b1b");
    await r.at(0);
    await r.at(40_001);
    assert.equal(c.card().column, "in_progress");
    assert.equal(
      s.logLines().filter((l) => l.includes("woke after sleep")).length,
      1,
    );
    await r.at(60_001);
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
  } finally {
    s.restore();
  }
});

void test("B2: a slow tick is not read as sleep", async () => {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, "b2");
    await r.at(0, 25_000);
    await r.at(45_000, 70_000);
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
    await r.at(90_000, 115_000);
    await r.at(135_000);
    assert.equal(
      s.logLines().filter((l) => l.includes("woke after sleep")).length,
      0,
    );
  } finally {
    s.restore();
  }
});

void test("B3: the 5 min hold survives a wake", async () => {
  works = true;
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, "b3");
    for (let ms = 0; ms <= 240_000; ms += TICK) await r.at(ms);
    assert.equal(c.card().column, "in_progress");
    assert.equal(statusRows(c.id).length, 0);
    assert.equal(r.memory.holds.size, 1);
    for (const ms of [3_600_000, 3_620_000, 3_640_000]) await r.at(ms);
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
  } finally {
    s.restore();
  }
});

void test("C1a: an idle, busy alternation moves the card each way after two equal ticks", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "c1a");
  const plan = ["idle", "idle", "busy", "busy", "idle", "idle", "busy", "busy"];
  const want = [
    "in_progress",
    "needs_input",
    "needs_input",
    "in_progress",
    "in_progress",
    "needs_input",
    "needs_input",
    "in_progress",
  ];
  const got: string[] = [];
  for (const status of plan) {
    c.e.status = status;
    await ticks(r, 1);
    got.push(c.card().column);
  }
  assert.deepEqual(got, want);
  assert.equal(statusRows(c.id).length, 2);
  assert.equal(moveAutoRows(c.id).length, 2);
  assert.equal(c.card().notice?.key, "turn_ended");
  assert.equal(c.card().notice?.repeat, true);
});

void test("C1b: an entry with no status resets the streak", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "c1b");
  const got: string[] = [];
  for (const status of ["idle", undefined, "idle", "idle"]) {
    if (status === undefined) delete c.e.status;
    else c.e.status = status;
    await ticks(r, 1);
    got.push(c.card().column);
  }
  assert.deepEqual(got, [
    "in_progress",
    "in_progress",
    "in_progress",
    "needs_input",
  ]);
  assert.equal(statusRows(c.id).length, 1);
});

void test("C1c: ten single idle, busy flips never move the card", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "c1c");
  for (let i = 0; i < 10; i++) {
    c.e.status = i % 2 === 0 ? "idle" : "busy";
    await ticks(r, 1);
    assert.equal(c.card().column, "in_progress");
  }
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(moveAutoRows(c.id).length, 0);
  assert.equal(c.card().notice, undefined);
});

void test("C2: a dialog that flickers moves the card only after two waiting ticks", async () => {
  wireOwner();
  const r = rig();
  const c = await running(r, "c2", {
    status: "waiting",
    waitingFor: "permission prompt",
  });
  const plan = ["waiting", "busy", "waiting", "busy", "waiting", "waiting"];
  for (const [i, status] of plan.entries()) {
    c.e.status = status;
    await ticks(r, 1);
    if (i < 5) {
      assert.equal(c.card().column, "in_progress", `tick ${i + 1}`);
      assert.equal(statusRows(c.id).length, 0);
    }
  }
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(reasonOf(c.id), "Waiting: permission prompt");
  assert.equal(
    c.card().notice?.key,
    "dialog needs_input Waiting:permissionprompt",
  );
  assert.equal(c.card().notice?.repeat, undefined);
});

void test("C2b: a waiting entry with no waitingFor reads a dialog", async () => {
  wireOwner();
  const r = rig();
  const c = await running(r, "c2b", { status: "waiting" });
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  assert.equal(reasonOf(c.id), "Waiting: a dialog");
});

void test("D1: a failed list of one folder does not block the other folder", async () => {
  wireOwner();
  const r = rig();
  const a = await startedCard("d1a");
  const b = await startedCard("d1b");
  r.world.folderOf.set(b.id, "/folder-b");
  r.world.lists.set("/folder-a", null);
  r.world.pids?.set(a.tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.text.set(`=${a.tmux}:`, endedPane("Done for now."));
  r.world.pids?.set(b.tmux, [300]);
  r.world.table?.set(300, [301]);
  r.world.lists.set("/folder-b", [
    { sessionId: CONV, status: "busy", pid: 301 },
  ]);
  await turnEnded(a.ref, end("Done for now."));
  await pass(5_000);
  await turnStarted(b.ref, "go");
  await r.tick();
  await r.tick();
  assert.equal(a.card().column, "needs_input");
  assert.ok(reasonOf(a.id)?.startsWith("Turn ended with no known status"));
  assert.equal(statusRows(a.id).length, 1);
  assert.equal(a.card().notice?.key, "turn_ended");
  assert.equal(b.card().column, "in_progress");
  assert.equal(statusRows(b.id).length, 0);
  assert.deepEqual([...r.world.calls.lists].sort(), [
    "/folder-a",
    "/folder-a",
    "/folder-b",
    "/folder-b",
  ]);
  assert.ok(r.world.calls.captures.every((t) => t === `=${a.tmux}:`));
  assert.ok(r.world.calls.captures.length > 0);
});

void test("D2a: reads that all reject are unknown, not a failure", async () => {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await ended(r, "d2a");
    r.deps.readList = () => Promise.reject(new Error("boom"));
    r.deps.panePids = () => Promise.reject(new Error("boom"));
    r.deps.processTable = () => Promise.reject(new Error("boom"));
    await r.tick();
    await r.tick();
    await r.tick();
    await r.tick();
    assert.equal(c.card().column, "in_progress");
    assert.equal(statusRows(c.id).length, 0);
    assert.equal(s.warnLines().length, 0);
  } finally {
    s.restore();
  }
});

void test("D2b: null pane pids never mean a dead session", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "d2b");
  r.world.pids = null;
  for (let i = 0; i < 4; i++) await r.tick();
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

void test("D2c: a null process table leaves the hook and the pane to decide", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "d2c");
  r.world.table = null;
  r.world.text.set(`=${c.tmux}:`, endedPane("Done"));
  await r.tick();
  await r.tick();
  assert.equal(c.card().column, "needs_input");
  assert.ok(reasonOf(c.id)?.startsWith("Turn ended with no known status"));
  await r.tick();
  await r.tick();
  assert.equal(statusRows(c.id).length, 1);
});

void test("D3: a configDirOf that throws for one card does not stop the tick", async () => {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const a = await ended(r, "d3a", null);
    const b = await ended(r, "d3b");
    const original = r.deps.configDirOf;
    r.deps.configDirOf = (cardId, sessionId) => {
      if (cardId === a.id) throw new Error("no config dir");
      return original(cardId, sessionId);
    };
    await r.tick();
    await r.tick();
    assert.equal(b.card().column, "needs_input");
    assert.equal(statusRows(b.id).length, 1);
    assert.equal(a.card().column, "in_progress");
    assert.ok(
      s.warnLines().some((l) => l.includes(`card ${a.id.slice(0, 8)}`)),
    );
  } finally {
    s.restore();
  }
});

void test("D4: an old CLI with no pid and a legacy pane keeps the card in progress", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("d4");
  r.world.pids?.set(c.tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.lists.set("/folder-a", [{ sessionId: CONV, status: "idle" }]);
  r.world.text.set(`=${c.tmux}:`, "$ \n");
  await turnEnded(c.ref, end("Text."));
  await pass(5_000);
  for (let i = 0; i < 8; i++) await r.tick();
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(c.card().notice, undefined);
  assert.equal(r.world.calls.prompts.length, 8);
  assert.equal(r.world.calls.captures.length, 8);
});

void test("E1a: two entries with one pid after a clear do not move a working card", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("e1a");
  await turnStarted(c.ref, "go");
  r.world.pids?.set(c.tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.lists.set("/folder-a", [
    { sessionId: "old", status: "idle", pid: 101 },
    { sessionId: "new", status: "busy", pid: 101 },
  ]);
  for (let i = 0; i < 4; i++) await r.tick();
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

void test("E1b: the same two entries in the other order give the same result", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("e1b");
  await turnStarted(c.ref, "go");
  r.world.pids?.set(c.tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.lists.set("/folder-a", [
    { sessionId: "new", status: "busy", pid: 101 },
    { sessionId: "old", status: "idle", pid: 101 },
  ]);
  for (let i = 0; i < 4; i++) await r.tick();
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

void test("E2: a new session id on the same pid keeps matching, a pid outside the tree does not", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "e2", { sessionId: "after-clear" });
  await r.tick();
  await r.tick();
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(c.card().notice?.key, "turn_ended");

  await store.moveCardManual(c.id, "parked");
  const r2 = rig();
  const d = await startedCard("e2b");
  r2.world.pids?.set(d.tmux, [100]);
  r2.world.table?.set(100, [101]);
  r2.world.lists.set("/folder-a", [
    { sessionId: CONV, status: "idle", pid: 999 },
  ]);
  await turnEnded(d.ref, end("Text."));
  await pass(5_000);
  for (let i = 0; i < 4; i++) await r2.tick();
  assert.equal(d.card().column, "in_progress");
  assert.equal(r2.world.calls.captures.length, 4);
});

void test("F1: a status word seen in the pane wins over busy and idle", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("f1");
  const e = listed(r, c.tmux, { status: "busy" });
  await paneMarkerSeen(c.ref, {
    column: "needs_input",
    reason: "pick a name",
    key: "NEEDS_INPUT pick a name",
  });
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  const notice = c.card().notice;
  await ticks(r, 4);
  e.status = "idle";
  await ticks(r, 4);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.deepEqual(c.card().notice, notice);
  assert.equal(moveAutoRows(c.id).length, 0);
  await turnStarted(c.ref, "go");
  assert.equal(c.card().column, "in_progress");
});

void test("F2: a shell holds the card while busy, idle clears it, busy returns", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("f2");
  const e = listed(r, c.tmux, { status: "busy" });
  await turnEnded(c.ref, shellEnd());
  assert.equal(storedWork(c)?.description, "run the suite");
  assert.equal(storedWork(c)?.agents, 0);
  await ticks(r, 5);
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  e.status = "idle";
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(c.card().notice?.key, "turn_ended");
  assert.equal(storedWork(c), undefined);
  e.status = "busy";
  await ticks(r, 2);
  assert.equal(c.card().column, "in_progress");
  assert.equal(moveAutoRows(c.id).length, 1);
  e.status = "idle";
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 2);
  assert.equal(c.card().notice?.key, "turn_ended");
  assert.equal(c.card().notice?.repeat, true);
});

void test("F3: a restart with a shell and a cron stores no line for the cron", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("f3");
  listed(r, c.tmux, { status: "idle" });
  await turnEnded(c.ref, shellEnd([{ schedule: "*/5 * * * *" }]));
  forgetCardStatus(c.ref.cardId, c.ref.sessionId);
  await ticks(r, 2);
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(storedWork(c), undefined);
});

void test("F4a: a Stop with only a cron holds the card while live, and a restart releases it", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("f4a");
  listed(r, c.tmux, { status: "idle" });
  await turnEnded(c.ref, {
    ...end("Text."),
    tasks: [],
    wakes: [{ schedule: "*/5 * * * *" }],
  });
  await ticks(r, 6);
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  forgetCardStatus(c.ref.cardId, c.ref.sessionId);
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
});

void test("F4b: a stored agent keeps the card in progress after a restart", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("f4b");
  listed(r, c.tmux, { status: "idle" });
  await turnEnded(c.ref, {
    ...end("Text."),
    tasks: [{ id: "a", type: "agent", description: "review" }],
    wakes: [],
  });
  forgetCardStatus(c.ref.cardId, c.ref.sessionId);
  await ticks(r, 30);
  assert.equal(c.card().column, "in_progress");
  assert.ok(storedWork(c));
  console.log(`OBS F4b column=${c.card().column}`);
});

void test("G1: a dialog move is reversed when the dialog closes and the agent works", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("g1");
  const e = listed(r, c.tmux, { status: "waiting", waitingFor: "dialog open" });
  await turnStarted(c.ref, "go");
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(reasonOf(c.id), "Waiting: dialog open");
  assert.equal(c.card().notice?.key, "dialog needs_input Waiting:dialogopen");
  e.status = "busy";
  await ticks(r, 6);
  await applyHookEvent(c.ref.cardId, c.ref.sessionId, {
    hook_event_name: "PostToolUse",
    session_id: CONV,
    tool_name: "Bash",
  });
  assert.equal(c.card().column, "in_progress");
  assert.equal(moveAutoRows(c.id).length, 1);
});

void test("G2: a prompt queued at an open dialog does not end the wait", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("g2");
  listed(r, c.tmux, { status: "waiting", waitingFor: "dialog open" });
  await turnStarted(c.ref, "go");
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  await turnStarted(c.ref, "queued text");
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  await ticks(r, 2);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(c.card().notice?.repeat, undefined);
});

void test("G3: a hostile waitingFor is never logged and stays one line", async () => {
  wireOwner();
  const s = silence();
  try {
    const r = rig();
    const c = await startedCard("g3");
    listed(r, c.tmux, {
      status: "waiting",
      waitingFor: `${"x".repeat(400)}\nline two sk-live-ABC123`,
    });
    await turnStarted(c.ref, "go");
    await ticks(r, 2);
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
    const all = [...s.logLines(), ...s.warnLines()];
    assert.ok(
      all.every(
        (l) => !l.includes("sk-live-ABC123") && !l.includes("line two"),
      ),
    );
    assert.deepEqual(
      s.logLines().filter((l) => l.includes("watchdog moved")),
      [
        `[card-status] watchdog moved card ${c.id.slice(0, 8)} to needs_input: dialog`,
      ],
    );
    const reason = reasonOf(c.id) ?? "";
    assert.ok(reason.length <= 200, `reason length ${reason.length}`);
    assert.ok(!reason.includes("\n"));
  } finally {
    s.restore();
  }
});

void test("G4a: a supervisor permission wait blocks every verdict, then releases", async () => {
  dialog = true;
  wireOwner();
  const r = rig();
  const c = await ended(r, "g4a");
  await ticks(r, 3);
  r.world.pids?.delete(c.tmux);
  await ticks(r, 2);
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(c.card().notice, undefined);
  dialog = false;
  r.world.pids?.set(c.tmux, [pidSeq]);
  await ticks(r, 1);
  assert.equal(c.card().column, "in_progress");
  await ticks(r, 1);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
});

void test("G4b: a wait that starts between two idle ticks drops the streak", async () => {
  wireOwner();
  const r = rig();
  const c = await ended(r, "g4b");
  await ticks(r, 1);
  dialog = true;
  await ticks(r, 1);
  dialog = false;
  assert.equal(c.card().column, "in_progress");
  await ticks(r, 1);
  assert.equal(c.card().column, "in_progress");
  await ticks(r, 1);
  assert.equal(c.card().column, "needs_input");
  assert.equal(statusRows(c.id).length, 1);
});

async function paneCase(name: string, pane: string, turn: "ended" | "running") {
  wireOwner();
  const r = rig();
  const c = await startedCard(name);
  r.world.pids?.set(c.tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.lists.set("/folder-a", null);
  r.world.text.set(`=${c.tmux}:`, pane);
  if (turn === "ended") {
    await turnEnded(c.ref, end("Done for now."));
    await pass(5_000);
  } else await turnStarted(c.ref, "go");
  await r.tick();
  await r.tick();
  return { ...c, r };
}

void test("H1: a quoted dialog above the input line is not a dialog", async () => {
  const c = await paneCase(
    "h1",
    `Do you want to proceed?\n ❯ 1. Yes\n   2. No\n${endedPane("Done for now.")}`,
    "ended",
  );
  assert.equal(c.card().column, "needs_input");
  assert.ok(reasonOf(c.id)?.startsWith("Turn ended with no known status"));
  assert.equal(statusRows(c.id).length, 1);
  assert.equal(c.card().notice?.key, "turn_ended");
});

void test("H2a: trust text printed as tool output is not a dialog for a running agent", async () => {
  const c = await paneCase(
    "h2a",
    "cat notes.txt\nYes, I trust this folder\nDo you trust the files in this folder?\n",
    "running",
  );
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

void test("H2b: trust text above a real input row is not a dialog", async () => {
  const c = await paneCase(
    "h2b",
    `Yes, I trust this folder\nDo you trust the files in this folder?\n${endedPane("Done")}`,
    "running",
  );
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

async function stoppedUnderPane(name: string, pane: string) {
  wireOwner();
  const r = rig();
  const c = await startedCard(name);
  r.world.pids?.set(c.tmux, [100]);
  r.world.table?.set(100, [101]);
  r.world.lists.set("/folder-a", []);
  r.world.prompt.set(c.tmux, true);
  r.world.text.set(`=${c.tmux}:`, pane);
  await r.tick();
  await r.tick();
  return c;
}

void test("H3a: a stopped session under old trust text still reads as stopped", async () => {
  const c = await stoppedUnderPane("h3a", "Yes, I trust this folder\n$ \n");
  assert.equal(c.card().column, "needs_input");
  assert.equal(reasonOf(c.id), "Claude is not running");
  assert.equal(statusRows(c.id).length, 1);
});

void test("H3b: a stopped session with a plain prompt reads as stopped", async () => {
  const c = await stoppedUnderPane("h3b", "$ \n");
  assert.equal(c.card().column, "needs_input");
  assert.equal(reasonOf(c.id), "Claude is not running");
});

void test("I1: a lost card follows the supervisor policy of each tick", async () => {
  wireOwner();
  const r = rig();
  const original = store.getBoard(DEFAULT_BOARD_KEY)!.policy;
  assert.equal(original.supervisor, "off");
  const c = await startedCard("i1");
  await store.markSessionLost(c.ref.cardId, c.ref.sessionId);
  try {
    await r.tick();
    assert.equal(c.card().column, "in_progress");
    await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
      ...original,
      supervisor: "on",
    });
    await r.tick();
    assert.equal(c.card().column, "in_progress");
    assert.equal(statusRows(c.id).length, 0);
    assert.equal(r.memory.streaks.size, 0);
    await store.setBoardPolicy(DEFAULT_BOARD_KEY, original);
    await r.tick();
    assert.equal(c.card().column, "in_progress");
    await r.tick();
    assert.equal(c.card().column, "needs_input");
    assert.equal(statusRows(c.id).length, 1);
    assert.equal(reasonOf(c.id), "Claude is not running");
    assert.equal(c.card().notice?.key, "turn_ended");
    assert.equal(c.card().sessionLost, true);
    await r.tick();
    await r.tick();
    assert.equal(statusRows(c.id).length, 1);
    assert.deepEqual(r.world.calls.lists, []);
  } finally {
    await store.setBoardPolicy(DEFAULT_BOARD_KEY, original);
  }
});

void test("I2a: a lost card whose session runs stream is skipped", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("i2a");
  await store.setSessionRuntime(c.id, c.ref.sessionId, "stream");
  await store.markSessionLost(c.ref.cardId, c.ref.sessionId);
  await r.tick();
  await r.tick();
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
  assert.equal(c.card().notice, undefined);
});

void test("I2b: a live stream session is not read at all", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("i2b");
  listed(r, c.tmux, { status: "idle" });
  await store.setSessionRuntime(c.id, c.ref.sessionId, "stream");
  for (let i = 0; i < 4; i++) await r.tick();
  assert.equal(r.world.calls.lists.length, 0);
  assert.equal(r.world.calls.captures.length, 0);
  assert.equal(r.world.calls.panePids, 0);
  assert.equal(c.card().column, "in_progress");
  assert.equal(statusRows(c.id).length, 0);
});

void test("I3: a pane that flaps is stopped only after two gone ticks in a row", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("i3");
  listed(r, c.tmux, { status: "busy" });
  const back = r.world.pids!.get(c.tmux)!;
  r.world.pids?.delete(c.tmux);
  await r.tick();
  assert.equal(c.card().column, "in_progress");
  r.world.pids?.set(c.tmux, back);
  await r.tick();
  assert.equal(c.card().column, "in_progress");
  r.world.pids?.delete(c.tmux);
  await r.tick();
  assert.equal(c.card().column, "in_progress");
  await r.tick();
  assert.equal(c.card().column, "needs_input");
  assert.equal(reasonOf(c.id), "Claude is not running");
  assert.equal(statusRows(c.id).length, 1);
});

void test("I3b: a card parked before the second gone tick stays parked", async () => {
  wireOwner();
  const r = rig();
  const c = await startedCard("i3b");
  listed(r, c.tmux, { status: "busy" });
  const back = r.world.pids!.get(c.tmux)!;
  r.world.pids?.delete(c.tmux);
  await r.tick();
  r.world.pids?.set(c.tmux, back);
  await r.tick();
  r.world.pids?.delete(c.tmux);
  await r.tick();
  await store.moveCardManual(c.id, "parked");
  await r.tick();
  assert.equal(c.card().column, "parked");
  assert.equal(statusRows(c.id).length, 0);
});

void test("J1: a failed write for one card does not stop the other card", async () => {
  wireOwner();
  const s = silence();
  const original = store.applyMarker.bind(store);
  try {
    const r = rig();
    const a = await ended(r, "j1a");
    const b = await ended(r, "j1b");
    let failed = false;
    mock.method(
      store,
      "applyMarker",
      (...args: Parameters<typeof original>) => {
        if (args[0] === a.id && !failed) {
          failed = true;
          return Promise.reject(new Error("boom"));
        }
        return original(...args);
      },
    );
    await r.tick();
    await r.tick();
    const a8 = a.id.slice(0, 8);
    assert.equal(
      s.warnLines().filter((l) => l.includes(`watchdog failed for card ${a8}`))
        .length,
      1,
    );
    assert.equal(b.card().column, "needs_input");
    assert.equal(statusRows(b.id).length, 1);
    assert.equal(a.card().column, "in_progress");
    assert.equal(statusRows(a.id).length, 0);
    assert.ok(
      !s.logLines().some((l) => l.includes(`watchdog moved card ${a8}`)),
    );
    await r.tick();
    await r.tick();
    assert.equal(a.card().column, "needs_input");
    assert.equal(statusRows(a.id).length, 1);
  } finally {
    (
      store.applyMarker as unknown as { mock?: { restore(): void } }
    ).mock?.restore();
    s.restore();
  }
});

const LONE = /[\ud800-\udbff](?![\udc00-\udfff])/;

async function stopWithTask(name: string, task: object) {
  wireOwner();
  const c = await startedCard(name);
  await turnEnded(c.ref, {
    ...end("Text."),
    tasks: [task],
    wakes: [],
  });
  return c;
}

function assertClean(x: { id: string; card: () => unknown }): void {
  assert.equal(statusRows(x.id).length, 0);
  assert.equal(moveAutoRows(x.id).length, 0);
  const text = JSON.stringify(x.card());
  assert.equal(JSON.stringify(JSON.parse(text)), text);
}

void test("K1a: an empty description of a task is replaced", async () => {
  const c = await stopWithTask("k1a", {
    id: "s",
    type: "shell",
    description: "",
  });
  assert.notEqual(storedWork(c)?.description, "");
  assertClean(c);
});

void test("K1b: a task with no description stores its type", async () => {
  const c = await stopWithTask("k1b", { id: "s", type: "agent" });
  assert.equal(storedWork(c)?.description, "agent");
  assertClean(c);
});

void test("K1c: a cut at 120 units never leaves a lone surrogate", async () => {
  const c = await stopWithTask("k1c", {
    id: "s",
    type: "shell",
    description: `${"a".repeat(119)}😀`,
  });
  const text = storedWork(c)?.description ?? "";
  assert.ok(!LONE.test(text));
  assert.ok(text.length <= 120);
  assertClean(c);
});

void test("K1d: a description of 121 characters is cut to 120", async () => {
  const c = await stopWithTask("k1d", {
    id: "s",
    type: "shell",
    description: "b".repeat(121),
  });
  assert.equal(storedWork(c)?.description.length, 120);
  assertClean(c);
});

void test("K3: a stored shell survives a drag to Parked and back", async () => {
  wireOwner();
  const c = await startedCard("k3");
  await turnEnded(c.ref, shellEnd());
  const before = storedWork(c);
  assert.ok(before);
  await store.moveCardManual(c.id, "parked");
  await store.moveCardManual(c.id, "in_progress");
  assert.deepEqual(storedWork(c), before);
});
