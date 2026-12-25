import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Config } from "../../../shared/types.js";

const env = isolateEnv();
fs.writeFileSync(path.join(env.binDir, "tmux"), "#!/bin/sh\nexit 1\n", {
  mode: 0o755,
});
const { store } = await import("../../store/board.store.js");
const {
  commitCardStart,
  prepareCardStart,
  sessionStarter,
  startCardFromDialog,
  startSession,
} = await import("./start-session.js");
const { withCardLock } = await import("./card-lock.js");
const { startUnblockedCards } = await import("./blocked-start.js");
const { withSessionExit } = await import("./floor-release.js");
const { TMUX_SERVER_ARGS } = await import("../../shared/tmux/index.js");
const { streamTools } = await import("./steps.js");
const { memoryWaitTools } = await import("./memory-wait.js");
const { setHooksRuntime, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
const { assertRule, columnOf } =
  await import("../../test-support/in-progress-rule.js");

setOrchestrationConfig({ linearApiKey: "", claudeArgs: "" });
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });
memoryWaitTools.check = () => ({ ok: true });
streamTools.stop = () => Promise.resolve();
await store.load();
after(() => env.cleanup());

const config = { workspaceRoot: env.root } as Config;

async function lostCard(title: string, runtime: "tmux" | "stream") {
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: runtime,
  });
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  await store.setCardWorkspace(id, { folder: "", repos: [] });
  await store.completeStart(id, undefined, {
    workspacePath: path.join(env.root, title),
    tmuxSession: runtime === "tmux" ? `dsp-${title}` : undefined,
    branch: title,
  });
  const sessionId = store.getCard(id)!.activeSessionId!;
  if (runtime === "stream")
    await store.setSessionRuntime(id, sessionId, "stream");
  assert.equal(columnOf(id), "in_progress", "setup");
  await store.markSessionLost(id, sessionId);
  assert.equal(store.getCard(id)?.sessionLost, true, "setup");
  return id;
}

for (const runtime of ["tmux", "stream"] as const) {
  void test(`a failed restart of a lost ${runtime} card takes the card out of In progress`, async () => {
    streamTools.start = () => Promise.reject(new Error("spawn failed"));
    const id = await lostCard(`restart-${runtime}`, runtime);
    await startSession(id, "", config);
    const card = store.getCard(id);
    assert.ok(card?.startError, "setup: the restart failed");
    assert.equal(card.sessionLost, true, "setup: no session runs");
    assert.equal(store.isStarting(id), false);
    assertRule(id, false);
  });
}

for (const state of ["idle", "working"] as const) {
  void test(
    "reattaching a live terminal respects the " + state + " session",
    async () => {
      const id = await lostCard("attach-" + state, "tmux");
      const sessionId = store.getCard(id)!.activeSessionId!;
      await store.setSessionStateIfSession(id, sessionId, state);
      await store.moveCardManual(id, "needs_input");
      const tmux = path.join(env.binDir, "tmux");
      fs.writeFileSync(tmux, "#!/bin/sh\nexit 0\n");
      try {
        await startSession(id, "", config);
      } finally {
        fs.writeFileSync(tmux, "#!/bin/sh\nexit 1\n");
      }
      assert.equal(columnOf(id), "needs_input");
      assert.equal(store.getCard(id)?.statusReason, "Attached, no turn runs");
      if (state === "idle") {
        assert.deepEqual(
          store.listEvents(DEFAULT_BOARD_KEY, id, 2).map((e) => e.type),
          ["status_needs_input", "session_start"],
        );
      }
    },
  );
}

void test("a failed restart records its reason in the move history", async () => {
  const id = await lostCard("reason", "stream");
  streamTools.start = () => Promise.reject(new Error("spawn failed"));
  await startSession(id, "", config);
  const card = store.getCard(id)!;
  assert.ok(card.startError);
  assert.equal(card.statusReason, "Start failed: " + card.startError.stderr);
  assert.equal(
    store.listEvents(DEFAULT_BOARD_KEY, id, 1)[0]?.reason,
    card.statusReason,
  );
});

