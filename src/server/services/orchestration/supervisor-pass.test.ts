import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { parseBoardKey } from "../../../shared/board-key.js";
import { buildAttentionQueue } from "../../../shared/attention-queue.js";
import type {
  BoardKey,
  BoardPolicy,
  LoopGate,
  OrchestrationEventKind,
  PrInfo,
} from "../../../shared/types.js";

import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { existsSync } from "node:fs";
import { join } from "node:path";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { initialPassMemory, runSupervisorPass } =
  await import("./supervisor-pass.js");
const { dropWatcher, ensureWatcher, watcherNames } =
  await import("./supervisor-registry.js");
const { LOOP_PROGRESS } =
  await import("../../test-support/supervised-session.js");

await store.load();
after(() => env.cleanup());

let boardCount = 0;

async function newBoard(patch: Partial<BoardPolicy> = {}): Promise<BoardKey> {
  boardCount += 1;
  const key = parseBoardKey(`T${boardCount}`) as BoardKey;
  await store.createBoard({
    key,
    name: `Board ${boardCount}`,
    workspaceRoot: "/pass/sessions",
    repositories: [],
    linearTeamKeys: [],
  });
  await setPolicy(key, patch);
  return key;
}

async function setPolicy(key: BoardKey, patch: Partial<BoardPolicy>) {
  const policy = store.getBoard(key)!.policy;
  await store.setBoardPolicy(key, { ...policy, ...patch });
}

/** Turn the supervisor off on every board so a finished test never feeds the next pass. */
async function silenceBoards() {
  for (const board of store.listBoards())
    await setPolicy(board.key, { supervisor: "off" });
}
afterEach(silenceBoards);

async function groupCard(board: BoardKey, title: string) {
  const a = await store.createLocalCard(board, `${title}-a`, "");
  const b = await store.createLocalCard(board, `${title}-b`, "");
  const made = await store.createGroupCard(board, title, [a.id, b.id]);
  assert.ok(made.ok);
  return made.card;
}

async function startCard(cardId: string): Promise<string> {
  const tmuxSession = `dsp-pass-${cardId}`;
  await store.completeStart(cardId, undefined, {
    workspacePath: `/pass/ws/${cardId}`,
    tmuxSession,
    branch: cardId,
  });
  return tmuxSession;
}

const pr = (state: PrInfo["state"]): PrInfo => ({
  number: 7,
  url: "https://example.test/pr/7",
  title: "change",
  state,
  isDraft: false,
  ci: null,
  repo: "api",
});

function harness() {
  const powerCalls: boolean[] = [];
  const memory = initialPassMemory();
  const deps = {
    power: {
      set: (wanted: boolean) => powerCalls.push(wanted),
      pid: () => null,
    },
  };
  return {
    powerCalls,
    pass: (lateMs = 0) => runSupervisorPass(memory, lateMs, Date.now(), deps),
  };
}

function events(board: BoardKey, kind: OrchestrationEventKind) {
  return store
    .listOrchestrationEvents(board, 0, 500)
    .filter((e) => e.kind === kind);
}

const GATE: LoopGate = { unit: 1, phase: 3, result: "pass", at: "2026-10-07" };

async function setGate(cardId: string, lastGate: LoopGate | null) {
  await store.setLoopProgress(cardId, {
    ...LOOP_PROGRESS,
    summary: { ...LOOP_PROGRESS.summary, lastGate },
  });
}

async function budgetRun(cost: number, changeGate: boolean) {
  const board = await newBoard({ budgetPerGroup: 10 });
  const card = await groupCard(board, "budget");
  const tmux = await startCard(card.id);
  await store.setSessionMetersIfSession(card.id, tmux, {
    contextPercent: 10,
    model: "Opus 5.5",
    cost,
    usage: { fiveHourPercent: 1, sevenDayPercent: 1 },
  });
  await setGate(card.id, null);
  const h = harness();
  await h.pass();
  if (changeGate) await setGate(card.id, GATE);
  await h.pass();
  const live = store.getCard(card.id)!;
  return live.sessions!.find((s) => s.id === live.activeSessionId)!;
}

