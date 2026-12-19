import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { Request, Response, Router } from "express";
import { isolateTmuxEnv, waitFor } from "../test-support/fixtures.js";

const env = await isolateTmuxEnv();
process.env.FAKE_CLAUDE_SCENARIO_DIR = path.join(env.root, "scenarios");
fs.mkdirSync(process.env.FAKE_CLAUDE_SCENARIO_DIR, { recursive: true });
const log = path.join(env.root, "launches.jsonl");
process.env.FAKE_CLAUDE_LAUNCH_LOG = log;

const { writeFakeClaudeTui } =
  await import("../test-support/fake-claude-tui.js");
const stub = writeFakeClaudeTui(env.binDir);
const { resolveBinaryPath } = await import("../shared/binary/index.js");
assert.equal(await resolveBinaryPath("claude"), stub);
const { assertRule, watchdogTwice } =
  await import("../test-support/in-progress-rule.js");
const { store, redactCard } = await import("../store/board.store.js");
const { setupSupervisedBoard, startSupervised, readJsonl, stopSupervisedTmux } =
  await import("../test-support/supervised-session.js");
const {
  setHooksRuntime,
  setOrchestrationConfig,
  updateClaudeAccountsSettings,
} = await import("../shared/config/index.js");
const {
  TMUX_SERVER_ARGS,
  sendKeys,
  sendLiteral,
  killSession,
  paneAtPrompt,
  hasSession,
  sessionEnvHas,
} = await import("../shared/tmux/index.js");
const { run, sleep } = await import("../shared/exec/index.js");

const {
  accountDir,
  accountLabel,
  upsertAccount,
  getActiveAccountId,
  setActiveAccount,
} = await import("../services/orchestration/claude-accounts.js");
const { applyAccountChoice, moveOrQueue, sweepPendingMoves } =
  await import("../services/orchestration/session-account-apply.js");
const { moveSessionAccount } =
  await import("../services/orchestration/session-account-move.js");
const { listAccountSessions } =
  await import("../services/orchestration/claude-account-ops.js");
const { applyHookEvent } =
  await import("../services/orchestration/hook-events.js");
const { forgetTurnState, recordTurnEvent, turnKnownEnded } =
  await import("../services/orchestration/session-turn.js");
const { runClaude } = await import("../services/orchestration/run-claude.js");
const { cardsRouter } = await import("../routes/cards.route.js");
const { sessionInputRouter } = await import("../routes/session-input.route.js");
const { cardLocked } = await import("../services/orchestration/card-lock.js");
const { killTtyd } = await import("../adapters/ttyd.js");
setOrchestrationConfig({ linearApiKey: "", port: 4700 });
setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });
await setupSupervisedBoard();
after(async () => {
  await stopSupervisedTmux();
  env.cleanup();
});

const A = "default";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const conv = "00000000-0000-4000-8000-00000000b011";
const real = { skip: !env.canRunRealTmux, timeout: 120_000 };
const ready = ["  ? for shortcuts"];
const busy = ["  esc to interrupt"];
const dialog = { title: "Allow this command?", rows: ["1. Yes", "2. No"] };
const limit = {
  title: "What do you want to do?",
  rows: ["1. Stop and wait for limit to reset", "2. Switch to usage credits"],
};