void test("a stalled renewal shows the recovery sentence on a failed card start", async (t) => {
  const { ConflictError } = await import("../../shared/errors/index.js");
  const { RENEWAL_STUCK_CODE, RENEWAL_STUCK_MESSAGE } =
    await import("../../../shared/account-chain.js");
  const id = await lostCard("renewal-start", "stream");
  t.mock.method(streamTools, "start", () =>
    Promise.reject(new ConflictError(RENEWAL_STUCK_CODE)),
  );
  await startSession(id, "", config);
  assert.equal(store.getCard(id)?.startError?.stderr, RENEWAL_STUCK_MESSAGE);
  assert.equal(
    store.getCard(id)?.statusReason,
    "Start failed: " + RENEWAL_STUCK_MESSAGE,
  );
});

const saved = "12345678-1234-4234-8234-123456789abc";
const noConversation = "This session is parked. Start another session.";
const input = { extraDirection: "" };

async function terminalCard() {
  const { id, identifier } = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "Terminal",
    "",
  );
  const branch = identifier + "-2";
  const fields = {
    workspacePath: path.join(env.root, identifier),
    branch,
    tmuxSession: "dsp-" + branch,
  };
  await store.setCardWorkspace(id, {
    folder: env.root,
    repos: [{ path: env.root, base: "main" }],
  });
  await store.completeStart(id, undefined, fields);
  const sessionId = store.getCard(id)?.activeSessionId;
  assert.ok(sessionId);
  const active = () =>
    store.getCard(id)?.sessions?.find((s) => s.id === sessionId);
  return { id, sessionId, fields, active };
}

async function parkedCard(conversation?: string) {
  const { id, sessionId, fields, active } = await terminalCard();
  if (conversation) await store.setClaudeSessionId(id, sessionId, conversation);
  await store.moveCardManual(id, "todo");
  assert.ok(await store.setSessionStateIfSession(id, sessionId, "released"));
  await store.markSessionLost(id, sessionId);
  assert.equal(active()?.state, "released");
  assert.equal(active()?.claudeSessionId, conversation);
  assert.equal(store.getCard(id)?.claudeSessionId, conversation);
  assert.equal(active()?.tmuxSession, undefined);
  return { id, sessionId, fields, active };
}

async function liveCard() {
  const card = await terminalCard();
  await store.mintHookChannel(card.id, "test-token", card.sessionId);
  await store.moveCardManual(card.id, "todo");
  assert.equal(columnOf(card.id), "todo");
  assert.equal(card.active()?.tmuxSession, card.fields.tmuxSession);
  assert.notEqual(card.active()?.state, "released");
  return card;
}

type Pane = "shell" | "split" | "agent" | "failed" | "gone" | "unmarked";
type Probe =
  | "has-session"
  | "show-environment"
  | "display-message"
  | "list-panes"
  | "ps"
  | "ps-tree";
type TerminalCard = Awaited<ReturnType<typeof terminalCard>>;

async function withParkedCard(
  conversation: string | undefined,
  pane: Pane,
  expected: Probe[],
  check: (card: TerminalCard) => Promise<void>,
) {
  await withTerminal(() => parkedCard(conversation), pane, expected, check);
}

