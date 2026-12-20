import test, { after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv, waitFor } from "../../test-support/fixtures.js";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { SupervisorState } from "../../../shared/types.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const { store } = await import("../../store/board.store.js");
const { upsertAccount, accountDir, removeAccount, registryDisplayNames } =
  await import("./claude-accounts.js");
const {
  applyAccountChoice,
  applyAutomaticMove,
  continueStreamsAtLimit,
  moveOrQueue,
  runPendingMove,
  sweepPendingMoves,
} = await import("./session-account-apply.js");
const { withCardLock } = await import("./card-lock.js");
const { emptyChainState, writeChainState } =
  await import("./account-chain-state.js");
const { relaunchStream } = await import("./steps.js");
const { streamTools } = await import("./cleanup.js");
const stream = await import("./stream-session.js");
const { applyHookEvent } = await import("./hook-events.js");
const { sessionModelState } = await import("./session-model.js");
const { setHooksRuntime } = await import("../../shared/config/index.js");
const { projectsDirOf } = await import("../../modules/providers/index.js");
const { listAccountSessions, listSwitchableSessions, removeAccountAndLogout } =
  await import("./claude-account-ops.js");
const { writeFakeClaudeStreamBin } =
  await import("../../test-support/fake-claude-stream.js");
writeFakeClaudeStreamBin(env.binDir);
setHooksRuntime({ capable: true, port: 1, statusChannel: "hooks" });
await store.load();
after(async () => {
  await stream.stopAllStreams();
  env.cleanup();
});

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

const calls: string[] = [];
const busy = new Set<string>();
streamTools.busy = (id) => busy.has(id);
streamTools.stop = (id) => {
  calls.push(`stop ${id}`);
  return Promise.resolve();
};
streamTools.send = (_cardId, id, text) => {
  calls.push(
    `send ${id} ${typeof text === "string" ? text : JSON.stringify(text)}`,
  );
  return Promise.resolve("sent");
};

beforeEach(() => {
  calls.length = 0;
  busy.clear();
});

/** A chat card on account A whose stream session sits in `state`. */
async function chatCard(title: string, state: SupervisorState) {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.completeStart(created.id, undefined, {
    workspacePath: env.root,
    tmuxSession: undefined,
    branch: title,
    claudeAccountId: ACCOUNT_A,
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  await store.setSessionStateIfSession(created.id, sessionId, state);
  return {
    ref: { cardId: created.id, sessionId },
    session: () =>
      store.getCard(created.id)!.sessions!.find((s) => s.id === sessionId)!,
  };
}

void test("failover moves a limited chat session, stops it, and sends the continue prompt", async () => {
  const limited = await chatCard("limited", "usage_limit_wait");
  const idle = await chatCard("idle", "idle");
  const include = (r: { cardId: string }) =>
    r.cardId === limited.ref.cardId || r.cardId === idle.ref.cardId;

  const result = await applyAutomaticMove(ACCOUNT_A, ACCOUNT_B, include);

  assert.deepEqual(
    new Set(result.moved.map((r) => r.sessionId)),
    new Set([limited.ref.sessionId, idle.ref.sessionId]),
  );
  assert.equal(limited.session().claudeAccountId, ACCOUNT_B);
  assert.equal(idle.session().claudeAccountId, ACCOUNT_B);
  const limitedCalls = calls.filter((c) => c.includes(limited.ref.sessionId));
  assert.deepEqual(limitedCalls, [
    `stop ${limited.ref.sessionId}`,
    `send ${limited.ref.sessionId} Continue.`,
  ]);
  assert.deepEqual(
    calls.filter((c) => c.includes(idle.ref.sessionId)),
    [`stop ${idle.ref.sessionId}`],
  );
});

void test("failover queues a chat session mid-turn and the sweep runs the move once the turn ends", async () => {
  const running = await chatCard("running", "working");
  busy.add(running.ref.sessionId);

  const result = await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === running.ref.cardId,
  );

  assert.deepEqual(result.queued, [running.ref]);
  assert.deepEqual(calls, []);
  assert.equal(running.session().claudeAccountId, ACCOUNT_A);
  assert.equal(running.session().pendingClaudeAccountId, ACCOUNT_B);

  await sweepPendingMoves();
  assert.equal(running.session().pendingClaudeAccountId, ACCOUNT_B);
  assert.deepEqual(calls, []);

  busy.clear();
  await store.setSessionStateIfSession(
    running.ref.cardId,
    running.ref.sessionId,
    "idle",
  );
  await sweepPendingMoves();

  assert.equal(running.session().claudeAccountId, ACCOUNT_B);
  assert.equal(running.session().pendingClaudeAccountId, undefined);
  assert.deepEqual(calls, [`stop ${running.ref.sessionId}`]);
});

void test("failover skips a pinned chat session and one on another account", async () => {
  const pinned = await chatCard("pinned", "usage_limit_wait");
  await store.setAccountPinned(pinned.ref.cardId, pinned.ref.sessionId, true);
  const result = await applyAutomaticMove(
    ACCOUNT_B,
    ACCOUNT_A,
    (r) => r.cardId === pinned.ref.cardId,
  );
  assert.deepEqual(result, { moved: [], queued: [], skipped: [] });
  const pinnedResult = await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === pinned.ref.cardId,
  );
  assert.deepEqual(pinnedResult.skipped, [{ ...pinned.ref, reason: "pinned" }]);
  assert.deepEqual(calls, []);
});