async function register(id: string) {
  await upsertAccount({
    id,
    email: id[0] + "@example.com",
    orgId: id,
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-12-01T00:00:00.000Z",
    lastLoginAt: "2026-12-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(id), { recursive: true, mode: 0o700 });
}
await register(B);

/**
 * Run the route with an already parsed body.
 *
 * @remarks No listener or network request is needed.
 */
function post(router: Router, url: string, body: unknown) {
  return new Promise<[number, unknown]>((resolve, reject) => {
    let status = 200;
    const response = {
      status(code: number) {
        status = code;
        return this;
      },
      json(value: unknown) {
        resolve([status, value]);
      },
    };
    router(
      { method: "POST", url, headers: {}, body } as Request,
      response as unknown as Response,
      reject,
    );
  });
}

async function start(
  t: TestContext,
  title: string,
  extra: Record<string, unknown> = {},
  onB: Record<string, unknown> = {},
  shell = true,
) {
  const before = readJsonl(log).length;
  const s = await startSupervised({
    tmpRoot: env.root,
    title,
    shell,
    scenario: {
      menuBelowBox: true,
      realBox: true,
      statusRows: ready,
      logAllKeys: true,
      ...extra,
      byConfigDir: {
        [path.basename(accountDir(B))]: {
          statusRows: ready,
          limitStop: null,
          dialog: null,
          ...onB,
        },
      },
    },
  });
  const cardId = s.card().id;
  const sessionId = s.session().id;
  const seed =
    JSON.stringify({ type: "system", uuid: "before-" + title }) + "\n";
  fs.appendFileSync(s.transcript, seed);
  const target = "=" + s.name + ":";
  fs.copyFileSync(
    path.join(s.root, "scenario.json"),
    path.join(env.root, "scenarios", cardId + ".json"),
  );
  t.after(async () => {
    killTtyd(s.name);
    await killSession("=" + s.name).catch(() => undefined);
    if (s.session().tmuxSession) await store.markSessionLost(cardId, sessionId);
  });
  await store.setClaudeSessionId(cardId, sessionId, conv);
  await store.setSessionStateIfSession(cardId, sessionId, "idle");
  const launches = () => readJsonl(log).slice(before + 1);
  const moves = () =>
    store
      .listEvents(s.card().boardKey, cardId, 100)
      .filter((e) => String(e.type) === "account_moved");
  const keys = () => s.keys().map((k) => k.key);
  const pick = () =>
    post(cardsRouter, "/cards/" + cardId + "/session/account", {
      accountId: B,
      sessionId,
    });
  const check = async (accounts: string[], events = accounts.length) => {
    const expected = accounts.at(-1) ?? A;
    const wire = redactCard(s.card());
    assert.equal(wire.claudeAccountId ?? A, expected);
    assert.equal(wire.pendingClaudeAccountId, undefined);
    assert.equal(s.session().claudeAccountId ?? A, expected);
    assert.equal(s.session().pendingClaudeAccountId, undefined);
    assert.equal(s.session().claudeSessionId, conv);
    assert.ok(fs.readFileSync(s.transcript, "utf8").startsWith(seed));
    const listed = (await listAccountSessions()).find(
      (entry) => entry.sessionId === sessionId,
    );
    assert.equal(listed?.accountId, expected);
    assert.equal(listed?.pendingAccountId, undefined);
    const history = moves();
    assert.equal(history.length, events);
    const feed = store
      .listEvents(s.card().boardKey, null, 500)
      .filter((e) => e.cardId === cardId && String(e.type) === "account_moved");
    assert.deepEqual(
      feed.map((e) => e.id),
      history.map((e) => e.id),
    );
    if (wire.state === "working") assertRule(cardId, true);
    if (
      wire.state === "idle" &&
      wire.sessionRuntime !== "stream" &&
      s.session().tmuxSession &&
      s.userTexts().length === 0
    ) {
      await watchdogTwice({ cardId, sessionId }, { status: "idle" });
      assertRule(cardId, false);
    }
    assert.deepEqual(
      launches().map((l) => l.configDir),
      accounts.map((id) => (id === A ? null : accountDir(id))),
    );
    for (const launch of launches()) {
      const argv = launch.argv as string[];
      assert.ok(argv.includes("--resume"));
      assert.equal(argv[argv.indexOf("--resume") + 1], conv);
    }
    assert.doesNotMatch(
      s.card().statusReason ?? "",
      /Moves to .* after this turn|The next message runs/,
    );
  };
  async function stop() {
    await s.setScenario({ statusRows: ready, dialog: null });
    await applyHookEvent(cardId, sessionId, { hook_event_name: "Stop" });
    await waitFor(
      () => Promise.resolve(s.session().pendingClaudeAccountId === undefined),
      20000,
      "move after Stop",
    );
  }
  async function shellPrompt() {
    await sendKeys(target, ["C-c"]);
    await waitFor(() => paneAtPrompt(target), 5000, "shell prompt");
  }
  return {
    ...s,
    cardId,
    sessionId,
    target,
    check,
    stop,
    shellPrompt,
    pick,
    keys,
    launches,
    moves,
  };
}

void test("M02 idle switch resumes in the same pane", real, async (t) => {
  const s = await start(t, "idle");
  const paneId = async () =>
    (
      await run("tmux", [
        ...TMUX_SERVER_ARGS,
        "display-message",
        "-p",
        "-t",
        s.target,
        "#{pane_id}",
      ])
    ).stdout.trim();
  const id = await paneId();
  assert.match(id, /^%\d+$/);
  const result = await applyAccountChoice("idle", B);
  assert.deepEqual(result.moved, [
    { cardId: s.cardId, sessionId: s.sessionId },
  ]);
  assert.equal(await paneId(), id);
  assert.deepEqual(
    s.keys(),
    [..."/exit"].map((c) => "char:" + c).concat("enter"),
  );
  await s.check([B]);
});

void test(
  "M05 switching back resumes on Default without a pending pick",
  real,
  async (t) => {
    const s = await start(t, "back");
    assert.equal(await moveOrQueue(s.cardId, B), "moved");
    assert.equal(await moveOrQueue(s.cardId, A), "moved");
    await s.check([B, A]);
  },
);

void test("M08 idle switch leaves a running turn alone", real, async (t) => {
  const s = await start(t, "turn", { statusRows: busy });
  await store.setSessionStateIfSession(s.cardId, s.sessionId, "working");
  const result = await applyAccountChoice("idle", B);
  assert.equal(
    result.skipped.find((r) => r.cardId === s.cardId)?.reason,
    "busy",
  );
  assert.equal(s.session().state, "working");
  assert.deepEqual(s.keys(), []);
  await s.check([]);
});

for (const name of [
  "M11 tool use queues with 202",
  "M34 queued turn survives store reload",
  "M38 permission survives store reload",
]) {
  void test(name, real, async (t) => {
    const permission = name.startsWith("M38");
    const s = await start(
      t,
      name.slice(0, 3),
      permission
        ? { dialog, statusRows: [] }
        : { statusRows: busy, transcript: ["Running Bash"] },
    );
    recordTurnEvent(s.cardId, s.sessionId, "UserPromptSubmit", undefined);
    assert.deepEqual(await s.pick(), [202, { outcome: "queued" }]);
    if (!name.startsWith("M11")) {
      forgetTurnState(s.cardId, s.sessionId);
      await store.load();
      await sweepPendingMoves();
    }
    assert.equal(s.session().pendingClaudeAccountId, B);
    assert.deepEqual(s.keys(), []);
    assert.match(
      await s.pane(),
      permission ? /Allow this command/ : /esc to interrupt/,
    );
    if (permission) {
      await sendKeys(s.target, ["Enter"]);
      assert.equal((await s.keysSettled(1))[0].row, "1. Yes");
    }
    await s.stop();
    await s.check([B]);
  });
}

void test(
  "M14 idle switch escapes the background task menu",
  real,
  async (t) => {
    const s = await start(t, "tasks", { exitMenu: true });
    const result = await applyAccountChoice("idle", B);
    assert.equal(
      result.skipped.find((r) => r.cardId === s.cardId)?.reason,
      "busy",
    );
    await waitFor(
      () => Promise.resolve(s.keys().at(-1) === "esc"),
      3000,
      "Escape",
    );
    assert.doesNotMatch(await s.pane(), /Background work is running/);
    await s.check([]);
  },
);

void test("M16 switch all leaves permission answerable", real, async (t) => {
  const s = await start(t, "permission", { dialog, statusRows: [] });
  assert.deepEqual((await applyAccountChoice("all", B)).queued, [
    { cardId: s.cardId, sessionId: s.sessionId },
  ]);
  assert.deepEqual(s.keys(), []);
  await sendKeys(s.target, ["Enter"]);
  assert.equal((await s.keysSettled(1))[0].row, "1. Yes");
  await s.stop();
  await s.check([B]);
});

void test(
  "M22 the chain continues once on the next account",
  real,
  async (t) => {
    const { startAccountChain, whenChainIdle } =
      await import("../services/orchestration/account-chain.js");
    const s = await start(t, "chain", {
      limitStop: "You've hit your weekly limit",
    });
    await sendLiteral(s.target, "begin");
    await sendKeys(s.target, ["Enter"]);
    await waitFor(
      async () => (await s.pane()).includes("weekly limit"),
      5000,
      "limit stop",
    );
    updateClaudeAccountsSettings({
      autoMove: true,
      thresholdPercent: 100,
      minDwellMinutes: 15,
      hysteresisPercent: 0,
    });
    const usage = (id: string) => ({
      status: "ok" as const,
      fetchedAt: new Date().toISOString(),
      windows: [
        {
          kind: "session" as const,
          label: "Session",
          percent: id === A ? 100 : 10,
          resetsAt: new Date(Date.now() + 3600000).toISOString(),
          isActive: true,
          periodStart: null,
          periodEnd: null,
        },
      ],
    });
    const stop = await startAccountChain({
      scanMs: 0,
      loggedIn: () => Promise.resolve(true),
      cachedUsage: usage,
      refreshUsage: (id) => Promise.resolve(usage(id)),
      emit: () => {},
    });
    t.after(async () => {
      stop();
      await setActiveAccount(A);
      const { emptyChainState, writeChainState } =
        await import("../services/orchestration/account-chain-state.js");
      await writeChainState(emptyChainState());
    });
    recordTurnEvent(s.cardId, s.sessionId, "StopFailure", "rate_limit");
    await whenChainIdle();
    assert.equal(getActiveAccountId(), B);
    await waitFor(
      () => Promise.resolve(s.userTexts().length >= 2),
      5000,
      "Continue",
    );
    assert.deepEqual(s.userTexts(), ["begin", "Continue."]);
    await s.check([B]);
  },
);

void test(
  "M24 a pick clears the stop row without choosing credits",
  real,
  async (t) => {
    const s = await start(t, "limit", { dialog: limit });
    assert.deepEqual(await s.pick(), [200, { outcome: "moved" }]);
    assert.equal(s.keys()[0], "enter");
    assert.equal(
      readJsonl(path.join(s.root, "keys.jsonl"))[0].row,
      limit.rows[0],
    );
    assert.equal(s.keys().filter((k) => k === "enter").length, 2);
    await s.check([B]);
  },
);

void test(
  "M24 an unsafe limit menu leaves a reason on the card",
  real,
  async (t) => {
    const s = await start(t, "credits", {
      dialog: { ...limit, rows: ["1. Switch to usage credits"] },
    });
    assert.deepEqual(await s.pick(), [409, { error: "limit-unknown" }]);
    assert.deepEqual(s.keys(), []);
    await s.check([]);
    assert.match(s.card().statusReason ?? "", /usage limit/i);
    assert.equal(s.card().column, "needs_input");
  },
);

for (const [id, choice] of [
  ["M29", "all"],
  ["M30", "pick"],
  ["M31", "idle"],
] as const) {
  void test(
    id + " legacy terminal refuses " + choice + " without keys",
    real,
    async (t) => {
      const s = await start(t, id, {}, {}, false);
      if (choice === "pick")
        assert.deepEqual(await s.pick(), [409, { error: "legacy" }]);
      else {
        const result = await applyAccountChoice(choice, B);
        assert.deepEqual(
          result.skipped.filter((r) => r.cardId === s.cardId),
          [{ cardId: s.cardId, sessionId: s.sessionId, reason: "legacy" }],
        );
      }
      assert.deepEqual(s.keys(), []);
      assert.match(await s.pane(), /shortcuts/);
      await s.check([]);
    },
  );
}

void test("M36 overlapping picks serialize two resumes", real, async (t) => {
  await register(C);
  const s = await start(t, "rapid");
  const first = moveOrQueue(s.cardId, B);
  await waitFor(
    () => Promise.resolve(cardLocked(s.cardId)),
    1000,
    "first pick holds lock",
  );
  assert.equal(await moveOrQueue(s.cardId, C), "queued");
  assert.equal(await first, "moved");
  await waitFor(
    () => Promise.resolve(s.session().pendingClaudeAccountId === undefined),
    20000,
    "second pick",
  );
  await s.check([B, C]);
  assert.deepEqual(s.userTexts(), []);
});

void test("M37 a limited session moves back once", real, async (t) => {
  const s = await start(t, "limit-back", {}, { dialog: limit });
  assert.equal(await moveOrQueue(s.cardId, B), "moved");
  assert.match(await s.pane(), /Stop and wait/);
  assert.equal(await moveOrQueue(s.cardId, A), "moved");
  await sweepPendingMoves();
  await s.check([B, A]);
});

for (const queued of [false, true]) {
  void test(
    queued
      ? "D-S4a queued pick opens the terminal on B"
      : "D-S3 opening and returning wait for account moves",
    real,
    async (t) => {
      const { continueInTerminal, returnToChat, streamTerminalTools } =
        await import("../services/orchestration/stream-terminal.js");
      const s = await start(t, queued ? "queued-open" : "race-open");
      assert.equal(await killSession("=" + s.name), true);
      await store.setSessionRuntime(s.cardId, s.sessionId, "stream");
      await store.detachSessionTerminal(s.cardId, s.sessionId);
      assert.equal(s.session().tmuxSession, undefined);
      t.mock.method(streamTerminalTools, "ensure", () => Promise.resolve());
      if (queued) {
        await store.setPendingAccount(s.cardId, s.sessionId, B);
        await continueInTerminal(s.cardId);
      } else {
        const { streamTools } =
          await import("../services/orchestration/cleanup.js");
        let opening: Promise<void> | undefined;
        t.mock.method(streamTools, "stop", () => {
          opening ??= continueInTerminal(s.cardId);
          return Promise.resolve();
        });
        assert.equal(await moveOrQueue(s.cardId, B), "moved");
        assert.ok(opening);
        await opening;
      }
      await s.check([B]);
      await t.test(
        queued
          ? "D-S4a idle terminal leaves In progress"
          : "D-S3 idle terminal leaves In progress",
        {
          todo: "Opening a stream terminal sets idle but leaves the column unchanged",
        },
        () => assertRule(s.cardId, false),
      );
      if (queued) return;
      const moving = moveOrQueue(s.cardId, A);
      await waitFor(
        async () => (await s.pane()).includes("/exit"),
        5000,
        "exit in progress",
      );
      const closing = returnToChat(s.cardId);
      assert.equal(await hasSession("=" + s.name), true);
      assert.equal(await moving, "moved");
      await closing;
      assert.equal(s.session().tmuxSession, undefined);
      assert.equal(await hasSession("=" + s.name), false);
      await s.check([B, A]);
    },
  );
}

void test(
  "D-S4d Run Claude applies the queued account in the live shell",
  real,
  async (t) => {
    const s = await start(t, "run-queued");
    await s.shellPrompt();
    await store.setPendingAccount(s.cardId, s.sessionId, B);
    assert.equal(await runClaude(s.cardId), "launched");
    await waitFor(
      () =>
        Promise.resolve(
          turnKnownEnded(s.cardId, s.sessionId) && s.launches().length === 1,
        ),
      5000,
      "launch",
    );
    await s.check([B]);
  },
);

void test(
  "D-M1 card input reaches only the new terminal after the move",
  real,
  async (t) => {
    const s = await start(t, "input-race");
    const moving = moveOrQueue(s.cardId, B);
    await waitFor(
      async () => (await s.pane()).includes("/exit"),
      5000,
      "exit in progress",
    );
    const sent = post(sessionInputRouter, "/sessions/" + s.cardId + "/input", {
      text: "after move",
    });
    assert.equal(await moving, "moved");
    assert.equal((await sent)[0], 200);
    await waitFor(
      () => Promise.resolve(s.userTexts().length > 0),
      5000,
      "message",
    );
    assert.deepEqual(s.userTexts(), ["after move"]);
    assert.match(await s.pane(), /> after move/);
    await s.check([B]);
  },
);

for (const queued of [false, true]) {
  void test(
    queued
      ? "D-M2 Stop drains both moves"
      : "D-M2 an account move permits immediate return to chat",
    real,
    async (t) => {
      const { moveToChat } =
        await import("../services/orchestration/move-to-chat.js");
      const s = await start(t, queued ? "both" : "immediate", {
        statusRows: queued ? busy : ready,
      });
      if (queued) {
        assert.equal(await moveOrQueue(s.cardId, B), "queued");
        assert.equal(await moveToChat(s.cardId, { whenIdle: true }), "queued");
        await s.stop();
        await waitFor(
          () =>
            Promise.resolve(
              s.session().runtime === "stream" && !s.session().tmuxSession,
            ),
          5000,
          "chat after Stop",
        );
      } else {
        assert.equal(await moveOrQueue(s.cardId, B), "moved");
        assert.equal(await moveToChat(s.cardId), "moved");
      }
      assert.equal(s.session().runtime, "stream");
      assert.equal(s.session().tmuxSession, undefined);
      await s.check([B]);
    },
  );
}

async function resumeLost(s: Awaited<ReturnType<typeof start>>) {
  const { resumeSession } =
    await import("../services/orchestration/resume-session.js");
  const { projectsDirOf } = await import("../modules/providers/index.js");
  await store.markSessionLost(s.cardId, s.sessionId);
  const dir = projectsDirOf(accountDir(B), s.root);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, conv + ".jsonl"),
    fs.readFileSync(s.transcript),
  );
  await resumeSession(s.cardId);
  assert.equal(s.card().resumeError ?? null, null);
  await s.check([B]);
}