async function withTerminal(
  setup: () => Promise<TerminalCard>,
  pane: Pane,
  expected: Probe[],
  check: (card: TerminalCard) => Promise<void>,
) {
  const board = store.getBoard(DEFAULT_BOARD_KEY);
  assert.ok(board);
  const policy = board.policy;
  const tmux = path.join(env.binDir, "tmux");
  const ps = path.join(env.binDir, "ps");
  const log = path.join(env.root, "parked-probes");
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...policy,
    sessionRuntime: "tmux",
  });
  try {
    const card = await setup();
    const target = "=" + card.fields.tmuxSession;
    const calls = {
      "has-session": ["tmux", ...TMUX_SERVER_ARGS, "has-session", "-t", target],
      "show-environment": [
        "tmux",
        ...TMUX_SERVER_ARGS,
        "show-environment",
        "-t",
        target,
        "DISPATCH_SHELL_SESSION",
      ],
      "display-message": [
        "tmux",
        ...TMUX_SERVER_ARGS,
        "display-message",
        "-p",
        "-t",
        target + ":",
        "#{pane_pid}",
      ],
      "list-panes": [
        "tmux",
        ...TMUX_SERVER_ARGS,
        "list-panes",
        "-a",
        "-F",
        "#{session_name} #{pane_pid}",
      ],
      ps: ["ps", "-o", "pgid=,tpgid=", "-p", "42"],
      "ps-tree": ["ps", "-axo", "pid=,ppid=,command="],
    };
    fs.writeFileSync(log, "");
    function script(command: "tmux" | "ps", probes: Probe[]) {
      const session = card.fields.tmuxSession;
      const responses = {
        "has-session": pane === "gone" ? "exit 1" : "exit 0",
        "show-environment":
          pane === "unmarked" ? "exit 1" : "echo DISPATCH_SHELL_SESSION=1",
        "display-message": pane === "failed" ? "exit 1" : "echo 42",
        "list-panes":
          pane === "split"
            ? `echo '${session} 42'; echo '${session} 43'`
            : `echo '${session} 42'`,
        "ps-tree": "exit 2",
        ps: pane === "agent" ? "echo '42 43'" : "echo '42 42'",
      };
      const cases = probes.map((probe) => {
        const args = calls[probe].slice(1);
        return `'${args.length} ${args.join(" ")}') ${responses[probe]} ;;`;
      });
      return `#!/bin/sh
printf '%s\n' "${command} $# $*" >> "\${0%/*}/../parked-probes"
case "$# $*" in
${cases.join("\n")}
*) exit 2 ;;
esac
`;
    }
    fs.writeFileSync(
      tmux,
      script("tmux", [
        "has-session",
        "show-environment",
        "display-message",
        "list-panes",
      ]),
    );
    fs.writeFileSync(ps, script("ps", ["ps"]), { mode: 0o755 });
    await check(card);
    assert.deepEqual(
      fs.readFileSync(log, "utf8").split("\n").filter(Boolean),
      expected.map((probe) => {
        const call = calls[probe];
        return `${call[0]} ${call.length - 1} ${call.slice(1).join(" ")}`;
      }),
    );
  } finally {
    fs.writeFileSync(tmux, "#!/bin/sh\nexit 1\n");
    fs.rmSync(ps, { force: true });
    await store.setBoardPolicy(DEFAULT_BOARD_KEY, policy);
  }
}

for (const [conversation, message] of [
  [saved, "This session is parked. Resume it or start another session."],
  [undefined, noConversation],
] as const) {
  void test(`a parked shell refuses Start with “${message}”`, async () => {
    await withParkedCard(
      conversation,
      "shell",
      ["has-session", "display-message", "ps"],
      async ({ id }) => {
        await assert.rejects(startCardFromDialog(id, input), {
          status: 409,
          message,
        });
      },
    );
  });
}

void test("Start refuses a parked session while its agent exits", async () => {
  await withParkedCard(
    saved,
    "agent",
    ["has-session"],
    async ({ id, sessionId }) => {
      await withSessionExit(sessionId, async () => {
        await assert.rejects(startCardFromDialog(id, input), {
          status: 409,
          message:
            "This session is parked. Resume it or start another session.",
        });
      });
    },
  );
});

for (const mode of ["agent", "failed"] as const) {
  void test(`Start attaches when the pane probe reports ${mode}`, async () => {
    await withParkedCard(
      saved,
      mode,
      mode === "agent"
        ? ["has-session", "display-message", "ps", "has-session"]
        : ["has-session", "display-message", "has-session"],
      async ({ id, active, fields }) => {
        const config = await prepareCardStart(id, input);
        await startSession(id, "", config);
        assert.equal(active()?.tmuxSession, fields.tmuxSession);
        assert.equal(active()?.state, "released");
        assert.equal(store.getCard(id)?.startError, null);
      },
    );
  });
}

void test("another session skips the parked terminal probe", async () => {
  await withParkedCard(undefined, "shell", [], async ({ id }) => {
    await prepareCardStart(id, { ...input, newSession: true });
  });
});

void test("a missing parked terminal allows Start", async () => {
  await withParkedCard(undefined, "gone", ["has-session"], async ({ id }) => {
    await prepareCardStart(id, input);
  });
});

void test("a released stream session skips the terminal probe", async () => {
  await withParkedCard(undefined, "shell", [], async ({ id, sessionId }) => {
    await store.setSessionRuntime(id, sessionId, "stream");
    await prepareCardStart(id, input);
  });
});

void test("completeStart preserves a working session", async () => {
  await withParkedCard(
    undefined,
    "shell",
    [],
    async ({ id, sessionId, active, fields }) => {
      assert.ok(await store.setSessionStateIfSession(id, sessionId, "working"));
      await store.completeStart(id, sessionId, fields);
      assert.equal(active()?.state, "working");
    },
  );
});