void test("a limit reset on the same account continues only the limited chat sessions on it", async () => {
  const limited = await chatCard("reset-limited", "usage_limit_wait");
  const idle = await chatCard("reset-idle", "idle");
  const mine = () =>
    calls.filter(
      (c) =>
        c.includes(limited.ref.sessionId) || c.includes(idle.ref.sessionId),
    );
  await continueStreamsAtLimit(ACCOUNT_B);
  assert.deepEqual(mine(), []);
  await continueStreamsAtLimit(ACCOUNT_A);
  assert.equal(mine().length, 1);
  assert.ok(mine()[0]?.startsWith(`send ${limited.ref.sessionId} `));
});

const stubs = { ...streamTools };

/** Run `fn` with the real stream session behind the move code instead of the stubs. */
async function withRealStream(fn: () => Promise<void>): Promise<void> {
  Object.assign(streamTools, {
    busy: stream.streamBusy,
    stop: stream.stopStream,
    send: stream.sendStream,
  });
  try {
    await fn();
  } finally {
    Object.assign(streamTools, stubs);
  }
}

const CONV = "00000000-0000-4000-8000-0000000000c1";
const HAIKU = {
  value: "claude-haiku-5-5",
  label: "Haiku 5.5",
  efforts: ["low"],
};
const OPUS = { value: "claude-opus-5-5", label: "Opus 5.5", efforts: ["low"] };

/** A model as the CLI lists it in its `initialize` answer. */
const cliModel = (m: typeof HAIKU) => ({
  value: m.value,
  displayName: m.label,
  supportedEffortLevels: m.efforts,
});
const QUESTIONS = [
  { question: "Colour?", options: [{ label: "red" }, { label: "blue" }] },
];

interface Spawn {
  argv: string[];
  configDir: string | null;
}

/**
 * A chat card on account A whose stream runs the fake claude on one conversation id.
 *
 * @remarks `turnEnd` fires the Stop hook the CLI sends at a turn end, which runs the queued move.
 */