test("the first pass records no pr_state, a changed PR list records one, an unchanged pass none", async () => {
  const board = await newBoard();
  const card = await groupCard(board, "prs");
  const tmux = await startCard(card.id);
  await store.setPrsIfSession(card.id, tmux, [pr("open")]);
  const h = harness();
  await h.pass();
  assert.deepEqual(events(board, "pr_state"), []);

  await store.setPrsIfSession(card.id, tmux, [pr("merged")]);
  await h.pass();
  const changes = events(board, "pr_state");
  assert.equal(changes.length, 1);
  assert.equal(changes[0].cardId, card.id);
  assert.deepEqual(changes[0].data, {
    from: [[7, "open"]],
    to: [[7, "merged"]],
  });

  await h.pass();
  assert.equal(events(board, "pr_state").length, 1);
});

test(
  "at the budget a gate change moves the active session to needs_input with reason budget",
  {},
  async () => {
    const session = await budgetRun(12, true);
    assert.equal(session.state, "needs_input");
    assert.equal(session.stateReason, "budget");
  },
);

test("a budget stop is recorded once across gate changes and clears when the budget is raised", async () => {
  const board = await newBoard({ budgetPerGroup: 10 });
  const card = await groupCard(board, "budget-once");
  const tmux = await startCard(card.id);
  await store.setSessionMetersIfSession(card.id, tmux, {
    contextPercent: 10,
    model: "Opus 5.5",
    cost: 12,
    usage: { fiveHourPercent: 1, sevenDayPercent: 1 },
  });
  await setGate(card.id, null);
  const h = harness();
  await h.pass();
  await setGate(card.id, GATE);
  await h.pass();
  await setGate(card.id, { ...GATE, phase: 4 });
  await h.pass();
  const stops = events(board, "supervisor_action").filter(
    (e) => e.cardId === card.id && e.data.reason === "budget",
  );
  assert.equal(stops.length, 1);

  const policy = store.getBoard(board)!.policy;
  await store.setBoardPolicy(board, { ...policy, budgetPerGroup: 20 });
  await h.pass();
  const live = store.getCard(card.id)!;
  const session = live.sessions!.find((s) => s.id === live.activeSessionId)!;
  assert.equal(session.state, "needs_input");
  assert.equal(session.stateReason, undefined);
  const releases = events(board, "supervisor_action").filter(
    (e) => e.cardId === card.id && e.data.action === "budget_release",
  );
  assert.equal(releases.length, 1);
});

test("at the budget with no gate change nothing happens", async () => {
  const session = await budgetRun(12, false);
  assert.notEqual(session.state, "needs_input");
  assert.equal(session.stateReason, undefined);
});

test("under the budget a gate change does nothing", async () => {
  const session = await budgetRun(3, true);
  assert.notEqual(session.state, "needs_input");
  assert.equal(session.stateReason, undefined);
});

async function warnRun(patch: Partial<BoardPolicy>, cost: number) {
  const board = await newBoard(patch);
  const card = await groupCard(board, "warn");
  const tmux = await startCard(card.id);
  const meter = (value: number) =>
    store.setSessionMetersIfSession(card.id, tmux, {
      contextPercent: 10,
      model: "Opus 5.5",
      cost: value,
      usage: { fiveHourPercent: 1, sevenDayPercent: 1 },
    });
  await meter(cost);
  const warnings = () =>
    events(board, "supervisor_action").filter(
      (e) => e.cardId === card.id && e.data.action === "budget_warning",
    );
  return { board, card, meter, warnings };
}

test("a group at 80 percent of its budget is marked once and records one budget_warning event", async () => {
  const { card, warnings } = await warnRun({ budgetPerGroup: 10 }, 8.5);
  const h = harness();
  await h.pass();
  await h.pass();
  await h.pass();
  const mark = store.getCard(card.id)?.budgetWarning;
  assert.equal(mark?.cost, 8.5);
  assert.equal(mark?.budget, 10);
  assert.equal(mark?.percent, 80);
  assert.equal(warnings().length, 1);
  assert.deepEqual(warnings()[0].data, {
    action: "budget_warning",
    cost: 8.5,
    budget: 10,
    percent: 80,
  });
});

test("a group below the warning percent gets no mark and no event", async () => {
  const { card, warnings } = await warnRun({ budgetPerGroup: 10 }, 7.9);
  const h = harness();
  await h.pass();
  assert.equal(store.getCard(card.id)?.budgetWarning, undefined);
  assert.deepEqual(warnings(), []);
});