void test("completeStart clears release on the launched session", async () => {
  await withParkedCard(saved, "shell", [], async ({ id, active, fields }) => {
    await store.completeStart(id, undefined, fields);
    assert.equal(active()?.state, "idle");
    assert.equal(active()?.claudeSessionId, saved);
  });
});

void test("attaching keeps the session released", async () => {
  await withParkedCard(
    undefined,
    "shell",
    [],
    async ({ id, sessionId, active, fields }) => {
      await store.attachExistingSession(id, sessionId, fields);
      assert.equal(active()?.state, "released");
    },
  );
});

void test("an unblocked parked shell records one start error", async (t) => {
  await withParkedCard(
    undefined,
    "shell",
    ["has-session", "display-message", "ps"],
    async ({ id }) => {
      const blocker = await store.createLocalCard(
        DEFAULT_BOARD_KEY,
        "Blocker",
        "",
      );
      await store.setBlockedBy(id, [blocker.id]);
      await store.moveCardManual(blocker.id, "done");
      const writes = t.mock.method(store, "setStartError");
      await startUnblockedCards(DEFAULT_BOARD_KEY);
      assert.equal(store.getCard(id)?.startError?.stderr, noConversation);
      assert.equal(store.getCard(id)?.startError?.newSession, true);
      await startUnblockedCards(DEFAULT_BOARD_KEY);
      assert.equal(writes.mock.callCount(), 1);
    },
  );
});

async function chatCard() {
  const card = await liveCard();
  await store.setSessionRuntime(card.id, card.sessionId, "stream");
  await store.detachSessionTerminal(card.id, card.sessionId);
  return card;
}

const shellProbes: Probe[] = ["show-environment", "display-message", "ps"];
const promptProbes: Probe[] = [...shellProbes, "list-panes"];
const shellMessage =
  "No agent runs in this terminal. Use Run Claude, or start another session.";
const chatMessage =
  "This card already has a chat session. Send a message in the Chat tab to continue it.";
const accountInput = { ...input, accountId: "chosen" };

for (const [name, setup, request, label, message] of [
  ["a shell", liveCard, input, undefined, shellMessage],
  ["a shell with an account", liveCard, accountInput, undefined, shellMessage],
  [
    "a Codex shell",
    liveCard,
    input,
    "Codex",
    "No agent runs in this terminal. Use Run Codex, or start another session.",
  ],
  ["a chat", chatCard, input, undefined, chatMessage],
  [
    "a chat with an account",
    chatCard,
    accountInput,
    undefined,
    "session-running",
  ],
] as const) {
  void test(`Start refuses ${name} without changing the card`, async (t) => {
    const start = t.mock.method(sessionStarter, "start", () =>
      Promise.resolve(),
    );
    const probes: Probe[] =
      setup === liveCard ? [...promptProbes, "display-message", "ps-tree"] : [];
    await withTerminal(setup, "shell", probes, async ({ id, sessionId }) => {
      if (label) await store.setSessionLaunchVersion(id, sessionId, "1", label);
      const events = () => store.listEvents(DEFAULT_BOARD_KEY, id, -1);
      const before = structuredClone(store.getCard(id));
      const history = structuredClone(events());
      await assert.rejects(startCardFromDialog(id, request), {
        status: 409,
        message,
      });
      assert.deepEqual(store.getCard(id), before);
      assert.deepEqual(events(), history);
      assert.equal(start.mock.callCount(), 0);
    });
  });
}

for (const [pane, probes] of [
  ["agent", shellProbes],
  ["split", promptProbes],
  ["unmarked", ["show-environment"]],
  ["failed", ["show-environment", "display-message"]],
] as const) {
  void test(`Start allows a terminal when the pane is ${pane}`, async () => {
    await withTerminal(liveCard, pane, [...probes], async ({ id }) => {
      await prepareCardStart(id, input);
    });
  });
}

for (const [name, setup] of [
  ["shell", liveCard],
  ["chat", chatCard],
] as const) {
  void test(`another session skips the active ${name}`, async () => {
    await withTerminal(setup, "shell", [], async ({ id }) => {
      await prepareCardStart(id, { ...input, newSession: true });
    });
  });
}