async function liveChat(title: string, turns: unknown[][]) {
  const chat = await chatCard(title, "idle");
  const { cardId, sessionId } = chat.ref;
  await store.setClaudeSessionId(cardId, sessionId, CONV);
  const dir = fs.mkdtempSync(path.join(env.root, `${title}-`));
  const scenario = path.join(dir, "scenario.json");
  const log = path.join(dir, "log.jsonl");
  const script = (next: unknown[][]) =>
    fs.writeFileSync(
      scenario,
      JSON.stringify({
        sessionId: CONV,
        modelsByConfigDir: {
          [accountDir(ACCOUNT_A)]: [HAIKU, OPUS].map(cliModel),
          [accountDir(ACCOUNT_B)]: [OPUS].map(cliModel),
        },
        turns: next,
      }),
    );
  script(turns);
  process.env.FAKE_CLAUDE_STREAM_SCENARIO = scenario;
  process.env.FAKE_CLAUDE_STREAM_LOG = log;
  const idle = () =>
    waitFor(
      () => Promise.resolve(!stream.streamBusy(sessionId)),
      5_000,
      `${title} turn end`,
    );
  const entries = (): Record<string, unknown>[] =>
    (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n") : [])
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return {
    ...chat,
    cardId,
    sessionId,
    script,
    idle,
    entries,
    spawns: (): Spawn[] =>
      entries().filter((e): e is Spawn & Record<string, unknown> =>
        Array.isArray(e.argv),
      ),
    alive: () => stream.streamStatus(cardId, sessionId).alive,
    send: (text: string) => stream.sendStream(cardId, sessionId, text),
    turnEnd: async () => {
      await idle();
      await applyHookEvent(cardId, sessionId, { hook_event_name: "Stop" });
      await waitFor(
        () => Promise.resolve(chat.session().pendingClaudeAccountId == null),
        5_000,
        `${title} queued move`,
      );
    },
  };
}

/** The `--resume` pair of a spawn. */
const resumeOf = (s: Spawn) =>
  s.argv.slice(s.argv.indexOf("--resume"), s.argv.indexOf("--resume") + 2);

void test("a change while a turn streams is queued and pinned, runs at the turn end, and the next spawn resumes the conversation on the new account", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-turn", [
      [
        { type: "message", text: "partial" },
        { type: "wait", ms: 400 },
      ],
    ]);
    assert.equal(await c.send("go"), "sent");
    assert.equal(
      await moveOrQueue(c.cardId, ACCOUNT_B, undefined, { pin: true }),
      "queued",
    );
    assert.deepEqual(
      [
        c.session().claudeAccountId,
        c.session().pendingClaudeAccountId,
        c.session().accountPinned,
      ],
      [ACCOUNT_A, ACCOUNT_B, true],
    );
    assert.equal(c.alive(), true);
    await c.turnEnd();
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
    assert.equal(c.alive(), false);

    const chain = await applyAutomaticMove(
      ACCOUNT_B,
      ACCOUNT_A,
      (r) => r.cardId === c.cardId,
    );
    assert.deepEqual(chain.skipped, [{ ...c.ref, reason: "pinned" }]);

    c.script([[{ type: "text", text: "after" }]]);
    assert.equal(await c.send("next"), "sent");
    await c.idle();
    const spawns = c.spawns();
    assert.deepEqual(
      spawns.map((s) => s.configDir),
      [accountDir(ACCOUNT_A), accountDir(ACCOUNT_B)],
    );
    for (const s of spawns) assert.deepEqual(resumeOf(s), ["--resume", CONV]);
    assert.equal(c.session().claudeSessionId, CONV);
  });
});

for (const [label, turn, answer] of [
  [
    "a permission request is open",
    [{ type: "ask", tool: "Bash", input: { command: "ls" } }],
    { choice: "allow_once" },
  ],
  [
    "a question is open",
    [{ type: "ask", tool: "AskUserQuestion", input: { questions: QUESTIONS } }],
    { choice: "answer", answers: { "Colour?": "blue" } },
  ],
  [
    "subagent frames stream inside the turn",
    [{ type: "subagent" }, { type: "wait", ms: 400 }],
    null,
  ],
] as const) {
  void test(`a change while ${label} is queued, the turn stays answerable, and the move runs at its end`, async () => {
    await withRealStream(async () => {
      const c = await liveChat(`stream-${label.split(" ")[1]}`, [[...turn]]);
      await c.send("go");
      if (answer !== null) {
        await waitFor(
          () =>
            Promise.resolve(
              stream.streamStatus(c.cardId, c.sessionId).requests.length === 1,
            ),
          5_000,
          "open request",
        );
      }
      assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "queued");
      assert.equal(c.session().claudeAccountId, ACCOUNT_A);
      if (answer !== null) {
        const [request] = stream.streamStatus(c.cardId, c.sessionId).requests;
        await stream.answerStream(c.cardId, c.sessionId, request.id, answer);
      }
      await c.turnEnd();
      assert.equal(c.session().claudeAccountId, ACCOUNT_B);
      c.script([[{ type: "text", text: "after" }]]);
      await c.send("next");
      await c.idle();
      const last = c.spawns().at(-1)!;
      assert.equal(last.configDir, accountDir(ACCOUNT_B));
      assert.deepEqual(resumeOf(last), ["--resume", CONV]);
    });
  });
}