test("a raised budget clears the mark and the next crossing marks again with a second event", async () => {
  const { board, card, meter, warnings } = await warnRun(
    { budgetPerGroup: 10 },
    8.5,
  );
  const h = harness();
  await h.pass();
  assert.notEqual(store.getCard(card.id)?.budgetWarning, undefined);

  await setPolicy(board, { budgetPerGroup: 20 });
  await h.pass();
  assert.equal(store.getCard(card.id)?.budgetWarning, undefined);
  assert.equal(warnings().length, 1);

  await meter(17);
  await h.pass();
  const mark = store.getCard(card.id)?.budgetWarning;
  assert.equal(mark?.cost, 17);
  assert.equal(mark?.budget, 20);
  assert.equal(warnings().length, 2);
});

test("a board with the supervisor off gets no mark and no event", async () => {
  const { board, card, warnings } = await warnRun(
    { budgetPerGroup: 10, supervisor: "off" },
    9,
  );
  assert.equal(store.getBoard(board)?.policy.supervisor, "off");
  const h = harness();
  await h.pass();
  assert.equal(store.getCard(card.id)?.budgetWarning, undefined);
  assert.deepEqual(warnings(), []);
});

test("a raised budget that the cost still passes refreshes the mark with no new event", async () => {
  const { board, card, warnings } = await warnRun({ budgetPerGroup: 10 }, 8.5);
  const h = harness();
  await h.pass();
  const at = store.getCard(card.id)?.budgetWarning?.at;

  await setPolicy(board, { budgetPerGroup: 10.5 });
  await h.pass();
  const mark = store.getCard(card.id)?.budgetWarning;
  assert.equal(mark?.budget, 10.5);
  assert.equal(mark?.cost, 8.5);
  assert.equal(mark?.at, at);
  assert.equal(warnings().length, 1);
});

test("a pass clears the mark of a board whose supervisor was turned off", async () => {
  const { board, card } = await warnRun({ budgetPerGroup: 10 }, 8.5);
  const h = harness();
  await h.pass();
  assert.notEqual(store.getCard(card.id)?.budgetWarning, undefined);

  await setPolicy(board, { supervisor: "off" });
  await h.pass();
  assert.equal(store.getCard(card.id)?.budgetWarning, undefined);
});

test("three passes over the threshold give one budget_warning item in the attention queue", async () => {
  const { board, card } = await warnRun({ budgetPerGroup: 10 }, 8.5);
  const h = harness();
  await h.pass();
  await h.pass();
  await h.pass();
  const items = buildAttentionQueue({
    boardKey: board,
    cards: store.listCards(board),
    pushoverMissing: null,
    now: new Date(),
  }).filter((item) => item.kind === "budget_warning");
  assert.equal(items.length, 1);
  assert.equal(items[0].cardId, card.id);
});

test("a removed budget clears the mark on the next pass", async () => {
  const { board, card } = await warnRun({ budgetPerGroup: 10 }, 8.5);
  const h = harness();
  await h.pass();
  assert.notEqual(store.getCard(card.id)?.budgetWarning, undefined);

  await setPolicy(board, { budgetPerGroup: null });
  await h.pass();
  assert.equal(store.getCard(card.id)?.budgetWarning, undefined);
});

test("a group in Done over the threshold gets no mark and no event", async () => {
  const { card, warnings } = await warnRun({ budgetPerGroup: 10 }, 9);
  await store.moveCardManual(card.id, "done");
  assert.equal(store.getCard(card.id)?.column, "done");
  const h = harness();
  await h.pass();
  assert.equal(store.getCard(card.id)?.budgetWarning, undefined);
  assert.deepEqual(warnings(), []);
});

test("a warned group that then hits the hard stop shows budget_stop and no budget_warning", async () => {
  const { board, card, meter } = await warnRun({ budgetPerGroup: 10 }, 8.5);
  await setGate(card.id, null);
  const h = harness();
  await h.pass();
  assert.notEqual(store.getCard(card.id)?.budgetWarning, undefined);

  await meter(12);
  await setGate(card.id, GATE);
  await h.pass();
  const kinds = buildAttentionQueue({
    boardKey: board,
    cards: store.listCards(board),
    pushoverMissing: null,
    now: new Date(),
  }).map((item) => item.kind);
  assert.ok(kinds.includes("budget_stop"));
  assert.ok(!kinds.includes("budget_warning"));
});