void test(
  "D-N1 a pick survives terminal death before the sweep",
  real,
  async (t) => {
    const s = await start(t, "lost", { statusRows: busy });
    assert.equal(await moveOrQueue(s.cardId, B), "queued");
    assert.equal(await killSession("=" + s.name), true);
    await sweepPendingMoves();
    assert.equal(s.session().pendingClaudeAccountId, B);
    await resumeLost(s);
  },
);

void test(
  "D-N4 a released session at the shell becomes idle immediately and leaves In progress",
  real,
  async (t) => {
    const s = await start(t, "released");
    await s.shellPrompt();
    await applyHookEvent(s.cardId, s.sessionId, {
      hook_event_name: "Stop",
      last_assistant_message: "DISPATCH_STATUS: DONE - Finished.",
    });
    assert.equal(s.card().column, "agent_done");
    await store.setSessionStateIfSession(s.cardId, s.sessionId, "released");
    assert.equal(await moveOrQueue(s.cardId, B), "moved");
    assert.equal(s.session().state, "idle");
    assert.equal(s.card().column, "agent_done");
    await s.shellPrompt();
    assert.equal(await runClaude(s.cardId), "launched");
    await waitFor(
      () =>
        Promise.resolve(
          turnKnownEnded(s.cardId, s.sessionId) && s.launches().length === 2,
        ),
      5000,
      "Run Claude",
    );
    await s.check([B, B], 1);
    assert.notEqual(s.card().column, "in_progress");
  },
);