void test("an idle chat moves at once and a stopped one moves with no child, each next message runs on the new account, and a reload keeps both", async () => {
  await withRealStream(async () => {
    const idle = await liveChat("stream-idle", [[{ type: "text", text: "a" }]]);
    await idle.send("one");
    await idle.idle();
    assert.equal(idle.alive(), true);
    assert.equal(await moveOrQueue(idle.cardId, ACCOUNT_B), "moved");
    assert.equal(idle.alive(), false);
    await idle.send("two");
    await idle.idle();
    assert.deepEqual(
      idle.spawns().map((s) => s.configDir),
      [accountDir(ACCOUNT_A), accountDir(ACCOUNT_B)],
    );

    const stopped = await liveChat("stream-stopped", [
      [{ type: "text", text: "a" }],
    ]);
    await store.setSessionStateIfSession(
      stopped.cardId,
      stopped.sessionId,
      "stopped",
    );
    assert.equal(await moveOrQueue(stopped.cardId, ACCOUNT_B), "moved");
    assert.deepEqual(stopped.spawns(), []);
    await stopped.send("first");
    await stopped.idle();
    assert.deepEqual(
      stopped.spawns().map((s) => [s.configDir, ...resumeOf(s)]),
      [[accountDir(ACCOUNT_B), "--resume", CONV]],
    );

    await stream.stopStream(idle.sessionId);
    await stream.stopStream(stopped.sessionId);
    await store.load();
    assert.equal(idle.session().claudeAccountId, ACCOUNT_B);
    assert.equal(stopped.session().claudeAccountId, ACCOUNT_B);
  });
});

void test("five round trips end on the last account with one conversation id, and the transcript keeps its entries", async () => {
  const projects = projectsDirOf(path.join(env.home, ".claude"), env.root);
  fs.mkdirSync(projects, { recursive: true });
  const transcript = [0, 1, 2]
    .map((i) =>
      JSON.stringify({ type: "user", uuid: `trip-${i}`, sessionId: CONV }),
    )
    .join("\n");
  fs.writeFileSync(path.join(projects, `${CONV}.jsonl`), `${transcript}\n`);
  await withRealStream(async () => {
    const c = await liveChat("stream-trips", [[{ type: "text", text: "a" }]]);
    await c.send("start");
    await c.idle();
    const trips = [ACCOUNT_B, ACCOUNT_A, ACCOUNT_B, ACCOUNT_A, ACCOUNT_B];
    for (const target of trips) {
      assert.equal(await moveOrQueue(c.cardId, target), "moved");
      await c.send(`on ${target}`);
      await c.idle();
    }
    const spawns = c.spawns();
    assert.deepEqual(
      spawns.map((s) => s.configDir),
      [ACCOUNT_A, ...trips].map((id) => accountDir(id)),
    );
    for (const s of spawns) assert.deepEqual(resumeOf(s), ["--resume", CONV]);
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
    assert.equal(c.session().claudeSessionId, CONV);
    await stream.stopStream(c.sessionId);
  });
  const reached = path.join(
    projectsDirOf(accountDir(ACCOUNT_B), env.root),
    `${CONV}.jsonl`,
  );
  assert.equal(fs.readFileSync(reached, "utf8"), `${transcript}\n`);
});

void test("a change while a subagent is open is queued, the child runs until the subagent ends, and the move runs at the turn end", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-subagent-open", [
      [
        { type: "subagent", open: true },
        { type: "wait", ms: 600 },
        { type: "subagent_done" },
      ],
    ]);
    const marks = () =>
      c
        .entries()
        .filter((e) => e.subagent !== undefined)
        .map((e) => e.subagent);
    await c.send("go");
    await waitFor(
      () => Promise.resolve(marks().length === 1),
      5_000,
      "subagent open",
    );
    assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "queued");
    assert.deepEqual(marks(), ["open"]);
    assert.equal(c.alive(), true);
    assert.equal(c.session().claudeAccountId, ACCOUNT_A);
    await c.turnEnd();
    assert.deepEqual(marks(), ["open", "done"]);
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
    c.script([[{ type: "text", text: "after" }]]);
    await c.send("next");
    await c.idle();
    const last = c.spawns().at(-1)!;
    assert.equal(last.configDir, accountDir(ACCOUNT_B));
    assert.deepEqual(resumeOf(last), ["--resume", CONV]);
    await stream.stopStream(c.sessionId);
  });
});

void test("a queued chat change survives a store reload and the sweep runs it after the turn", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-reload", [[{ type: "wait", ms: 400 }]]);
    await c.send("go");
    assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "queued");
    await store.load();
    assert.equal(c.session().pendingClaudeAccountId, ACCOUNT_B);
    await c.idle();
    await sweepPendingMoves();
    assert.deepEqual(
      [c.session().claudeAccountId, c.session().pendingClaudeAccountId],
      [ACCOUNT_B, undefined],
    );
    await stream.stopStream(c.sessionId);
  });
});