test("a cost meter that drops after a relaunch adds to the earlier cost, so the budget stop still fires", async () => {
  const board = await newBoard({ budgetPerGroup: 9 });
  const card = await groupCard(board, "budget-relaunch");
  const tmux = await startCard(card.id);
  const meter = (cost: number) =>
    store.setSessionMetersIfSession(card.id, tmux, {
      contextPercent: 10,
      model: "Opus 5.5",
      cost,
      usage: { fiveHourPercent: 1, sevenDayPercent: 1 },
    });
  const stateOf = () => {
    const live = store.getCard(card.id)!;
    return live.sessions!.find((s) => s.id === live.activeSessionId)!;
  };
  await setGate(card.id, null);
  const h = harness();
  await meter(8);
  await h.pass();
  await meter(2);
  await h.pass();
  assert.equal(stateOf().stateReason, undefined);

  await setGate(card.id, GATE);
  await h.pass();
  assert.equal(stateOf().state, "needs_input");
  assert.equal(stateOf().stateReason, "budget");
});

test("a pass 45 s late records one machine_wake per supervised board and 10 s late records none", async () => {
  const first = await newBoard();
  const second = await newBoard();
  const off = await newBoard({ supervisor: "off" });
  const h = harness();
  await h.pass(10_000);
  for (const board of [first, second, off])
    assert.deepEqual(events(board, "machine_wake"), []);

  await h.pass(45_000);
  for (const board of [first, second]) {
    const wakes = events(board, "machine_wake");
    assert.equal(wakes.length, 1);
    assert.equal(wakes[0].data.sleptSeconds, 45);
  }
  assert.deepEqual(events(off, "machine_wake"), []);
});

test("power is released with no live supervised session", async () => {
  await newBoard();
  const h = harness();
  await h.pass();
  assert.deepEqual(h.powerCalls, [false]);
});

test("a live session on a board with the supervisor off does not hold power", async () => {
  const board = await newBoard({ supervisor: "off" });
  const card = await store.createLocalCard(board, "off-board", "");
  await startCard(card.id);
  const h = harness();
  await h.pass();
  assert.deepEqual(h.powerCalls, [false]);
});

test("a live session on a supervised board holds power", async () => {
  const board = await newBoard();
  const card = await store.createLocalCard(board, "on-board", "");
  await startCard(card.id);
  const h = harness();
  await h.pass();
  assert.deepEqual(h.powerCalls, [true]);
});

test("a pass drops the watcher of a session that is gone or on an unsupervised board and keeps a live supervised one", async () => {
  const on = await newBoard();
  const off = await newBoard({ supervisor: "off" });
  const liveCard = await store.createLocalCard(on, "watch-live", "");
  const offCard = await store.createLocalCard(off, "watch-off", "");
  const live = await startCard(liveCard.id);
  const unsupervised = await startCard(offCard.id);
  const gone = "dsp-pass-watcher-gone";
  for (const name of [live, unsupervised, gone]) ensureWatcher(name);
  const h = harness();
  await h.pass();
  const names = watcherNames();
  assert.ok(names.includes(live));
  assert.ok(!names.includes(unsupervised));
  assert.ok(!names.includes(gone));
  for (const name of [live, unsupervised, gone]) dropWatcher(name);
});

void test("a Codex view is invisible to the supervisor", async () => {
  const board = await newBoard();
  const c = await store.createLocalCard(board, "view", "");
  await store.setCardWorkspace(c.id, { folder: "", repos: [] });
  const key = store.getCard(c.id)!.activeSessionId!;
  await store.prepareCodexSession(c.id, key);
  await store.setClaudeSessionId(c.id, key, "thread");
  assert.ok(await store.setCodexView(c.id, key, "dsp-codex-view-" + key, 3456));
  fake.reset();
  const h = harness();
  await h.pass();
  assert.deepEqual(h.powerCalls, [false]);
  assert.equal(existsSync(join(fake.state, "calls.log")), false);
});
