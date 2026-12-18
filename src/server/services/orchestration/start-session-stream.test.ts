import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Config } from "../../../shared/types.js";

const env = isolateEnv();
process.env.TMUX_TMPDIR = env.root;
fs.writeFileSync(path.join(env.binDir, "tmux"), "#!/bin/sh\nexit 1\n", {
  mode: 0o755,
});
const { store } = await import("../../store/board.store.js");
const { startSession } = await import("./start-session.js");
const { streamTools } = await import("./steps.js");
const { memoryWaitTools } = await import("./memory-wait.js");
const { setHooksRuntime, setOrchestrationConfig } =
  await import("../../shared/config/index.js");

after(() => env.cleanup());

setOrchestrationConfig({
  linearApiKey: "",
  claudeArgs: "--model claude-opus-5-5 --effort high",
});
setHooksRuntime({ capable: true, port: 4711, statusChannel: "auto" });
memoryWaitTools.check = () => ({ ok: true });
const started: string[] = [];
streamTools.start = (_cardId, sessionId) => {
  started.push(sessionId);
  return Promise.resolve();
};
streamTools.stop = () => Promise.resolve();

const accounts = await import("./claude-accounts.js");
const { setLaunchAccountOf } = await import("./steps.js");
const { startCardFromDialog } = await import("./start-session.js");
const chainState = await import("./account-chain-state.js");

const ID_A = "a1a1a1a1-0000-4000-8000-000000000001";
const ID_B = "b2b2b2b2-0000-4000-8000-000000000002";
const ID_GONE = "c3c3c3c3-0000-4000-8000-000000000003";
for (const [id, email] of [
  [ID_A, "start-a@example.com"],
  [ID_B, "start-b@example.com"],
] as const) {
  await accounts.upsertAccount({
    id,
    email,
    orgId: `org-${id}`,
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  await accounts.materializeConfigDir(id);
}

void test("a stream start completes without a tmux name, keeps its launch model and effort, and a second start spawns nothing", async () => {
  await store.load();
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: "stream",
  });
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "stream", "");
  await store.setCardWorkspace(card.id, { folder: "", repos: [] });
  const config = { workspaceRoot: env.root } as Config;

  await startSession(card.id, "", config);
  const after1 = store.getCard(card.id);
  assert.equal(after1?.startError ?? null, null);
  assert.equal(after1?.column, "in_progress");
  assert.equal(after1?.tmuxSession, undefined);
  const session = after1?.sessions?.find(
    (s) => s.id === after1.activeSessionId,
  );
  assert.equal(session?.agentLabel, "Claude");
  assert.equal(session?.runtime, "stream");
  assert.equal(session?.tmuxSession, undefined);
  assert.deepEqual(started, [session?.id]);
  assert.deepEqual(
    session?.launchModel,
    { model: "claude-opus-5-5", effort: "high" },
    "the launch model and effort are kept for the model picker",
  );

  await startSession(card.id, "", config);
  assert.deepEqual(started, [session?.id], "no second process");
  assert.equal(store.getCard(card.id)?.sessions?.length, 1);
});

/** Set the board default account of the default board. */
async function boardDefault(id: string | null): Promise<void> {
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: "stream",
    defaultAccountId: id,
  });
}

async function newCard(title: string) {
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.setCardWorkspace(card.id, { folder: "", repos: [] });
  return card;
}

function activeOf(cardId: string) {
  const card = store.getCard(cardId);
  return card?.sessions?.find((s) => s.id === card.activeSessionId);
}

const streamConfig = { workspaceRoot: env.root } as Config;

void test("a start with no choice uses the board default and does not pin", async () => {
  await boardDefault(ID_A);
  const card = await newCard("board default");
  await startSession(card.id, "", streamConfig);
  assert.equal(activeOf(card.id)?.claudeAccountId, ID_A);
  assert.equal(activeOf(card.id)?.accountPinned, undefined);
  assert.equal(store.getCard(card.id)?.startWarning ?? null, null);
});

void test("a removed board default starts on the global account and warns on the card", async () => {
  await boardDefault(ID_GONE);
  await accounts.setActiveAccount(ID_B);
  const card = await newCard("removed default");
  await startSession(card.id, "", streamConfig);
  assert.equal(activeOf(card.id)?.claudeAccountId, ID_B);
  const warning = store.getCard(card.id)?.startWarning ?? "";
  assert.match(warning, /board default account is no longer available/);
  assert.doesNotMatch(warning, /@|[0-9a-f]{8}-/);
  await accounts.setActiveAccount("default");
});

void test("a chosen account at its limit is kept and pinned, a picked one gives way to the chain", async () => {
  setLaunchAccountOf((id) => Promise.resolve(id === ID_A ? ID_B : id));
  try {
    await boardDefault(ID_A);
    const picked = await newCard("picked limited");
    await startSession(picked.id, "", streamConfig);
    assert.equal(activeOf(picked.id)?.claudeAccountId, ID_B);

    const chosen = await newCard("chosen limited");
    await startSession(chosen.id, "", streamConfig, { account: ID_A });
    assert.equal(activeOf(chosen.id)?.claudeAccountId, ID_A);
    assert.equal(activeOf(chosen.id)?.accountPinned, true);
  } finally {
    setLaunchAccountOf((id) => Promise.resolve(id));
  }
});