void test("removing the target of a queued chat change drops it with the named event and leaves the chat on its account", async () => {
  const target = "88888888-8888-4888-8888-888888888888";
  await upsertAccount({
    id: target,
    email: "target@example.com",
    orgId: "org",
    orgName: "Org",
    subscriptionType: "max",
    createdAt: "2026-10-01T00:00:00.000Z",
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  fs.mkdirSync(accountDir(target), { recursive: true });
  const name = (await registryDisplayNames()).get(target);
  await withRealStream(async () => {
    const c = await liveChat("stream-target-gone", [
      [{ type: "wait", ms: 400 }],
    ]);
    await c.send("go");
    assert.equal(await moveOrQueue(c.cardId, target), "queued");
    assert.deepEqual(await removeAccountAndLogout(target), { ok: true });
    assert.equal(c.session().pendingClaudeAccountId, undefined);
    const dropped = store
      .listEvents(DEFAULT_BOARD_KEY, c.cardId, 50)
      .filter((e) => (e.type as string) === "account_change_dropped")
      .map((e) => e.reason);
    assert.deepEqual(dropped, [
      `Queued account change to ${name} dropped: the account was removed.`,
    ]);
    await c.idle();
    await applyHookEvent(c.cardId, c.sessionId, { hook_event_name: "Stop" });
    assert.equal(c.session().claudeAccountId, ACCOUNT_A);
    assert.equal(c.alive(), true);
    await stream.stopStream(c.sessionId);
  });
});

void test("a message sent with a change on an idle chat is delivered once, and the chat ends on the new account", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-race", [
      [{ type: "text", text: "a" }],
      [{ type: "wait", ms: 400 }],
    ]);
    await c.send("one");
    await c.idle();
    const [outcome] = await Promise.all([
      moveOrQueue(c.cardId, ACCOUNT_B),
      c.send("racing message"),
    ]);
    assert.ok(outcome === "moved" || outcome === "queued", outcome);
    await c.idle();
    if (outcome === "queued") await c.turnEnd();
    assert.equal(c.session().claudeAccountId, ACCOUNT_B);
    const entries = c.entries();
    const at = entries.flatMap((e, i) =>
      typeof e.stdin === "string" && e.stdin.includes("racing message")
        ? [i]
        : [],
    );
    assert.equal(at.length, 1);
    const child = entries
      .slice(0, at[0])
      .filter((e) => Array.isArray(e.argv))
      .at(-1);
    assert.equal(
      child?.configDir,
      accountDir(outcome === "moved" ? ACCOUNT_B : ACCOUNT_A),
    );
    c.script([[{ type: "text", text: "after" }]]);
    await c.send("next");
    await c.idle();
    const last = c.spawns().at(-1)!;
    assert.equal(last.configDir, accountDir(ACCOUNT_B));
    assert.deepEqual(resumeOf(last), ["--resume", CONV]);
    await stream.stopStream(c.sessionId);
  });
});

void test("two changes in one turn end on the last one, with one queued target", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-two", [[{ type: "wait", ms: 400 }]]);
    await c.send("go");
    assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "queued");
    assert.equal(await moveOrQueue(c.cardId, "default"), "queued");
    assert.equal(c.session().pendingClaudeAccountId, "default");
    await c.turnEnd();
    assert.equal(c.session().claudeAccountId, "default");
    c.script([[{ type: "text", text: "after" }]]);
    await c.send("next");
    await c.idle();
    assert.deepEqual(
      c.spawns().map((s) => s.configDir),
      [accountDir(ACCOUNT_A), null],
    );
    await stream.stopStream(c.sessionId);
  });
});

