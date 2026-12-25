import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { ConflictError } from "../../shared/errors/index.js";
import type { LaunchClaudeInput } from "./steps.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");
const { store } = await import("../../store/board.store.js");
const { streamTools } = await import("./cleanup.js");
const { continueInTerminal, returnToChat, streamTerminalTools } =
  await import("./stream-terminal.js");
const { ensureTerminal } = await import("./terminal.js");
const { StartStepError } = await import("./steps.js");
const { upsertAccount, accountDir } = await import("./claude-accounts.js");
const { moveOrQueue } = await import("./session-account-apply.js");
const { cardLockTiming, withCardLock } = await import("./card-lock.js");
await store.load();
after(() => env.cleanup());

const calls: string[] = [];
let busy = false;
let launched: LaunchClaudeInput | undefined;
let launchError: Error | undefined;

streamTools.busy = () => busy;
streamTools.stop = (id) => {
  calls.push(`stop ${id}`);
  return Promise.resolve();
};
Object.assign(streamTerminalTools, {
  account: () =>
    Promise.resolve({ id: "default", configDir: env.root, external: true }),
  launch: (input: LaunchClaudeInput) => {
    launched = input;
    input.onCreated?.();
    return launchError ? Promise.reject(launchError) : Promise.resolve(true);
  },
  ensure: (_cardId: string, _sessionId: string, name: string) => {
    calls.push(`ensure ${name}`);
    return Promise.resolve();
  },
  kill: (name: string | undefined) => {
    calls.push(`kill ${name}`);
    return Promise.resolve();
  },
});

beforeEach(() => {
  calls.length = 0;
  busy = false;
  launched = undefined;
  launchError = undefined;
});

async function chatCard(title: string, claudeId?: string, fork?: string) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: fork,
    branch: title,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  if (claudeId) await store.setClaudeSessionId(created.id, sessionId, claudeId);
  return {
    id: created.id,
    sessionId,
    session: () =>
      store.getCard(created.id)!.sessions!.find((s) => s.id === sessionId)!,
  };
}

void test("the terminal owns the login through launch and releases on failure", async (t) => {
  await withAccountB(async () => {
    const c = await chatCard("ownership", "conv-owner");
    await store.setPendingAccount(c.id, c.sessionId, ACCOUNT_B);
    const { renewalTools, checkRenewal } = await import("./claude-accounts.js");
    const mode = path.join(env.keychainDir, "renew-mode");
    fs.writeFileSync(mode, "success");
    t.after(() => fs.rmSync(mode, { force: true }));
    const file = path.join(accountDir(ACCOUNT_B), ".credentials.json");
    fs.writeFileSync(
      file,
      JSON.stringify({ claudeAiOauth: { accessToken: "fake", expiresAt: 1 } }),
    );
    t.after(() => fs.rmSync(file, { force: true }));
    t.mock.method(renewalTools, "live", () => Promise.resolve(false));
    const renew = t.mock.method(renewalTools, "renew", () => Promise.resolve());
    t.mock.method(streamTerminalTools, "launch", async () => {
      await checkRenewal(ACCOUNT_B);
      assert.equal(renew.mock.callCount(), 0);
      throw new Error("launch failed");
    });
    await assert.rejects(continueInTerminal(c.id), /launch failed/);
    await checkRenewal(ACCOUNT_B);
    assert.equal(renew.mock.callCount(), 1);
  });
});

void test("continueInTerminal stops the chat, resumes the same conversation in tmux, and attaches it", async () => {
  const c = await chatCard("fork", "conv-1");
  await store.setSessionStateIfSession(c.id, c.sessionId, "api_error");
  await continueInTerminal(c.id);
  assert.deepEqual(launched?.leadingArgs, ["--resume", "conv-1"]);
  assert.equal(launched?.tmuxSession, "dsp-fork");
  assert.equal(launched?.sessionId, c.sessionId);
  assert.deepEqual(calls, [
    `stop ${c.sessionId}`,
    `stop ${c.sessionId}`,
    "ensure dsp-fork",
  ]);
  assert.equal(c.session().tmuxSession, "dsp-fork");
  assert.equal(c.session().state, "idle");
  assert.equal(
    store.getCard(c.id)!.statusReason,
    "Moved to the terminal, no turn runs",
  );
  assert.equal(store.isStarting(c.id), false);
});

void test("continueInTerminal refuses a busy chat, a chat without a conversation, an open fork, and a tmux card", async () => {
  const running = await chatCard("running", "conv-2");
  busy = true;
  await assert.rejects(continueInTerminal(running.id), ConflictError);
  busy = false;
  const fresh = await chatCard("fresh");
  await assert.rejects(continueInTerminal(fresh.id), ConflictError);
  const open = await chatCard("open", "conv-3", "dsp-open");
  await assert.rejects(continueInTerminal(open.id), ConflictError);
  const tmuxCard = await store.createLocalCard(DEFAULT_BOARD_KEY, "tmux", "");
  await store.completeStart(tmuxCard.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "dsp-tmux",
    branch: "tmux",
  });
  await assert.rejects(continueInTerminal(tmuxCard.id), ConflictError);
  assert.equal(launched, undefined);
  assert.deepEqual(calls, []);
});