for (const state of ["lost", "stopped"] as const) {
  void test(`Start allows a ${state} chat`, async () => {
    await withTerminal(chatCard, "shell", [], async ({ id, sessionId }) => {
      if (state === "lost") {
        await store.markSessionLost(id, sessionId);
        assert.equal(store.getCard(id)?.sessionLost, true);
      } else {
        assert.ok(await store.setSessionStateIfSession(id, sessionId, state));
        assert.equal(store.getCard(id)?.sessionLost, false);
      }
      await prepareCardStart(id, input);
    });
  });
}

void test("Start skips the shell probe under the card lock", async () => {
  await withTerminal(liveCard, "shell", [], async ({ id }) => {
    const result = await withCardLock(id, () => prepareCardStart(id, input));
    assert.notEqual(result, "busy");
  });
});

void test("Start allows a shell locked during the probes", async () => {
  await withTerminal(liveCard, "shell", promptProbes, async ({ id }) => {
    const pending = prepareCardStart(id, input);
    const result = await withCardLock(id, () => pending);
    assert.notEqual(result, "busy");
  });
});

void test("a limited Claude chain and ready Codex leave a new card on Claude", async (t) => {
  const { emptyChainState, writeChainState } =
    await import("./account-chain-state.js");
  const { startAccountChain, limitMoveCandidates } =
    await import("./account-chain.js");
  const { lookupProvider } = await import("../../modules/providers/index.js");
  const state = emptyChainState();
  state.accounts.default = {
    state: "limited",
    limitedUntil: null,
    buckets: [],
  };
  await writeChainState(state);
  const stop = await startAccountChain({ scanMs: 0 });
  t.after(stop);
  const provider = lookupProvider("codex");
  const probe = t.mock.method(provider, "detect", () =>
    Promise.resolve({ state: "ready", version: null, tested: true }),
  );
  t.mock.method(provider.account, "usage", () =>
    Promise.resolve({ atLimit: false, ordinaryUsageAllowed: true }),
  );
  const start = t.mock.method(sessionStarter, "start", () => Promise.resolve());
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, "Start", "");
  await store.setCardWorkspace(id, { folder: env.root, repos: [] });
  assert.deepEqual(await limitMoveCandidates(), [
    { id: "default", ...state.accounts.default },
  ]);
  await startCardFromDialog(id, input);
  assert.equal(start.mock.callCount(), 1);
  assert.equal(start.mock.calls[0].arguments[3]?.provider, undefined);
  assert.equal(probe.mock.callCount(), 0);
});

for (const [from, to] of [
  ["claude", "codex"],
  ["codex", "claude"],
  ["claude", "claude"],
  ["codex", "codex"],
] as const) {
  void test(`Start rechecks the provider for ${from} to ${to}`, async (t) => {
    const id = await lostCard("switch", "stream");
    const primary = store.getCard(id)?.activeSessionId;
    assert.ok(primary);
    const sibling = await store.reserveNewSession(id, id);
    assert.ok(sibling);
    const other = sibling.sessionId;
    if (from === "codex" || to === "codex") {
      await store.prepareCodexSession(id, primary);
      await store.setClaudeSessionId(id, primary, saved);
      await store.setSessionStateIfSession(id, primary, "stopped");
    }
    if (from === "claude" && to === "codex")
      await store.switchActiveSession(id, other);
    if (from === "codex" && to === "codex")
      await store.setStartError(id, {
        provider: "codex",
        sessionId: other,
        step: "interrupted",
        stderr: "Interrupted",
      });
    const target = to === "codex" ? primary : other;
    const starter = t.mock.method(sessionStarter, "start");
    const warnings: string[] = [];
    t.mock.method(console, "warn", (_prefix: unknown, error: unknown) => {
      if (error instanceof Error) warnings.push(error.message);
    });
    const launch = t.mock.method(memoryWaitTools, "check", () => {
      throw new Error("Stop before launch");
    });
    await commitCardStart(
      id,
      config,
      { ...input, provider: from === "claude" ? "claude" : undefined },
      () => store.switchActiveSession(id, target),
    );
    await starter.mock.calls[0].result;
    assert.equal(store.getCard(id)?.activeSessionId, target);
    assert.equal(store.isStarting(id), false);
    assert.equal(launch.mock.callCount(), from === to ? 1 : 0);
    if (from !== to) assert.match(warnings.join(" "), /different provider/i);
  });
}