void test(
  "X03 the queued move explains background work and retries at Stop",
  real,
  async (t) => {
    const s = await start(t, "background-retry", { exitMenu: true });
    assert.equal(await moveOrQueue(s.cardId, B), "queued");
    const text = s.card().statusReason;
    await s.setScenario({ exitMenu: false });
    await s.stop();
    await s.check([B]);
    assert.match(text ?? "", /background task/i);
  },
);

void test(
  "X04 permission stays answerable and the queued move explains the wait",
  real,
  async (t) => {
    const s = await start(t, "answer", { dialog, statusRows: [] });
    assert.equal(await moveOrQueue(s.cardId, B), "queued");
    assert.deepEqual(s.keys(), []);
    const text = s.card().statusReason;
    await sendKeys(s.target, ["Enter"]);
    assert.equal((await s.keysSettled(1))[0].row, "1. Yes");
    await s.stop();
    await s.check([B]);
    assert.match(text ?? "", /permission/i);
  },
);

void test(
  "a slow resume that reaches READY within 30 seconds stays on the target",
  real,
  async (t) => {
    const s = await start(t, "slow-start", {}, { warmingUpMs: 12_000 });
    assert.deepEqual(await s.pick(), [200, { outcome: "moved" }]);
    await s.check([B]);
  },
);