void test("a failed fork launch kills the partial tmux session and leaves the chat detached", async () => {
  const c = await chatCard("failfork", "conv-4");
  launchError = new Error("repl timeout");
  await assert.rejects(continueInTerminal(c.id), /repl timeout/);
  assert.ok(calls.includes("kill dsp-failfork"));
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(store.isStarting(c.id), false);
  launchError = new StartStepError("starting claude", "pane text", "generic");
  await assert.rejects(continueInTerminal(c.id), {
    name: "UpstreamError",
    message: "terminal-launch-failed",
  });
});

void test("returnToChat detaches, kills the fork, and sets the session idle", async () => {
  const c = await chatCard("back", "conv-5", "dsp-back");
  await store.setSessionStateIfSession(c.id, c.sessionId, "working");
  await returnToChat(c.id);
  assert.deepEqual(calls, ["kill dsp-back"]);
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(c.session().state, "idle");
  assert.notEqual(store.getCard(c.id)!.sessionLost, true);
  await assert.rejects(returnToChat(c.id), ConflictError);
});

const ACCOUNT_B = "22222222-2222-4222-8222-222222222222";

async function withAccountB(fn: () => Promise<void>): Promise<void> {
  await upsertAccount({
    id: ACCOUNT_B,
    email: "b@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(ACCOUNT_B), { recursive: true });
  const { account } = streamTerminalTools;
  streamTerminalTools.account = (id) =>
    Promise.resolve({ id, configDir: env.root, external: true });
  try {
    await fn();
  } finally {
    streamTerminalTools.account = account;
  }
}

void test("continueInTerminal launches on the account of a queued change", async () => {
  await withAccountB(async () => {
    const c = await chatCard("queued-pick", "conv-7");
    await store.setPendingAccount(c.id, c.sessionId, ACCOUNT_B);
    await continueInTerminal(c.id);
    assert.equal(launched?.account.id, ACCOUNT_B);
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
  });
});

void test("a terminal opened during an account move runs on the account the session records", async () => {
  await withAccountB(async () => {
    const c = await chatCard("move-race", "conv-8");
    const { busy: readBusy } = streamTools;
    let opening: Promise<unknown> | undefined;
    streamTools.busy = () => {
      if (opening === undefined) {
        opening = Promise.resolve().then(() =>
          continueInTerminal(c.id).catch((err: unknown) => err),
        );
      }
      return false;
    };
    try {
      await moveOrQueue(c.id, ACCOUNT_B);
      await opening;
    } finally {
      streamTools.busy = readBusy;
    }
    if (launched !== undefined) {
      assert.equal(launched.account.id, c.session().claudeAccountId);
    }
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
  });
});

void test("an account picked while the terminal opens runs soon after it opened, with no sweep and no hook", async () => {
  await withAccountB(async () => {
    const c = await chatCard("pick-in-launch", "conv-11");
    const { launch } = streamTerminalTools;
    let picked: string | undefined;
    streamTerminalTools.launch = async () => {
      picked = await moveOrQueue(c.id, ACCOUNT_B);
      return true;
    };
    try {
      await continueInTerminal(c.id);
    } finally {
      streamTerminalTools.launch = launch;
    }
    assert.equal(picked, "queued");
    await waitFor(
      () => Promise.resolve(c.session().pendingClaudeAccountId === undefined),
      8_000,
      "the queued pick to run",
    );
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
    assert.equal(c.session().tmuxSession, "dsp-pick-in-launch");
  });
});

void test("returnToChat applies a queued change, so the chat runs on the new account", async () => {
  await withAccountB(async () => {
    const c = await chatCard("back-queued", "conv-10", "dsp-back-queued");
    await store.setPendingAccount(c.id, c.sessionId, ACCOUNT_B);
    await returnToChat(c.id);
    assert.deepEqual(calls, ["kill dsp-back-queued"]);
    assert.deepEqual(
      [c.session().claudeAccountId, c.session().pendingClaudeAccountId],
      [ACCOUNT_B, undefined],
    );
  });
});

void test("returnToChat keeps the terminal open while an account move holds the card", async () => {
  const c = await chatCard("back-race", "conv-9", "dsp-back-race");
  const { waitMs } = cardLockTiming;
  cardLockTiming.waitMs = 20;
  const outcome = await withCardLock(c.id, () =>
    returnToChat(c.id).then(
      () => "detached",
      (err: unknown) => (err instanceof ConflictError ? "refused" : err),
    ),
  );
  cardLockTiming.waitMs = waitMs;
  assert.equal(outcome, "refused");
  assert.equal(c.session().tmuxSession, "dsp-back-race");
  assert.deepEqual(calls, []);
});

void test("a view change of a paused card is refused with its own message", async () => {
  const c = await chatCard("back-paused", "conv-12", "dsp-back-paused");
  await store.markCardPaused(c.id, c.sessionId, {
    at: "2026-10-13T00:00:00.000Z",
    by: "user",
    sessionId: c.sessionId,
    pids: [],
  });
  await assert.rejects(returnToChat(c.id), {
    name: "ConflictError",
    message: "the card is paused, resume it first",
  });
  assert.deepEqual(calls, []);
});

void test("ensureTerminal on a dead fork detaches the stream session instead of marking it lost", async () => {
  const c = await chatCard("deadfork", "conv-6", "dsp-deadfork");
  fs.writeFileSync(path.join(fake.state, "dead.dsp-deadfork"), "");
  await ensureTerminal(c.id, c.sessionId, "dsp-deadfork");
  assert.equal(c.session().tmuxSession, undefined);
  assert.notEqual(store.getCard(c.id)!.sessionLost, true);
});

void test("an idle chat that continues in the terminal with no new prompt leaves In progress", async () => {
  const c = await chatCard("ruleterminal", "conv-7");
  assert.equal(columnOf(c.id), "in_progress", "setup");
  await continueInTerminal(c.id);
  assert.equal(c.session().tmuxSession, "dsp-ruleterminal");
  assert.equal(c.session().state, "idle");
  assertRule(c.id, false);
});

void test("a return to chat that ends the terminal claude takes the card out of In progress", async () => {
  const c = await chatCard("rulereturn", "conv-8", "dsp-rulereturn");
  await store.setSessionStateIfSession(c.id, c.sessionId, "working");
  assert.equal(columnOf(c.id), "in_progress", "setup");
  await returnToChat(c.id);
  assert.deepEqual(calls, ["kill dsp-rulereturn"]);
  assert.equal(c.session().state, "idle");
  assertRule(c.id, false);
});

void test("returning to chat forgets the terminal turn and its pending tasks", async () => {
  const { turnStarted } = await import("../../modules/card-status/index.js");
  const c = await chatCard("oldterminal", "conv-old", "dsp-oldterminal");
  await turnStarted({ cardId: c.id, sessionId: c.sessionId }, "go");
  await store.setPendingWork(c.id, c.sessionId, {
    description: "old",
    agents: 1,
    wakes: 0,
    since: new Date().toISOString(),
  });
  await returnToChat(c.id);
  assert.equal(
    store.getCard(c.id)?.statusReason,
    "Returned to chat, no turn runs",
  );
  assert.equal(store.getCard(c.id)?.column, "needs_input");
});

void test("switching between chat and terminal suppresses each push", async () => {
  const { id } = await chatCard("silent-fork", "conv");
  await continueInTerminal(id);
  assert.equal(store.getCard(id)?.notice?.repeat, true);
  await store.moveCardManual(id, "in_progress");
  await returnToChat(id);
  assert.equal(store.getCard(id)?.notice?.repeat, true);
});

void test("the terminal fork launches the recorded conversation with the complete argument list", async (t) => {
  const { launchClaude } = await import("./steps.js");
  const { resolveBinaryPath } = await import("../../shared/binary/index.js");
  const bin = await resolveBinaryPath("claude");
  const c = await chatCard("fork-args", "conv-1");
  fake.reset({ "at-prompt": "", sticky: "" });
  const schedule = setTimeout;
  t.mock.method(
    globalThis,
    "setTimeout",
    (fn: () => void, ms: number, ...args: unknown[]) =>
      ms === 500 ? setImmediate(fn) : schedule(fn, ms, ...args),
  );
  const launches: string[][] = [];
  t.mock.method(streamTerminalTools, "launch", (input: LaunchClaudeInput) =>
    launchClaude({ ...input, onLaunched: (argv) => launches.push(argv) }),
  );
  await continueInTerminal(c.id);
  assert.deepEqual(launches, [
    [bin, "--resume", "conv-1", "--dangerously-skip-permissions"],
  ]);
});

for (const id of ["33333333-3333-4333-8333-333333333333", "codex"]) {
  void test(`a terminal never launches on an unregistered session account: ${id}`, async (t) => {
    const accounts = await import("./claude-accounts.js");
    t.mock.method(
      streamTerminalTools,
      "account",
      accounts.resolveLaunchAccount,
    );
    const c = await chatCard("unregistered-" + id, "conv-missing");
    await store.setSessionAccount(c.id, c.sessionId, id);
    await assert.rejects(
      continueInTerminal(c.id),
      id === "codex"
        ? /not a valid account id/
        : { message: accounts.REMOVED_ACCOUNT_MESSAGE },
    );
    assert.equal(launched, undefined);
  });
}

void test("a pending edit blocks terminal handoff", async () => {
  const c = await chatCard("pending edit", "conv-edit");
  await store.setSessionRewind(c.id, c.sessionId, {
    ranges: [],
    pending: { cursor: null, from: 0 },
  });
  await assert.rejects(
    continueInTerminal(c.id),
    /Send the edited message first/,
  );
  assert.deepEqual(calls, []);
});