void test("a move to an account whose model list lacks the chosen model drops it to the default and notes it", async () => {
  await withRealStream(async () => {
    const onB = await liveChat("models-b", [[{ type: "text", text: "a" }]]);
    assert.equal(await moveOrQueue(onB.cardId, ACCOUNT_B), "moved");
    await onB.send("learn the list of B");
    await onB.idle();
    await stream.stopStream(onB.sessionId);

    const c = await liveChat("models-a", [[{ type: "text", text: "a" }]]);
    await store.setSessionModelChoice(c.cardId, c.sessionId, {
      model: HAIKU.value,
      effort: "low",
    });
    await c.send("one");
    await c.idle();
    assert.deepEqual(sessionModelState(store.getCard(c.cardId)!).options, [
      HAIKU,
      OPUS,
    ]);
    assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "moved");
    const nameB = (await registryDisplayNames()).get(ACCOUNT_B);
    const state = sessionModelState(store.getCard(c.cardId)!);
    assert.equal(
      state.note,
      `Haiku 5.5 is not on ${nameB}. This session uses the default model of the account.`,
    );
    assert.deepEqual([state.options, state.source], [[OPUS], "cli"]);
    assert.deepEqual(c.session().modelChoice, {
      model: undefined,
      effort: "low",
    });
    await c.send("two");
    await c.idle();
    const last = c.spawns().at(-1)!;
    assert.equal(last.argv.includes(HAIKU.value), false);
    assert.deepEqual(
      last.argv.slice(
        last.argv.indexOf("--effort"),
        last.argv.indexOf("--effort") + 2,
      ),
      ["--effort", "low"],
    );
    await stream.stopStream(c.sessionId);
  });
});

void test("a header switch moves an idle chat session and queues one mid-turn", async () => {
  const idle = await chatCard("header-idle", "idle");
  const running = await chatCard("header-running", "working");
  busy.add(running.ref.sessionId);
  const mine = (refs: { sessionId: string }[]) =>
    refs
      .map((r) => r.sessionId)
      .filter((id) => [idle.ref.sessionId, running.ref.sessionId].includes(id));
  const result = await applyAccountChoice("all", ACCOUNT_B);
  assert.deepEqual(
    [mine(result.moved), mine(result.queued)],
    [[idle.ref.sessionId], [running.ref.sessionId]],
  );
  assert.equal(idle.session().claudeAccountId, ACCOUNT_B);
  assert.equal(running.session().pendingClaudeAccountId, ACCOUNT_B);
});

void test("a header switch on an idle chat whose card lock is held by another move runs once the lock frees, with no sweep and no hook", async () => {
  const idle = await chatCard("header-lock-held", "idle");
  busy.add(idle.ref.sessionId);
  let release!: () => void;
  const held = withCardLock(
    idle.ref.cardId,
    () => new Promise<void>((resolve) => (release = resolve)),
  );
  const result = await applyAccountChoice("all", ACCOUNT_B);
  assert.ok(result.queued.some((r) => r.sessionId === idle.ref.sessionId));
  busy.clear();
  release();
  await held;
  await waitFor(
    () => Promise.resolve(idle.session().pendingClaudeAccountId === undefined),
    3_000,
    "the queued move to run",
  );
  assert.equal(idle.session().claudeAccountId, ACCOUNT_B);
});

void test("a header switch leaves the stopped chat session of a Done card alone and still moves one on an open card", async () => {
  const finished = await chatCard("header-done", "idle");
  const open = await chatCard("header-open", "idle");
  await store.moveCardManual(finished.ref.cardId, "done");
  assert.equal(store.getCard(finished.ref.cardId)?.column, "done");
  const result = await applyAccountChoice("all", ACCOUNT_B);
  const ids = [...result.moved, ...result.queued, ...result.skipped].map(
    (r) => r.sessionId,
  );
  assert.equal(ids.includes(finished.ref.sessionId), false);
  assert.equal(finished.session().claudeAccountId, ACCOUNT_A);
  assert.equal(open.session().claudeAccountId, ACCOUNT_B);
});

void test("the switchable count leaves out a Done card session and keeps a stopped chat session on an open card", async () => {
  const finished = await chatCard("count-done", "idle");
  const open = await chatCard("count-open", "idle");
  const before = (await listSwitchableSessions(await listAccountSessions()))
    .length;
  await store.moveCardManual(finished.ref.cardId, "done");
  const after = (await listSwitchableSessions(await listAccountSessions()))
    .length;
  assert.equal(after, before - 1);
  assert.equal(open.session().state, "idle");
});

void test("the account session list holds a chat session with no terminal", async () => {
  const idle = await chatCard("listed", "idle");
  const listed = (await listAccountSessions()).filter(
    (s) => s.sessionId === idle.ref.sessionId,
  );
  assert.deepEqual(
    listed.map((s) => [s.accountId, s.turn]),
    [[ACCOUNT_A, "idle"]],
  );
});

