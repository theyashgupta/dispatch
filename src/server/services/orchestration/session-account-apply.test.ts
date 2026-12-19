import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import {
  BUSY_PANE,
  IDLE_PANE,
  LIMIT_PANE,
  NO_STOP_LIMIT_PANE,
  installFakeTmux,
} from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";

const env = isolateEnv();
const fake = installFakeTmux(env);

const { store } = await import("../../store/board.store.js");
const {
  adoptManagedDefault,
  removeAccount,
  upsertAccount,
  accountDir,
  registryDisplayNames,
  setAccountLabel,
} = await import("./claude-accounts.js");
const {
  applyAccountChoice,
  applyAutomaticMove,
  moveOrQueue,
  runPendingMove,
  settleCardMove,
  startPendingMoveSweep,
  sweepPendingMoves,
} = await import("./session-account-apply.js");
const { applyHookEvent } = await import("./hook-events.js");
const { recordTurnEvent } = await import("./session-turn.js");
const { removeAccountAndLogout, listAccountSessions } =
  await import("./claude-account-ops.js");
const { withCardLock } = await import("./card-lock.js");
const { resumeSession } = await import("./resume-session.js");
const { runClaude } = await import("./run-claude.js");
const { emptyChainState, writeChainState } =
  await import("./account-chain-state.js");
const { projectsDirOf } = await import("../../modules/providers/index.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { modelTools, sessionModelState } = await import("./session-model.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });

const CANCELLED_PANE = fs.readFileSync(
  new URL(
    "../../test-support/fixtures/panes/limit-cancelled.txt",
    import.meta.url,
  ),
  "utf8",
);