void test("a board default change leaves a running session on its account", async () => {
  await boardDefault(ID_A);
  const card = await newCard("default change");
  await startSession(card.id, "", streamConfig);
  await boardDefault(ID_B);
  assert.equal(activeOf(card.id)?.claudeAccountId, ID_A);
  const next = await newCard("after change");
  await startSession(next.id, "", streamConfig);
  assert.equal(activeOf(next.id)?.claudeAccountId, ID_B);
});

void test("a new session on a card keeps the account of the card session over the board default, and its pin", async () => {
  await boardDefault(ID_B);
  const card = await newCard("new session");
  await startSession(card.id, "", streamConfig, { account: ID_A });
  const first = activeOf(card.id)?.id;
  await startSession(card.id, "", streamConfig, { newSession: true });
  const second = activeOf(card.id);
  assert.notEqual(second?.id, first);
  assert.equal(second?.claudeAccountId, ID_A);
  assert.equal(second?.accountPinned, true);

  const unpinned = await newCard("new session unpinned");
  await startSession(unpinned.id, "", streamConfig);
  await startSession(unpinned.id, "", streamConfig, { newSession: true });
  assert.equal(activeOf(unpinned.id)?.claudeAccountId, ID_B);
  assert.equal(activeOf(unpinned.id)?.accountPinned, undefined);
});

void test("a pinned card session keeps its account at its limit on the next start, an unpinned one gives way", async () => {
  await boardDefault(null);
  const pinned = await newCard("pinned limited");
  await startSession(pinned.id, "", streamConfig, { account: ID_A });
  const free = await newCard("unpinned limited");
  await startSession(free.id, "", streamConfig);
  await store.setSessionAccount(free.id, activeOf(free.id)!.id, ID_A);
  setLaunchAccountOf((id) => Promise.resolve(id === ID_A ? ID_B : id));
  try {
    await startSession(pinned.id, "", streamConfig, { newSession: true });
    assert.equal(activeOf(pinned.id)?.claudeAccountId, ID_A);
    await startSession(free.id, "", streamConfig, { newSession: true });
    assert.equal(activeOf(free.id)?.claudeAccountId, ID_B);
  } finally {
    setLaunchAccountOf((id) => Promise.resolve(id));
  }
});

void test("a restart launches on the queued pick and keeps the pin, and a pick made during the start stays queued", async () => {
  await boardDefault(null);
  const card = await newCard("restart queued pick");
  await startSession(card.id, "", streamConfig, { account: ID_A });
  const sessionId = activeOf(card.id)!.id;
  await store.setPendingAccount(card.id, sessionId, ID_B);
  await store.markSessionLost(card.id, sessionId);
  const { start } = streamTools;
  streamTools.start = () =>
    store.setPendingAccount(card.id, sessionId, "default");
  try {
    await startSession(card.id, "", streamConfig);
  } finally {
    streamTools.start = start;
  }
  const restarted = activeOf(card.id);
  assert.deepEqual(
    [
      restarted?.claudeAccountId,
      restarted?.accountPinned,
      restarted?.pendingClaudeAccountId,
    ],
    [ID_B, true, "default"],
  );

  await store.markSessionLost(card.id, sessionId);
  await startSession(card.id, "", streamConfig);
  assert.deepEqual(
    [
      activeOf(card.id)?.claudeAccountId,
      activeOf(card.id)?.pendingClaudeAccountId,
    ],
    ["default", undefined],
  );
});

void test("a chosen account that is removed, folderless or signed out is refused before the start", async () => {
  await boardDefault(null);
  const card = await newCard("refused");
  const start = (accountId: string) =>
    startCardFromDialog(card.id, { extraDirection: "", accountId });
  await assert.rejects(start(ID_GONE), /account-unknown/);
  fs.rmSync(accounts.accountDir(ID_B), { recursive: true, force: true });
  await assert.rejects(start(ID_B), /account-folder-missing/);
  await accounts.materializeConfigDir(ID_B);
  await chainState.writeChainState({
    ...chainState.emptyChainState(),
    accounts: {
      [ID_A]: { state: "needs-login", buckets: [], limitedUntil: null },
    },
  });
  await assert.rejects(start(ID_A), /account-signed-out/);
  await chainState.writeChainState(chainState.emptyChainState());
  assert.equal(
    activeOf(card.id)?.claudeAccountId,
    undefined,
    "no session was launched",
  );
  assert.equal(store.getCard(card.id)?.column, "todo");
});

void test("a chosen account on a card whose stream session runs is refused, a new session takes it", async () => {
  await boardDefault(null);
  const card = await newCard("running");
  await startSession(card.id, "", streamConfig);
  await assert.rejects(
    startCardFromDialog(card.id, { extraDirection: "", accountId: ID_B }),
    /session-running/,
  );
  setOrchestrationConfig({
    linearApiKey: "",
    claudeArgs: "--model claude-opus-5-5 --effort high",
    workspaceRoot: env.root,
  });
  await startCardFromDialog(card.id, {
    extraDirection: "",
    accountId: ID_B,
    newSession: true,
  });
  await sessionStarterIdle(card.id);
  assert.equal(store.getCard(card.id)?.startError ?? null, null);
  assert.equal(activeOf(card.id)?.claudeAccountId, ID_B);
  assert.equal(activeOf(card.id)?.accountPinned, true);
});

/** Wait until the fire-and-forget start of a dialog start has finished. */
async function sessionStarterIdle(cardId: string): Promise<void> {
  for (let i = 0; i < 200 && store.isStarting(cardId); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.equal(store.isStarting(cardId), false, "the start finished");
}