void test("a change queued in a turn runs when the turn ends after its Stop hook, so the next message runs on the new account", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-stop-first", [
      [{ type: "wait", ms: 400 }],
    ]);
    await c.send("go");
    assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "queued");
    await applyHookEvent(c.cardId, c.sessionId, { hook_event_name: "Stop" });
    await c.idle();
    await new Promise((resolve) => setTimeout(resolve, 300));
    c.script([[{ type: "text", text: "after" }]]);
    await c.send("next");
    await c.idle();
    const last = c.spawns().at(-1)!;
    await stream.stopStream(c.sessionId);
    assert.equal(last.configDir, accountDir(ACCOUNT_B));
  });
});

void test("the first launch after a restart runs on the account of a queued change", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-restart", [[{ type: "text", text: "a" }]]);
    await store.setPendingAccount(c.cardId, c.sessionId, ACCOUNT_B);
    await store.load();
    await c.send("first");
    await c.idle();
    const last = c.spawns().at(-1)!;
    await stream.stopStream(c.sessionId);
    assert.equal(last.configDir, accountDir(ACCOUNT_B));
  });
});

for (const delay of [0, 200]) {
  void test(`D-S5 a message accepted between the busy check and the stop of a move is not lost, and the session does not stay working (stop delay ${delay} ms)`, async () => {
    await withRealStream(async () => {
      const c = await liveChat(`stream-gap-${delay}`, [
        [{ type: "text", text: "a" }],
        [{ type: "wait", ms: 400 }],
      ]);
      await c.send("one");
      await c.idle();
      if (delay > 0) {
        streamTools.stop = async (id) => {
          await new Promise((resolve) => setTimeout(resolve, delay));
          await stream.stopStream(id);
        };
      }
      let racing: Promise<boolean> | undefined;
      streamTools.busy = (id) => {
        const now = stream.streamBusy(id);
        if (!now && racing === undefined) {
          racing = Promise.resolve()
            .then(() => c.send("racing message"))
            .then(
              () => true,
              () => false,
            );
        }
        return now;
      };
      assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "moved");
      assert.ok(racing);
      const accepted = await racing;
      await c.idle();
      const { alive, unsent } = stream.streamStatus(c.cardId, c.sessionId);
      await store.setStatusReason(c.cardId, null);
      const { state } = c.session();
      await stream.stopStream(c.sessionId);
      assert.deepEqual(
        {
          lost: accepted === true && !alive && unsent !== "racing message",
          state,
        },
        { lost: false, state: "idle" },
      );
    });
  });
}

void test("a change while the child of a chat starts is queued, and the message that started it is sent", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-launching", [
      [{ type: "text", text: "a" }],
    ]);
    stream.setStreamLauncher(async (...args) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return relaunchStream(...args);
    });
    try {
      const sent = c.send("first").catch((err: Error) => err.message);
      assert.equal(stream.streamLaunching(c.sessionId), true);
      const outcome = await moveOrQueue(c.cardId, ACCOUNT_B);
      assert.deepEqual([await sent, outcome], ["sent", "queued"]);
      await c.idle();
    } finally {
      stream.setStreamLauncher(relaunchStream);
      await stream.stopStream(c.sessionId);
    }
  });
});

void test("the continue prompt after a move keeps the unsent messages of the chat", async () => {
  await withRealStream(async () => {
    const c = await liveChat("stream-unsent", [
      [
        { type: "wait", ms: 300 },
        { type: "rate_limit", status: "rejected" },
        { type: "result", error: true, text: "limit" },
      ],
    ]);
    const unsent = () => stream.streamStatus(c.cardId, c.sessionId).unsent;
    await c.send("go");
    assert.equal(await c.send("held message"), "queued");
    await c.idle();
    assert.equal(unsent(), "held message");
    await waitFor(
      () => Promise.resolve(c.session().state === "usage_limit_wait"),
      5_000,
      "limit state",
    );
    c.script([[{ type: "text", text: "after" }]]);
    assert.equal(await moveOrQueue(c.cardId, ACCOUNT_B), "moved");
    await c.idle();
    const kept = unsent();
    await stream.stopStream(c.sessionId);
    assert.equal(kept, "held message");
  });
});

/** Run `fn` while the chain state marks account B as signed out. */
async function withSignedOutB(fn: () => Promise<void>): Promise<void> {
  await writeChainState({
    ...emptyChainState(),
    accounts: {
      [ACCOUNT_B]: { state: "needs-login", buckets: [], limitedUntil: null },
    },
  });
  try {
    await fn();
  } finally {
    await writeChainState(emptyChainState());
  }
}