void test(
  "X06 unknown output recovers the old conversation after the normal readiness timeout",
  real,
  async (t) => {
    const s = await start(
      t,
      "unknown",
      {},
      { statusRows: ["Connecting..."], escapeExits: true },
    );
    const seen: { ready?: boolean } = {};
    const began = Date.now();
    assert.equal(
      await moveSessionAccount(
        s.cardId,
        B,
        s.sessionId,
        "session action",
        seen,
      ),
      "not-started",
    );
    const elapsed = Date.now() - began;
    assert.equal(seen.ready, false);
    assert.equal(s.session().state, "needs_input");
    assert.match(
      s.card().statusReason ?? "",
      /Did not move to .+Still on Default/,
    );
    await s.check([B, A], 0);
    assert.ok(
      elapsed >= 30000 && elapsed < 50000,
      "E1 recovery took " + elapsed + " ms",
    );
  },
);

void test(
  "X09 losing the pane after exit retains the pick for Resume",
  real,
  async (t) => {
    const s = await start(t, "lost-pane", { exitDelayMs: 5000 });
    const moving = moveOrQueue(s.cardId, B);
    await waitFor(
      async () => (await s.pane()).includes("Goodbye!"),
      5000,
      "accepted exit",
    );
    await run("tmux", [...TMUX_SERVER_ARGS, "kill-pane", "-t", s.target]);
    const outcome = await moving;
    const text = s.card().statusReason;
    assert.equal(outcome, "no-session");
    assert.match(text ?? "", /terminal ended/i);
    assert.equal(s.session().pendingClaudeAccountId, B);
    assert.equal(s.session().claudeAccountId ?? A, A);
    assert.equal(s.moves().length, 0);
    await resumeLost(s);
  },
);