const ACCOUNT_A = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";
for (const id of [ACCOUNT_A, ACCOUNT_B]) {
  await upsertAccount({
    id,
    email: `${id.slice(0, 4)}@example.com`,
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(id), { recursive: true });
}
const workspace = path.join(env.root, "ws");
fs.mkdirSync(workspace);
await store.load();

const made: { cardId: string; sessionId: string }[] = [];

/** A card whose active session runs in tmux session `dsp-<title>`, with the pane text `pane` when given. */
async function sessionCard(title: string, pane?: string, accountId?: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: workspace,
    tmuxSession: `dsp-${title}`,
    branch: title,
    claudeAccountId: accountId ?? "default",
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  if (pane !== undefined) {
    fs.writeFileSync(path.join(fake.state, `pane.dsp-${title}`), pane);
  }
  made.push({ cardId: created.id, sessionId });
  return { cardId: created.id, sessionId };
}

const sessionOf = (cardId: string, sessionId: string) =>
  store.getCard(cardId)?.sessions?.find((s) => s.id === sessionId);

void test.beforeEach(async () => {
  for (const m of made.splice(0)) {
    await store.markSessionLost(m.cardId, m.sessionId);
  }
  fake.reset();
});

void test.after(() => env.cleanup());

void test("idle moves the idle session and skips the busy one and the limit one with the move outcome", async () => {
  const idle = await sessionCard("ap-idle");
  const busy = await sessionCard("ap-busy", BUSY_PANE);
  const limit = await sessionCard("ap-limit", NO_STOP_LIMIT_PANE);
  const result = await applyAccountChoice("idle", ACCOUNT_A);
  assert.deepEqual(result.moved, [idle]);
  assert.deepEqual(result.queued, []);
  assert.deepEqual(result.skipped, [
    { ...busy, reason: "busy" },
    { ...limit, reason: "limit-unknown" },
  ]);
  assert.equal(
    sessionOf(idle.cardId, idle.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.claudeAccountId,
    "default",
  );
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

void test("idle moves a session at limit surface (a) once Escape clears it (U1-06)", async () => {
  const limit = await sessionCard("ap-limit-a", LIMIT_PANE);
  fs.writeFileSync(path.join(fake.state, "next.dsp-ap-limit-a.1"), IDLE_PANE);
  const result = await applyAccountChoice("idle", ACCOUNT_A);
  assert.deepEqual(result.moved, [limit]);
  assert.deepEqual(result.skipped, []);
  assert.equal(
    sessionOf(limit.cardId, limit.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
});

void test("all queues the busy session and sets its pending field", async () => {
  const idle = await sessionCard("ap-all-idle");
  const busy = await sessionCard("ap-all-busy", BUSY_PANE);
  const result = await applyAccountChoice("all", ACCOUNT_A);
  assert.deepEqual(result.moved, [idle]);
  assert.deepEqual(result.queued, [busy]);
  assert.deepEqual(result.skipped, []);
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.claudeAccountId,
    "default",
  );
});

void test("all moves a session on the cancelled limit screen with a hook limit and sends no Continue.", async () => {
  const cancelled = await sessionCard("ap-cancelled", CANCELLED_PANE);
  recordTurnEvent(
    cancelled.cardId,
    cancelled.sessionId,
    "StopFailure",
    "rate_limit",
  );
  const result = await applyAccountChoice("all", ACCOUNT_A);
  assert.deepEqual(result.moved, [cancelled]);
  assert.deepEqual(result.queued, []);
  assert.deepEqual(result.skipped, []);
  assert.equal(
    sessionOf(cancelled.cardId, cancelled.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
  const calls = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.equal(calls.includes("Continue."), false);
});

void test("an automatic move of a session with a hook limit and no surface on the pane sends Continue.", async () => {
  const hooked = await sessionCard("ap-auto-hook", IDLE_PANE);
  recordTurnEvent(hooked.cardId, hooked.sessionId, "StopFailure", "rate_limit");
  const result = await applyAutomaticMove("default", ACCOUNT_A);
  assert.deepEqual(result.moved, [hooked]);
  assert.equal(
    sessionOf(hooked.cardId, hooked.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
  const calls = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.equal(calls.includes("Continue."), true);
});

void test("none touches no tmux session", async () => {
  await sessionCard("ap-none");
  assert.deepEqual(await applyAccountChoice("none", ACCOUNT_A), {
    moved: [],
    queued: [],
    skipped: [],
  });
  assert.equal(fs.existsSync(path.join(fake.state, "calls.log")), false);
});

void test("a move that returns busy under all is queued, and under idle is skipped as busy", async () => {
  const card = await sessionCard("ap-locked");
  const queued = await withCardLock(card.cardId, () =>
    applyAccountChoice("all", ACCOUNT_A),
  );
  assert.deepEqual(
    (queued as Awaited<ReturnType<typeof applyAccountChoice>>).queued,
    [card],
  );
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
  await store.setPendingAccount(card.cardId, card.sessionId, undefined);
  const skipped = await withCardLock(card.cardId, () =>
    applyAccountChoice("idle", ACCOUNT_A),
  );
  assert.deepEqual(
    (skipped as Awaited<ReturnType<typeof applyAccountChoice>>).skipped,
    [{ ...card, reason: "busy" }],
  );
});

void test("all runs a move queued only because the card lock was held once the lock frees, with no sweep and no hook", async () => {
  const card = await sessionCard("ap-held");
  let release!: () => void;
  const held = withCardLock(
    card.cardId,
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  const result = await applyAccountChoice("all", ACCOUNT_B);
  assert.deepEqual(result.queued, [card]);
  release();
  await held;
  await waitFor(
    () =>
      Promise.resolve(
        sessionOf(card.cardId, card.sessionId)?.pendingClaudeAccountId ===
          undefined,
      ),
    10_000,
    "the queued move to run",
  );
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );
});

void test("a dead tmux session is skipped as lost, and a legacy one as legacy", async () => {
  const dead = await sessionCard("ap-dead");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-ap-dead"), "");
  const result = await applyAccountChoice("idle", ACCOUNT_A);
  assert.deepEqual(result.skipped, [{ ...dead, reason: "lost" }]);
  fs.rmSync(path.join(fake.state, "dead.dsp-ap-dead"));
  fs.writeFileSync(path.join(fake.state, "legacy"), "");
  const legacy = await applyAccountChoice("all", ACCOUNT_A);
  assert.deepEqual(legacy.skipped, [{ ...dead, reason: "legacy" }]);
});

void test("moveOrQueue queues a busy session and reports queued", async () => {
  const busy = await sessionCard("mq-busy", BUSY_PANE);
  assert.equal(await moveOrQueue(busy.cardId, ACCOUNT_A), "queued");
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.claudeAccountId,
    "default",
  );
});

void test("an explicit move to another account drops the older queued target", async () => {
  const busy = await sessionCard("st-explicit", BUSY_PANE);
  assert.equal(await moveOrQueue(busy.cardId, ACCOUNT_A), "queued");
  fs.writeFileSync(path.join(fake.state, "pane.dsp-st-explicit"), IDLE_PANE);
  assert.equal(await moveOrQueue(busy.cardId, ACCOUNT_B), "moved");
  const session = sessionOf(busy.cardId, busy.sessionId);
  assert.equal(session?.claudeAccountId, ACCOUNT_B);
  assert.equal(session?.pendingClaudeAccountId, undefined);
});

void test("a pending target that changes during the move is kept", async () => {
  const card = await sessionCard("st-race");
  await store.setPendingAccount(card.cardId, card.sessionId, ACCOUNT_B);
  const original = store.setSessionAccount.bind(store);
  const stub = mock.method(
    store,
    "setSessionAccount",
    async (cardId: string, sessionId: string, accountId: string) => {
      await original(cardId, sessionId, accountId);
      await store.setPendingAccount(card.cardId, card.sessionId, "default");
    },
  );
  try {
    assert.equal(await moveOrQueue(card.cardId, ACCOUNT_A), "moved");
  } finally {
    stub.mock.restore();
  }
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.pendingClaudeAccountId,
    "default",
  );
});

void test("a same result through moveOrQueue clears a queued move", async () => {
  const card = await sessionCard("st-same", undefined, ACCOUNT_A);
  await store.setPendingAccount(card.cardId, card.sessionId, ACCOUNT_B);
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_A), "same");
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

void test("a busy or limit-unknown result keeps the queued move", async () => {
  const busy = await sessionCard("st-keep", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_A);
  assert.equal(await moveOrQueue(busy.cardId, ACCOUNT_B), "queued");
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_B,
  );
  fs.writeFileSync(
    path.join(fake.state, "pane.dsp-st-keep"),
    NO_STOP_LIMIT_PANE,
  );
  assert.equal(await moveOrQueue(busy.cardId, ACCOUNT_A), "limit-unknown");
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_B,
  );
});

void test("an unknown account on a busy card is refused as account and never queued", async () => {
  const busy = await sessionCard("st-unknown", BUSY_PANE);
  assert.equal(
    await moveOrQueue(busy.cardId, "33333333-3333-4333-8333-333333333333"),
    "account",
  );
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

void test("applying none to B clears a queued move to A, and idle to A keeps it", async () => {
  const busy = await sessionCard("st-apply", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_A);
  await applyAccountChoice("idle", ACCOUNT_A);
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
  assert.deepEqual(await applyAccountChoice("none", ACCOUNT_B), {
    moved: [],
    queued: [],
    skipped: [],
  });
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

void test("a move that throws is skipped as error and the queue still runs", async () => {
  const idle = await sessionCard("er-idle");
  const busy = await sessionCard("er-busy", BUSY_PANE);
  const stub = mock.method(store, "setSessionAccount", () =>
    Promise.reject(new Error("disk full")),
  );
  let result: Awaited<ReturnType<typeof applyAccountChoice>>;
  try {
    result = await applyAccountChoice("all", ACCOUNT_A);
  } finally {
    stub.mock.restore();
  }
  assert.deepEqual(result.moved, []);
  assert.deepEqual(result.skipped, [{ ...idle, reason: "error" }]);
  assert.deepEqual(result.queued, [busy]);
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
});

void test("a Stop hook runs the pending move and clears it once moved", async () => {
  const busy = await sessionCard("pm-stop", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_A);
  fs.writeFileSync(
    path.join(fake.state, "pane.dsp-pm-stop"),
    "> \n? for shortcuts\n",
  );
  await applyHookEvent(busy.cardId, busy.sessionId, {
    hook_event_name: "Stop",
  });
  for (let i = 0; i < 100; i++) {
    if (
      sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId ===
      undefined
    )
      break;
    await new Promise((r) => setTimeout(r, 50));
  }
  const session = sessionOf(busy.cardId, busy.sessionId);
  assert.equal(session?.pendingClaudeAccountId, undefined);
  assert.equal(session?.claudeAccountId, ACCOUNT_A);
});

void test("the pending move stays while the pane is busy and while the session sits at a limit", async () => {
  const busy = await sessionCard("pm-keep", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_A);
  await runPendingMove(busy.cardId, busy.sessionId);
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
  fs.writeFileSync(
    path.join(fake.state, "pane.dsp-pm-keep"),
    NO_STOP_LIMIT_PANE,
  );
  await runPendingMove(busy.cardId, busy.sessionId);
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.claudeAccountId,
    "default",
  );
});

void test("the sweep runs the pending move once the pane is idle", async () => {
  const busy = await sessionCard("pm-sweep", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_B);
  await sweepPendingMoves();
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_B,
  );
  fs.writeFileSync(
    path.join(fake.state, "pane.dsp-pm-sweep"),
    "> \n? for shortcuts\n",
  );
  await sweepPendingMoves();
  const session = sessionOf(busy.cardId, busy.sessionId);
  assert.equal(session?.pendingClaudeAccountId, undefined);
  assert.equal(session?.claudeAccountId, ACCOUNT_B);
});

void test("a pending move to the account the session already runs on clears without moving", async () => {
  const card = await sessionCard("pm-same", undefined, ACCOUNT_A);
  await store.setPendingAccount(card.cardId, card.sessionId, ACCOUNT_A);
  await runPendingMove(card.cardId, card.sessionId);
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

void test("the pending move survives a store reload", async () => {
  const busy = await sessionCard("pm-reload", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_A);
  await store.load();
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_A,
  );
});

void test("removing the target account clears the pending moves that name it", async () => {
  const a = await sessionCard("pm-rm-a", BUSY_PANE);
  const b = await sessionCard("pm-rm-b", BUSY_PANE);
  await store.setPendingAccount(a.cardId, a.sessionId, ACCOUNT_A);
  await store.setPendingAccount(b.cardId, b.sessionId, ACCOUNT_B);
  const name = (await registryDisplayNames()).get(ACCOUNT_A);
  assert.deepEqual(await removeAccountAndLogout(ACCOUNT_A), { ok: true });
  const dropped = (cardId: string) =>
    store
      .listEvents(DEFAULT_BOARD_KEY, cardId, 50)
      .filter((e) => (e.type as string) === "account_change_dropped")
      .map((e) => e.reason);
  assert.deepEqual(dropped(a.cardId), [
    `Queued account change to ${name} dropped: the account was removed.`,
  ]);
  assert.doesNotMatch(String(name), /1111@example\.com/);
  assert.deepEqual(dropped(b.cardId), []);
  assert.equal(
    sessionOf(a.cardId, a.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
  assert.equal(
    sessionOf(b.cardId, b.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_B,
  );
});

const MANAGED = "55555555-5555-4555-8555-555555555555";
const managedRecord = {
  id: MANAGED,
  email: "managed@example.com",
  orgId: "org",
  orgName: "Org",
  subscriptionType: "max",
  createdAt: "2026-10-01T00:00:00.000Z",
  lastLoginAt: "2026-10-01T00:00:00.000Z",
};

void test("a session recorded on default lists as the managed account once one exists", async () => {
  const old = await sessionCard("ls-managed-old");
  const own = await sessionCard("ls-managed-own", undefined, MANAGED);
  await adoptManagedDefault(managedRecord);
  try {
    const list = await listAccountSessions();
    const accountOf = (s: { sessionId: string }) =>
      list.find((e) => e.sessionId === s.sessionId)?.accountId;
    assert.equal(accountOf(old), MANAGED);
    assert.equal(accountOf(own), MANAGED);
  } finally {
    await removeAccount(MANAGED);
  }
});

void test("removing the managed account retags its sessions to default", async () => {
  const onManaged = await sessionCard("rm-managed-on", undefined, MANAGED);
  const onA = await sessionCard("rm-managed-a", undefined, ACCOUNT_A);
  await adoptManagedDefault(managedRecord);
  assert.deepEqual(await removeAccountAndLogout(MANAGED), { ok: true });
  assert.equal(
    sessionOf(onManaged.cardId, onManaged.sessionId)?.claudeAccountId,
    "default",
  );
  assert.equal(
    sessionOf(onA.cardId, onA.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
});

void test("the session list shows account, turn, stale and pending, and leaves out a lost session", async () => {
  const idle = await sessionCard("ls-idle");
  const busy = await sessionCard("ls-busy", BUSY_PANE, ACCOUNT_B);
  await store.setPendingAccount(busy.cardId, busy.sessionId, "default");
  const lost = await sessionCard("ls-lost");
  await store.markSessionLost(lost.cardId, lost.sessionId);
  const list = await listAccountSessions();
  const entry = (s: { sessionId: string }) =>
    list.find((e) => e.sessionId === s.sessionId);
  assert.deepEqual(entry(idle), {
    ...idle,
    cardTitle: "ls-idle",
    accountId: "default",
    turn: "idle",
    stale: false,
    pinned: false,
  });
  assert.deepEqual(entry(busy), {
    ...busy,
    cardTitle: "ls-busy",
    accountId: ACCOUNT_B,
    turn: "busy",
    stale: false,
    pinned: false,
    pendingAccountId: "default",
  });
  assert.equal(entry(lost), undefined);
});

void test("the sweep timer runs the pending move on its own and stops when told", async () => {
  const busy = await sessionCard("pm-timer", BUSY_PANE);
  await store.setPendingAccount(busy.cardId, busy.sessionId, ACCOUNT_B);
  fs.writeFileSync(
    path.join(fake.state, "pane.dsp-pm-timer"),
    "> \n? for shortcuts\n",
  );
  const stop = startPendingMoveSweep(20);
  try {
    for (let i = 0; i < 100; i++) {
      if (
        sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId ===
        undefined
      )
        break;
      await new Promise((r) => setTimeout(r, 50));
    }
  } finally {
    stop();
  }
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );
});

void test("a newer pending target set during a pending move is kept", async () => {
  const card = await sessionCard("pm-race");
  await store.setPendingAccount(card.cardId, card.sessionId, ACCOUNT_B);
  const original = store.setSessionAccount.bind(store);
  const stub = mock.method(
    store,
    "setSessionAccount",
    async (cardId: string, sessionId: string, accountId: string) => {
      await original(cardId, sessionId, accountId);
      await store.setPendingAccount(card.cardId, card.sessionId, "default");
    },
  );
  try {
    await runPendingMove(card.cardId, card.sessionId);
  } finally {
    stub.mock.restore();
  }
  const session = sessionOf(card.cardId, card.sessionId);
  assert.equal(session?.claudeAccountId, ACCOUNT_B);
  assert.equal(session?.pendingClaudeAccountId, "default");
});

void test("a pending move run with nothing queued touches no tmux session", async () => {
  const card = await sessionCard("pm-none");
  await runPendingMove(card.cardId, card.sessionId);
  assert.equal(fs.existsSync(path.join(fake.state, "calls.log")), false);
  const session = sessionOf(card.cardId, card.sessionId);
  assert.equal(session?.claudeAccountId, "default");
  assert.equal(session?.pendingClaudeAccountId, undefined);
});

void test("the sweep goes on to the next session when one pending move throws", async () => {
  const first = await sessionCard("pm-throw-1");
  const second = await sessionCard("pm-throw-2");
  for (const s of [first, second]) {
    await store.setPendingAccount(s.cardId, s.sessionId, ACCOUNT_B);
  }
  const original = store.setSessionAccount.bind(store);
  let calls = 0;
  const stub = mock.method(
    store,
    "setSessionAccount",
    async (cardId: string, sessionId: string, accountId: string) => {
      calls += 1;
      if (calls === 1) throw new Error("disk full");
      await original(cardId, sessionId, accountId);
    },
  );
  const warn = mock.method(console, "warn", () => undefined);
  try {
    await sweepPendingMoves();
  } finally {
    stub.mock.restore();
    warn.mock.restore();
  }
  assert.equal(calls, 2);
  assert.equal(warn.mock.callCount(), 1);
  const accounts = [first, second].map(
    (s) => sessionOf(s.cardId, s.sessionId)?.claudeAccountId,
  );
  assert.deepEqual(accounts.sort(), [ACCOUNT_B, "default"]);
});

void test("the sweep timer runs no further sweep after it is stopped", async () => {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const spy = mock.method(store, "sessionsWithTmux");
  const stop = startPendingMoveSweep(20);
  try {
    for (let i = 0; i < 100 && spy.mock.callCount() === 0; i++) {
      await wait(20);
    }
    assert.ok(spy.mock.callCount() > 0, "the timer never swept");
  } finally {
    stop();
  }
  try {
    await wait(60);
    const settled = spy.mock.callCount();
    await wait(150);
    assert.equal(spy.mock.callCount(), settled);
  } finally {
    spy.mock.restore();
  }
});

void test("a released session is not planned for a move, while an idle one is", async () => {
  const idle = await sessionCard("ap-rel-idle");
  const released = await sessionCard("ap-rel-released");
  await store.setSessionStateIfSession(
    released.cardId,
    released.sessionId,
    "released",
  );
  const result = await applyAccountChoice("all", ACCOUNT_B);
  assert.deepEqual(result.moved, [idle]);
  assert.deepEqual(result.queued, []);
  assert.deepEqual(result.skipped, []);
  assert.equal(
    sessionOf(released.cardId, released.sessionId)?.claudeAccountId,
    "default",
  );
  assert.equal(
    sessionOf(released.cardId, released.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

/** Register account A again, which an earlier test removes. */
async function restoreAccountA(): Promise<void> {
  await upsertAccount({
    id: ACCOUNT_A,
    email: "1111@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(ACCOUNT_A), { recursive: true });
}

/** The reasons of the `account_moved` events of one card, newest first. */
const movedEvents = (cardId: string) =>
  store
    .listEvents(DEFAULT_BOARD_KEY, cardId, 50)
    .filter((e) => (e.type as string) === "account_moved")
    .map((e) => e.reason);

/** Resolve once `probe` holds, checking on each turn of the event loop. */
async function until(probe: () => boolean, label: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!probe()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${label}`);
    await new Promise((r) => setImmediate(r));
  }
}

const ACCOUNT_NO_DIR = "44444444-4444-4444-8444-444444444444";
await upsertAccount({
  id: ACCOUNT_NO_DIR,
  email: "nodir@example.com",
  orgId: "org",
  orgName: "Org",
  subscriptionType: "max",
  createdAt: "2026-10-01T00:00:00.000Z",
  lastLoginAt: "2026-10-01T00:00:00.000Z",
});

void test("a pinned change moves or queues, and the chain then leaves the session on it", async () => {
  await restoreAccountA();
  const idle = await sessionCard("pin-idle", undefined, ACCOUNT_A);
  assert.equal(
    await moveOrQueue(idle.cardId, ACCOUNT_B, undefined, { pin: true }),
    "moved",
  );
  assert.equal(sessionOf(idle.cardId, idle.sessionId)?.accountPinned, true);
  const chain = await applyAutomaticMove(
    ACCOUNT_B,
    ACCOUNT_A,
    (r) => r.cardId === idle.cardId,
  );
  assert.deepEqual(chain.skipped, [{ ...idle, reason: "pinned" }]);
  assert.equal(
    sessionOf(idle.cardId, idle.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );

  const busy = await sessionCard("pin-busy", BUSY_PANE, ACCOUNT_B);
  assert.equal(
    await moveOrQueue(busy.cardId, ACCOUNT_A, undefined, { pin: true }),
    "queued",
  );
  await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === busy.cardId,
  );
  const queued = sessionOf(busy.cardId, busy.sessionId);
  assert.deepEqual(
    [queued?.accountPinned, queued?.pendingClaudeAccountId],
    [true, ACCOUNT_A],
  );
  fs.writeFileSync(path.join(fake.state, "pane.dsp-pin-busy"), IDLE_PANE);
  await runPendingMove(busy.cardId, busy.sessionId);
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
});

void test("two changes at one time end on the queued one, whose target the first pin keeps", async () => {
  await restoreAccountA();
  const card = await sessionCard("pin-race", undefined, "default");
  const outcomes = await Promise.all([
    moveOrQueue(card.cardId, ACCOUNT_A, undefined, { pin: true }),
    moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true }),
  ]);
  assert.deepEqual([...outcomes].sort(), ["moved", "queued"]);
  const last = outcomes[0] === "queued" ? ACCOUNT_A : ACCOUNT_B;
  const first = last === ACCOUNT_A ? ACCOUNT_B : ACCOUNT_A;
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.pendingClaudeAccountId,
    last,
  );
  const names = await registryDisplayNames();
  assert.deepEqual(movedEvents(card.cardId), [
    `Default to ${names.get(first)}, session action`,
  ]);
  await sweepPendingMoves();
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.pendingClaudeAccountId],
    [last, undefined],
  );
  assert.deepEqual(movedEvents(card.cardId), [
    `${names.get(first)} to ${names.get(last)}, turn end`,
    `Default to ${names.get(first)}, session action`,
  ]);
});

void test("a stopped terminal session records the account for its next start, and an account with no folder is refused", async () => {
  await restoreAccountA();
  const card = await sessionCard("rec-stopped", undefined, ACCOUNT_A);
  await store.setPendingAccount(card.cardId, card.sessionId, ACCOUNT_B);
  await store.markSessionLost(card.cardId, card.sessionId);
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_NO_DIR), "account");
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "recorded");
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.pendingClaudeAccountId],
    [ACCOUNT_B, undefined],
  );
  const header = await applyAccountChoice("all", ACCOUNT_A);
  assert.equal(
    header.moved.some((r) => r.sessionId === card.sessionId),
    false,
  );
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );
  const bare = await store.createLocalCard(DEFAULT_BOARD_KEY, "rec-bare", "");
  assert.equal(await moveOrQueue(bare.id, ACCOUNT_A), "no-session");
});

void test("a recorded change on a stopped terminal session is the account Resume launches on, with the same conversation", async () => {
  const card = await sessionCard("rec-resume", undefined, "default");
  await store.setClaudeSessionId(card.cardId, card.sessionId, "conv-rec");
  await store.markSessionLost(card.cardId, card.sessionId);
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "recorded");
  const projects = projectsDirOf(accountDir(ACCOUNT_B), workspace);
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(path.join(projects, "conv-rec.jsonl"), "");
  fake.reset();
  fs.writeFileSync(path.join(fake.state, "dead.dsp-rec-resume"), "");
  fs.writeFileSync(path.join(fake.state, "at-prompt"), "");
  await resumeSession(card.cardId);
  const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  assert.ok(log.includes(`CLAUDE_CONFIG_DIR=${accountDir(ACCOUNT_B)}`), log);
  assert.match(log, /'--resume' 'conv-rec'/);
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );
});

void test("a removed account leaves its running session alone, and Resume then fails with the removed account copy", async () => {
  const gone = "66666666-6666-4666-8666-666666666666";
  await upsertAccount({
    id: gone,
    email: "gone@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(gone), { recursive: true });
  const running = await sessionCard("rm-running", BUSY_PANE, gone);
  fake.reset();
  fs.writeFileSync(path.join(fake.state, "pane.dsp-rm-running"), BUSY_PANE);
  assert.deepEqual(await removeAccountAndLogout(gone), { ok: true });
  const log = path.join(fake.state, "calls.log");
  const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
  assert.doesNotMatch(calls, /kill-session|send-keys/);
  assert.equal(store.getCard(running.cardId)?.sessionLost, false);
  assert.equal(
    sessionOf(running.cardId, running.sessionId)?.claudeAccountId,
    gone,
  );

  await store.markSessionLost(running.cardId, running.sessionId);
  fs.writeFileSync(path.join(fake.state, "dead.dsp-rm-running"), "");
  await resumeSession(running.cardId);
  assert.equal(
    store.getCard(running.cardId)?.resumeError,
    "Resume failed: The account of this session was removed from Dispatch. Pick another account in the composer.",
  );
});

void test("a queued change survives a store reload and the sweep runs it, and each session keeps its account", async () => {
  await restoreAccountA();
  const busy = await sessionCard("reload-sweep", BUSY_PANE, ACCOUNT_A);
  const other = await sessionCard("reload-other", undefined, ACCOUNT_B);
  assert.equal(await moveOrQueue(busy.cardId, ACCOUNT_B), "queued");
  await store.load();
  assert.equal(
    sessionOf(busy.cardId, busy.sessionId)?.pendingClaudeAccountId,
    ACCOUNT_B,
  );
  assert.equal(
    sessionOf(other.cardId, other.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );
  fs.writeFileSync(path.join(fake.state, "pane.dsp-reload-sweep"), IDLE_PANE);
  await sweepPendingMoves();
  const session = sessionOf(busy.cardId, busy.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.pendingClaudeAccountId],
    [ACCOUNT_B, undefined],
  );
});

void test("a pinned change pins before the move, so a chain run during the move leaves the session alone", async () => {
  await restoreAccountA();
  const card = await sessionCard("pin-first", undefined, ACCOUNT_A);
  const change = moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true });
  await until(
    () => sessionOf(card.cardId, card.sessionId)?.accountPinned === true,
    "pinned",
  );
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
  const chain = await applyAutomaticMove(
    ACCOUNT_A,
    "default",
    (r) => r.cardId === card.cardId,
  );
  assert.deepEqual(chain.skipped, [{ ...card, reason: "pinned" }]);
  assert.equal(await change, "moved");
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_B,
  );
});

void test("a pinned change the move refuses keeps the pin the session had", async () => {
  const card = await sessionCard("pin-refused", undefined, "default");
  const pinned = () => sessionOf(card.cardId, card.sessionId)?.accountPinned;
  assert.equal(
    await moveOrQueue(card.cardId, ACCOUNT_NO_DIR, undefined, { pin: true }),
    "account",
  );
  assert.equal(pinned(), undefined);
  await store.setAccountPinned(card.cardId, card.sessionId, true);
  assert.equal(
    await moveOrQueue(card.cardId, ACCOUNT_NO_DIR, undefined, { pin: true }),
    "account",
  );
  assert.equal(pinned(), true);
});

void test("a pinned change the move refuses leaves a chain-queued move marked as the chain's", async () => {
  await restoreAccountA();
  const card = await sessionCard("pin-chain-refused", BUSY_PANE, ACCOUNT_A);
  const chain = await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === card.cardId,
  );
  assert.deepEqual(chain.queued, [card]);
  fs.writeFileSync(
    path.join(fake.state, "pane.dsp-pin-chain-refused"),
    NO_STOP_LIMIT_PANE,
  );
  assert.equal(
    await moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true }),
    "limit-unknown",
  );
  const session = () => sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session()?.accountPinned, session()?.pendingClaudeAccountId],
    [undefined, ACCOUNT_B],
  );
  await store.setAccountPinned(card.cardId, card.sessionId, true, {
    keepPending: true,
  });
  await runPendingMove(card.cardId, card.sessionId);
  assert.deepEqual(
    [session()?.claudeAccountId, session()?.pendingClaudeAccountId],
    [ACCOUNT_A, undefined],
  );
});

void test("a pinned pick of the account the session already runs on pins it", async () => {
  const card = await sessionCard("pin-same", undefined, ACCOUNT_B);
  assert.equal(
    await moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true }),
    "same",
  );
  assert.equal(sessionOf(card.cardId, card.sessionId)?.accountPinned, true);
});

void test("an automatic move skips a planned session whose account changed before its move", async () => {
  await restoreAccountA();
  const first = await sessionCard("chg-first", undefined, ACCOUNT_A);
  const second = await sessionCard("chg-second", undefined, ACCOUNT_A);
  const setAccount = store.setSessionAccount.bind(store);
  let other = second;
  const change = mock.method(
    store,
    "setSessionAccount",
    async (cardId: string, sessionId: string, accountId: string) => {
      await setAccount(cardId, sessionId, accountId);
      other = cardId === first.cardId ? second : first;
      await setAccount(other.cardId, other.sessionId, "default");
    },
    { times: 1 },
  );
  const result = await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === first.cardId || r.cardId === second.cardId,
  ).finally(() => change.mock.restore());
  assert.equal(result.moved.length, 1);
  assert.deepEqual(result.skipped, [{ ...other, reason: "changed" }]);
  assert.equal(
    sessionOf(other.cardId, other.sessionId)?.claudeAccountId,
    "default",
  );
});

void test("a change on a stopped session while its card starts or provisions is queued, not written under the start", async () => {
  await restoreAccountA();
  const card = await sessionCard("rec-starting", undefined, ACCOUNT_A);
  await store.markSessionLost(card.cardId, card.sessionId);
  store.beginStart(card.cardId);
  try {
    assert.equal(
      await moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true }),
      "queued",
    );
  } finally {
    store.endStart(card.cardId);
  }
  const queued = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [
      queued?.claudeAccountId,
      queued?.pendingClaudeAccountId,
      queued?.accountPinned,
    ],
    [ACCOUNT_A, ACCOUNT_B, true],
  );
  await store.setProvisioning(card.cardId, "worktree");
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "queued");
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    ACCOUNT_A,
  );
  assert.deepEqual(movedEvents(card.cardId), []);
});

void test("a start that begins while a change is recorded keeps the account and gets the change queued", async () => {
  await restoreAccountA();
  const card = await sessionCard("rec-start-late", undefined, ACCOUNT_A);
  await store.setSessionModelChoice(card.cardId, card.sessionId, {
    model: "fake-opus",
  });
  await store.markSessionLost(card.cardId, card.sessionId);
  const list = mock.method(modelTools, "accountModelList", () => {
    store.beginStart(card.cardId);
    return undefined;
  });
  try {
    assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "queued");
  } finally {
    list.mock.restore();
    store.endStart(card.cardId);
  }
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.pendingClaudeAccountId],
    [ACCOUNT_A, ACCOUNT_B],
  );
  assert.deepEqual(movedEvents(card.cardId), []);
});

void test("a pinned change that throws after the account was written keeps the pin", async () => {
  await restoreAccountA();
  const card = await sessionCard("pin-throw-late", undefined, ACCOUNT_A);
  await store.markSessionLost(card.cardId, card.sessionId);
  const event = mock.method(store, "recordAccountEvent", () =>
    Promise.reject(new Error("event write failed")),
  );
  try {
    await assert.rejects(
      moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true }),
      /event write failed/,
    );
  } finally {
    event.mock.restore();
  }
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.accountPinned],
    [ACCOUNT_B, true],
  );
});

void test("a session whose tmux comes back while the change is recorded gets the change queued", async () => {
  await restoreAccountA();
  const card = await sessionCard("rec-back", undefined, ACCOUNT_A);
  fs.writeFileSync(path.join(fake.state, "dead-once.dsp-rec-back"), "");
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "queued");
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.pendingClaudeAccountId],
    [ACCOUNT_A, ACCOUNT_B],
  );
});

void test("a stale session recorded on its own account clears the stale mark and records no moved event", async () => {
  const card = await sessionCard("rec-stale", undefined, ACCOUNT_B);
  await store.markAccountStale(card.cardId, card.sessionId);
  await store.markSessionLost(card.cardId, card.sessionId);
  assert.equal(
    await moveOrQueue(card.cardId, ACCOUNT_B, undefined, { pin: true }),
    "recorded",
  );
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountStale, session?.accountPinned],
    [undefined, true],
  );
  assert.deepEqual(movedEvents(card.cardId), []);
});

void test("a recorded change drops a model the account lacks, and Resume keeps the conversation and its transcript", async () => {
  const card = await sessionCard("rec-model", undefined, "default");
  await store.setClaudeSessionId(card.cardId, card.sessionId, "conv-model");
  await store.setSessionModelChoice(card.cardId, card.sessionId, {
    model: "fake-opus",
    effort: "high",
  });
  await store.markSessionLost(card.cardId, card.sessionId);
  const keptSpace = path.join(env.root, "ws-kept");
  fs.mkdirSync(keptSpace, { recursive: true });
  const keptCard = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "rec-model-kept",
    "",
  );
  await store.completeStart(keptCard.id, undefined, {
    workspacePath: keptSpace,
    tmuxSession: "dsp-rec-model-kept",
    branch: "rec-model-kept",
    claudeAccountId: "default",
  });
  const kept = {
    cardId: keptCard.id,
    sessionId: store.getCard(keptCard.id)!.activeSessionId!,
  };
  await store.setClaudeSessionId(kept.cardId, kept.sessionId, "conv-kept");
  await store.setSessionModelChoice(kept.cardId, kept.sessionId, {
    model: "claude-sonnet-5-5",
  });
  await store.markSessionLost(kept.cardId, kept.sessionId);
  const source = projectsDirOf(path.join(env.home, ".claude"), workspace);
  fs.mkdirSync(source, { recursive: true });
  const transcript = [0, 1, 2]
    .map((i) =>
      JSON.stringify({ type: "user", uuid: `u-${i}`, sessionId: "conv-model" }),
    )
    .join("\n");
  fs.writeFileSync(path.join(source, "conv-model.jsonl"), `${transcript}\n`);
  const keptSource = projectsDirOf(path.join(env.home, ".claude"), keptSpace);
  fs.mkdirSync(keptSource, { recursive: true });
  fs.writeFileSync(path.join(keptSource, "conv-kept.jsonl"), "");
  const list = mock.method(modelTools, "accountModelList", (id: string) =>
    id === ACCOUNT_B
      ? [{ value: "claude-sonnet-5-5", label: "Sonnet", efforts: [] }]
      : undefined,
  );
  try {
    assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "recorded");
    assert.equal(await moveOrQueue(kept.cardId, ACCOUNT_B), "recorded");
  } finally {
    list.mock.restore();
  }
  assert.deepEqual(sessionOf(card.cardId, card.sessionId)?.modelChoice, {
    model: undefined,
    effort: "high",
  });
  assert.match(
    sessionModelState(store.getCard(card.cardId)!).note ?? "",
    /^fake-opus is not on .+\. This session uses the default model of the account\.$/,
  );
  const resume = async (title: string, cardId: string) => {
    fake.reset();
    fs.writeFileSync(path.join(fake.state, `dead.dsp-${title}`), "");
    fs.writeFileSync(path.join(fake.state, "at-prompt"), "");
    await resumeSession(cardId);
    return fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  };
  const keptLog = await resume("rec-model-kept", kept.cardId);
  assert.match(keptLog, /'--resume' 'conv-kept'/);
  assert.match(keptLog, /'--model' 'claude-sonnet-5-5'/);
  const log = await resume("rec-model", card.cardId);
  assert.ok(log.includes(`CLAUDE_CONFIG_DIR=${accountDir(ACCOUNT_B)}`), log);
  assert.match(log, /'--resume' 'conv-model'/);
  assert.doesNotMatch(log, /--model/);
  const reached = path.join(
    projectsDirOf(accountDir(ACCOUNT_B), workspace),
    "conv-model.jsonl",
  );
  assert.equal(fs.readFileSync(reached, "utf8"), `${transcript}\n`);
});

void test("the model note, the Resume refusal, the dropped change event and the event feed carry no email and no token", async () => {
  await restoreAccountA();
  fs.writeFileSync(
    path.join(accountDir(ACCOUNT_A), ".credentials.json"),
    JSON.stringify({
      claudeAiOauth: { accessToken: "sk-ant-oat01-FAKE-SCAN" },
    }),
  );
  const scan = "99999999-9999-4999-8999-999999999999";
  await upsertAccount({
    id: scan,
    email: "scan@example.com",
    orgId: "org",
    orgName: "scan@example.com's Organization",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(scan), { recursive: true });
  await setAccountLabel(ACCOUNT_A, "Work");
  await setAccountLabel(scan, "Scan");
  const texts: string[] = [];

  const model = await sessionCard("scan-model", undefined, "default");
  await store.setSessionModelChoice(model.cardId, model.sessionId, {
    model: "fake-opus",
  });
  await store.markSessionLost(model.cardId, model.sessionId);
  const list = mock.method(modelTools, "accountModelList", () => []);
  try {
    assert.equal(await moveOrQueue(model.cardId, ACCOUNT_A), "recorded");
  } finally {
    list.mock.restore();
  }
  const state = sessionModelState(store.getCard(model.cardId)!);
  assert.ok(state.note);
  texts.push(JSON.stringify(state));

  const queued = await sessionCard("scan-queued", BUSY_PANE, ACCOUNT_A);
  assert.equal(await moveOrQueue(queued.cardId, scan), "queued");
  const lost = await sessionCard("scan-lost", undefined, scan);
  assert.deepEqual(await removeAccountAndLogout(scan), { ok: true });
  await store.markSessionLost(lost.cardId, lost.sessionId);
  fake.reset();
  fs.writeFileSync(path.join(fake.state, "dead.dsp-scan-lost"), "");
  await resumeSession(lost.cardId);
  const refusal = store.getCard(lost.cardId)?.resumeError;
  assert.ok(refusal);
  texts.push(refusal);
  const feed = [model, queued, lost].flatMap((c) =>
    store.listEvents(DEFAULT_BOARD_KEY, c.cardId, 50),
  );
  for (const type of ["account_moved", "account_change_dropped"]) {
    assert.ok(
      feed.some((e) => (e.type as string) === type),
      type,
    );
  }
  texts.push(JSON.stringify(feed));

  const text = texts.join("\n");
  assert.doesNotMatch(text, /@example\.com/);
  assert.doesNotMatch(text, /sk-ant/);
});

void test("a queued change whose terminal ended before the sweep is kept for the next start", async () => {
  await restoreAccountA();
  const card = await sessionCard("queued-dead", BUSY_PANE, ACCOUNT_A);
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "queued");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-queued-dead"), "");
  await sweepPendingMoves();
  const session = sessionOf(card.cardId, card.sessionId);
  assert.equal(
    session?.pendingClaudeAccountId ?? session?.claudeAccountId,
    ACCOUNT_B,
  );
});

void test("Resume launches on the account of a change that was queued when the terminal ended", async () => {
  await restoreAccountA();
  const card = await sessionCard("queued-resume", BUSY_PANE, ACCOUNT_A);
  await store.setClaudeSessionId(card.cardId, card.sessionId, "conv-queued");
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "queued");
  await store.markSessionLost(card.cardId, card.sessionId);
  const projects = projectsDirOf(accountDir(ACCOUNT_B), workspace);
  fs.mkdirSync(projects, { recursive: true });
  fs.writeFileSync(path.join(projects, "conv-queued.jsonl"), "");
  fake.reset();
  fs.writeFileSync(path.join(fake.state, "dead.dsp-queued-resume"), "");
  fs.writeFileSync(path.join(fake.state, "at-prompt"), "");
  await resumeSession(card.cardId);
  const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  const launchedOn = [ACCOUNT_A, ACCOUNT_B].filter((id) =>
    log.includes(`CLAUDE_CONFIG_DIR=${accountDir(id)}`),
  );
  assert.deepEqual(launchedOn, [ACCOUNT_B]);
});

void test("a restart on a chosen account drops the change queued before it", async () => {
  await restoreAccountA();
  const card = await sessionCard("queued-restart", BUSY_PANE, ACCOUNT_A);
  assert.equal(await moveOrQueue(card.cardId, ACCOUNT_B), "queued");
  await store.markSessionLost(card.cardId, card.sessionId);
  await store.completeStart(card.cardId, undefined, {
    workspacePath: workspace,
    tmuxSession: "dsp-queued-restart",
    branch: "queued-restart",
    claudeAccountId: "default",
    accountPinned: true,
    replacedPendingAccountId: ACCOUNT_B,
  });
  fake.reset();
  await sweepPendingMoves();
  assert.equal(
    sessionOf(card.cardId, card.sessionId)?.claudeAccountId,
    "default",
  );
});

void test("a header switch for new sessions only keeps the queued pick of a pinned session and drops the others", async () => {
  await restoreAccountA();
  const pinned = await sessionCard("none-pinned", BUSY_PANE, ACCOUNT_A);
  const free = await sessionCard("none-free", BUSY_PANE, ACCOUNT_A);
  assert.equal(
    await moveOrQueue(pinned.cardId, ACCOUNT_B, undefined, { pin: true }),
    "queued",
  );
  assert.equal(await moveOrQueue(free.cardId, ACCOUNT_B), "queued");
  const pendingOf = () =>
    [pinned, free].map(
      (c) => sessionOf(c.cardId, c.sessionId)?.pendingClaudeAccountId,
    );
  await applyAccountChoice("none", "default");
  assert.deepEqual(pendingOf(), [ACCOUNT_B, undefined]);
  await applyAccountChoice("idle", "default");
  assert.deepEqual(pendingOf(), [undefined, undefined]);
});

void test("Run Claude points the live shell at the account of a queued change before it launches", async () => {
  await restoreAccountA();
  const card = await sessionCard("queued-run", undefined, ACCOUNT_A);
  await store.setPendingAccount(card.cardId, card.sessionId, ACCOUNT_B);
  fs.writeFileSync(path.join(fake.state, "at-prompt"), "");
  assert.equal(await runClaude(card.cardId), "launched");
  const session = sessionOf(card.cardId, card.sessionId);
  assert.deepEqual(
    [session?.claudeAccountId, session?.pendingClaudeAccountId],
    [ACCOUNT_B, undefined],
  );
  const log = fs.readFileSync(path.join(fake.state, "calls.log"), "utf8");
  const exported = log.indexOf(
    `export CLAUDE_CONFIG_DIR='${accountDir(ACCOUNT_B)}'`,
  );
  assert.ok(exported >= 0, log);
  assert.ok(log.indexOf("--dangerously-skip-permissions") > exported, log);
});

void test("a stale session restarts on its own account while the chain still reads it as signed out, and no other session moves there", async () => {
  await restoreAccountA();
  const stale = await sessionCard("stale-login", undefined, ACCOUNT_B);
  await store.markAccountStale(stale.cardId, stale.sessionId);
  const other = await sessionCard("stale-other", BUSY_PANE, ACCOUNT_A);
  await writeChainState({
    ...emptyChainState(),
    accounts: {
      [ACCOUNT_B]: { state: "needs-login", buckets: [], limitedUntil: null },
    },
  });
  try {
    assert.equal(await moveOrQueue(stale.cardId, ACCOUNT_B), "moved");
    assert.equal(await moveOrQueue(other.cardId, ACCOUNT_B), "account");
  } finally {
    await writeChainState(emptyChainState());
  }
  assert.equal(
    sessionOf(other.cardId, other.sessionId)?.pendingClaudeAccountId,
    undefined,
  );
});

void test("a refused resume is skipped in a bulk move and leaves no queued retry", async () => {
  const ref = await sessionCard("bulk-refused");
  await store.setClaudeSessionId(ref.cardId, ref.sessionId, "missing-bulk");
  await store.setPendingAccount(ref.cardId, ref.sessionId, ACCOUNT_A);
  const result = await applyAccountChoice("all", ACCOUNT_A);
  assert.deepEqual(result, {
    moved: [],
    queued: [],
    skipped: [{ ...ref, reason: "not-started" }],
  });
  const session = sessionOf(ref.cardId, ref.sessionId);
  assert.equal(session?.claudeAccountId, "default");
  assert.equal(session?.pendingClaudeAccountId, undefined);
});

void test("terminal requests refuse a legacy pane or a stream without moving or queuing", async () => {
  const { cardId, sessionId } = await sessionCard("unsupported");
  const retry = () =>
    moveOrQueue(cardId, ACCOUNT_A, sessionId, { inTerminal: true });
  fake.reset({ legacy: "" });
  assert.equal(await retry(), "legacy");
  await store.setSessionRuntime(cardId, sessionId, "stream");
  assert.equal(await retry(), "legacy");
  await store.detachSessionTerminal(cardId, sessionId);
  assert.equal(await retry(), "no-session");
  assert.equal(sessionOf(cardId, sessionId)?.claudeAccountId, "default");
  assert.equal(sessionOf(cardId, sessionId)?.pendingClaudeAccountId, undefined);
});

void test("permission waits leave the dialog untouched and explain the queue", async () => {
  const { cardId } = await sessionCard(
    "permission-wait",
    "Allow this command?\n❯ 1. Yes\n  2. No",
  );
  assert.equal(await moveOrQueue(cardId, ACCOUNT_A), "queued");
  assert.match(store.getCard(cardId)?.statusReason ?? "", /permission/i);
  assert.doesNotMatch(
    fs.readFileSync(path.join(fake.state, "calls.log"), "utf8"),
    /send-keys/,
  );
  assert.equal(await moveOrQueue(cardId, "default"), "same");
  assert.equal(store.getCard(cardId)?.statusReason, undefined);
});

void test("an attached stream terminal keeps the dialog for the person and blocks chat input", async () => {
  const { cardId, sessionId } = await sessionCard("stream-terminal");
  await store.setSessionRuntime(cardId, sessionId, "stream");
  await store.setClaudeSessionId(cardId, sessionId, "same-id");
  await store.setTerminalMove(cardId, sessionId, {
    accountId: ACCOUNT_A,
    phase: "available",
  });
  fake.reset({ "at-prompt": "", "launch-once": "Waiting for an answer" });
  assert.equal(
    await moveOrQueue(cardId, ACCOUNT_A, sessionId, { inTerminal: true }),
    "waiting",
  );
  assert.equal(await moveOrQueue(cardId, ACCOUNT_A, sessionId), "busy");
  await assert.rejects(settleCardMove(cardId, sessionId), /session-busy/);
  assert.equal(sessionOf(cardId, sessionId)?.claudeAccountId, "default");
  assert.equal(sessionOf(cardId, sessionId)?.terminalMove?.phase, "waiting");
});