void test("a change to a signed-out account is refused and leaves the chat running on its account", async () => {
  await withSignedOutB(async () => {
    const c = await chatCard("signed-out-pick", "idle");
    const outcome = await moveOrQueue(c.ref.cardId, ACCOUNT_B);
    assert.deepEqual(
      [outcome, c.session().claudeAccountId, calls],
      ["account", ACCOUNT_A, []],
    );
  });
});

void test("a queued change to an account that signed out is dropped and leaves the chat running on its account", async () => {
  const c = await chatCard("signed-out-queued", "idle");
  await store.setPendingAccount(c.ref.cardId, c.ref.sessionId, ACCOUNT_B);
  await withSignedOutB(async () => {
    await runPendingMove(c.ref.cardId, c.ref.sessionId);
    assert.deepEqual(
      [c.session().claudeAccountId, c.session().pendingClaudeAccountId, calls],
      [ACCOUNT_A, undefined, []],
    );
  });
});

void test("a change on a chat session whose terminal ended is kept for its next launch", async () => {
  const c = await chatCard("dead-terminal", "idle");
  await store.resumeSession(
    c.ref.cardId,
    { session: "dsp-dead-terminal" },
    c.ref.sessionId,
  );
  fs.writeFileSync(path.join(fake.state, "dead.dsp-dead-terminal"), "");
  await moveOrQueue(c.ref.cardId, ACCOUNT_B);
  const { claudeAccountId, pendingClaudeAccountId } = c.session();
  assert.equal(pendingClaudeAccountId ?? claudeAccountId, ACCOUNT_B);
});

void test("a removed account leaves the running chat alone, and the next start fails with the removed account copy", async () => {
  const gone = "77777777-7777-4777-8777-777777777777";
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
  await withRealStream(async () => {
    const c = await liveChat("stream-removed", [[{ type: "wait", ms: 400 }]]);
    await store.setSessionAccount(c.cardId, c.sessionId, gone);
    await c.send("go");
    assert.deepEqual(await removeAccount(gone), { ok: true });
    assert.equal(c.alive(), true);
    await c.idle();
    assert.equal(c.alive(), true);
    assert.equal(c.session().claudeAccountId, gone);
    await stream.stopStream(c.sessionId);
    await assert.rejects(
      c.send("again"),
      (err: Error) =>
        err.message ===
        "The account of this session was removed from Dispatch. Pick another account in the composer.",
    );
  });
});

const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");

void test("a limited stream card that a failover moves and continues stays in In progress", async () => {
  const limited = await chatCard("rule-moved", "usage_limit_wait");
  assert.equal(columnOf(limited.ref.cardId), "in_progress", "setup");
  await applyAutomaticMove(
    ACCOUNT_A,
    ACCOUNT_B,
    (r) => r.cardId === limited.ref.cardId,
  );
  assert.ok(calls.includes(`send ${limited.ref.sessionId} Continue.`));
  assertRule(limited.ref.cardId, true);
});

void test("a limited stream card that gets the continue prompt after the reset stays in In progress", async () => {
  const limited = await chatCard("rule-reset", "usage_limit_wait");
  assert.equal(columnOf(limited.ref.cardId), "in_progress", "setup");
  await continueStreamsAtLimit(ACCOUNT_A);
  assert.ok(calls.includes(`send ${limited.ref.sessionId} Continue.`));
  assertRule(limited.ref.cardId, true);
});

void test(
  "a limited stream card that the failover skips as pinned leaves In progress",
  { todo: "a skipped move of a limited stream card writes no column" },
  async () => {
    const pinned = await chatCard("rule-pinned", "usage_limit_wait");
    assert.equal(columnOf(pinned.ref.cardId), "in_progress", "setup");
    await store.setAccountPinned(pinned.ref.cardId, pinned.ref.sessionId, true);
    const result = await applyAutomaticMove(
      ACCOUNT_A,
      ACCOUNT_B,
      (r) => r.cardId === pinned.ref.cardId,
    );
    assert.deepEqual(result.skipped, [{ ...pinned.ref, reason: "pinned" }]);
    await continueStreamsAtLimit(ACCOUNT_B);
    assert.ok(!calls.some((c) => c.includes(pinned.ref.sessionId)));
    assertRule(pinned.ref.cardId, false);
  },
);