void test(
  "X10 a suspended exit retries without stray input or a second launch",
  real,
  async (t) => {
    const s = await start(t, "suspend-exit");
    const pid = Number(readJsonl(log).at(-1)?.pid);
    assert.ok(pid > 1);
    const began = Date.now();
    const moving = moveSessionAccount(s.cardId, B);
    await waitFor(
      async () => (await s.pane()).includes("❯ /exit"),
      5000,
      "typed exit",
    );
    process.kill(pid, "SIGSTOP");
    const suspended = Date.now();
    let elapsed;
    try {
      assert.equal(await moving, "busy");
      elapsed = Date.now() - began;
      await sleep(Math.max(0, 20000 - (Date.now() - suspended)));
    } finally {
      process.kill(pid, "SIGCONT");
    }
    await waitFor(() => paneAtPrompt(s.target), 5000, "delayed exit");
    assert.equal(await moveOrQueue(s.cardId, B), "moved");
    await s.check([B]);
    assert.deepEqual(s.userTexts(), []);
    assert.doesNotMatch(await s.pane(), /\/exit/);
    assert.ok(elapsed < 20000);
  },
);

void test(
  "X11 a late READY cannot leave the pane on the wrong account",
  real,
  async (t) => {
    const s = await start(t, "suspend-start", {}, { warmingUpMs: 5000 });
    const seen: { ready?: boolean } = {};
    const began = Date.now();
    const moving = moveSessionAccount(
      s.cardId,
      B,
      s.sessionId,
      "session action",
      seen,
    );
    await waitFor(
      async () => (await s.pane()).includes("warming up"),
      10000,
      "target startup",
    );
    const pid = Number(s.launches()[0]?.pid);
    assert.ok(pid > 1);
    process.kill(pid, "SIGSTOP");
    try {
      assert.equal(await moving, "not-started");
    } finally {
      process.kill(pid, "SIGCONT");
    }
    await waitFor(
      async () => (await s.pane()).includes("shortcuts"),
      5000,
      "late READY",
    );
    await sweepPendingMoves();
    assert.equal(seen.ready, false);
    assert.equal(s.session().state, "needs_input");
    await s.check([B, A]);
    const target = await accountLabel(B);
    assert.deepEqual(
      s
        .moves()
        .reverse()
        .map((event) => event.reason),
      [
        `Default to ${target}, session action`,
        `${target} to Default, session action`,
      ],
    );
    assert.ok(Date.now() - began < 50000);
  },
);

for (const accept of [true, false]) {
  void test(
    `terminal move waits for the person to ${accept ? "confirm" : "cancel"}`,
    real,
    async (t) => {
      const s = await start(
        t,
        "answer-owner-" + accept,
        {},
        { ownerDialog: {} },
      );
      assert.equal(await moveOrQueue(s.cardId, B), "not-started");
      assert.equal(redactCard(s.card()).terminalMove?.accountId, B);
      assert.deepEqual(
        await post(cardsRouter, "/cards/" + s.cardId + "/session/account", {
          accountId: B,
          sessionId: s.sessionId,
          inTerminal: true,
        }),
        [202, { outcome: "waiting" }],
      );
      await waitFor(
        async () => (await s.pane()).includes("belongs to another account"),
        5000,
        "owner dialog",
      );
      const keys = s.keys();
      assert.deepEqual(await s.pick(), [409, { error: "busy" }]);
      const { supervisePane } =
        await import("../services/orchestration/supervisor-registry.js");
      const sample = async () =>
        supervisePane({
          cardId: s.cardId,
          sessionId: s.sessionId,
          tmuxSession: s.name,
          pane: await s.pane(),
        });
      await sample();
      await sweepPendingMoves();
      await watchdogTwice(s, { status: "idle" });
      assert.equal(s.card().column, "needs_input");
      assert.match(s.card().statusReason ?? "", /Terminal tab/);
      assert.deepEqual(s.keys(), keys);
      assert.equal(s.moves().length, 0);
      if (accept) {
        await sendKeys(s.target, ["Down", "Down", "Enter"]);
        await waitFor(
          async () => (await s.pane()).includes("Go Back"),
          5000,
          "confirmation",
        );
        await sendKeys(s.target, ["Up", "Enter"]);
        await waitFor(
          async () => (await s.pane()).includes("shortcuts"),
          5000,
          "ready",
        );
      } else {
        await sendKeys(s.target, ["Escape"]);
        await waitFor(() => paneAtPrompt(s.target), 5000, "cancelled");
      }
      await sample();
      await sweepPendingMoves();
      assert.doesNotMatch(s.card().statusReason ?? "", /Terminal tab/);
      assert.equal(
        s.session().terminalMove?.phase,
        accept ? undefined : "available",
      );
      assert.equal(s.session().claudeAccountId ?? A, accept ? B : A);
      assert.equal(s.session().claudeSessionId, conv);
      assert.equal(s.moves().length, accept ? 1 : 0);
      assert.equal(s.launches().length, 3);
      const retry = s.launches()[2];
      assert.equal(retry.configDir, accountDir(B));
      const argv = retry.argv as string[];
      assert.equal(argv[argv.indexOf("--resume") + 1], conv);
      if (!accept) {
        assert.equal(
          await sessionEnvHas("=" + s.name, "CLAUDE_CONFIG_DIR"),
          false,
        );
      }
    },
  );
}

for (const joining of [true, false]) {
  void test(
    "a parked card waits for readiness before input, joining " + joining,
    real,
    async (t) => {
      const { sessionsRouter } = await import("../modules/sessions/index.js");
      const s = await start(
        t,
        "park-input-" + joining,
        {},
        {
          ownerDialog: { directCopy: true },
          warmingUpMs: 3000,
        },
      );
      const route = "/cards/" + s.cardId + "/session/";
      await store.moveCardManual(s.cardId, "needs_input");
      assert.deepEqual(await post(sessionsRouter, route + "park", {}), [
        200,
        { ok: true },
      ]);
      if (joining) await store.setPendingAccount(s.cardId, s.sessionId, B);
      const resume = joining
        ? post(sessionsRouter, route + "resume", {})
        : undefined;
      if (joining) {
        await waitFor(
          async () => (await s.pane()).includes("belongs to another account"),
          10000,
          "account launch",
        );
        assert.equal(s.card().statusReason, "Resuming the session");
      }
      const sent = post(
        sessionInputRouter,
        "/sessions/" + s.cardId + "/input",
        { text: "after ready" },
      );
      if (resume) {
        assert.deepEqual(await resume, [200, { ok: true }]);
        assert.ok(
          readJsonl(path.join(s.root, "keys.jsonl")).some(
            (k) => k.key === "enter" && String(k.row).startsWith("Copy to "),
          ),
        );
      }
      assert.equal((await sent)[0], 200);
      await waitFor(
        () => Promise.resolve(s.userTexts().length > 0),
        5000,
        "message",
      );
      assert.deepEqual(s.userTexts(), ["after ready"]);
      await s.check(joining ? [B] : [A], joining ? 1 : 0);
    },
  );
}

void test("failed parked resume sends no input", real, async (t) => {
  const { sessionsRouter } = await import("../modules/sessions/index.js");
  const s = await start(t, "park-missing", { resumeMissing: true });
  await store.moveCardManual(s.cardId, "needs_input");
  assert.equal(
    (await post(sessionsRouter, "/cards/" + s.cardId + "/session/park", {}))[0],
    200,
  );
  const [status, body] = await post(
    sessionInputRouter,
    "/sessions/" + s.cardId + "/input",
    { text: "must not send" },
  );
  assert.equal(status, 409);
  assert.equal((body as { reason: string }).reason, "resume-failed");
  assert.equal(s.session().state, "released");
  assert.deepEqual(s.userTexts(), []);
  assert.doesNotMatch(await s.pane(), /must not send/);
  assert.equal(s.launches().length, 1);
});

void test(
  "the lost Resume route refuses a parked session without a conversation",
  real,
  async (t) => {
    const s = await start(t, "lost-park-resume");
    await store.setSessionStateIfSession(s.cardId, s.sessionId, "released");
    await store.markClaudeSessionMissing(s.cardId, s.sessionId, conv);
    await killSession("=" + s.name);
    await store.markSessionLost(s.cardId, s.sessionId);
    const [status, body] = await post(
      cardsRouter,
      "/cards/" + s.cardId + "/resume",
      {},
    );
    assert.equal(status, 409);
    assert.equal((body as { reason: string }).reason, "no-conversation");
    assert.equal(s.launches().length, 0);
  },
);

for (const reboot of [false, true]) {
  void test(
    "a readiness failure keeps the confirmation visible, reboot " + reboot,
    real,
    async (t) => {
      const { sessionsRouter } = await import("../modules/sessions/index.js");
      const s = await start(
        t,
        "park-confirm-" + reboot,
        {},
        { ownerDialog: {} },
      );
      const route = "/cards/" + s.cardId + "/session/";
      await store.moveCardManual(s.cardId, "needs_input");
      assert.equal((await post(sessionsRouter, route + "park", {}))[0], 200);
      if (reboot) {
        assert.equal(await killSession("=" + s.name), true);
        await store.markSessionLost(s.cardId, s.sessionId);
      }
      await store.setPendingAccount(s.cardId, s.sessionId, B);
      const [status, body] = await post(sessionsRouter, route + "resume", {});
      assert.equal(status, 409);
      assert.equal((body as { reason: string }).reason, "resume-not-ready");
      assert.match(await s.pane(), /Copy this session to/);
      assert.equal(s.session().state, "idle");
      assert.deepEqual(s.userTexts(), []);
    },
  );
}
