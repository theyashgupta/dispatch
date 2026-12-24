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
const { prepareCardStart, startCardFromDialog, startSession } =
  await import("./start-session.js");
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

async function parkedCard(conversation?: string) {
  const { id, identifier } = await store.createLocalCard(
    DEFAULT_BOARD_KEY,
    "Parked terminal",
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
  if (conversation) await store.setClaudeSessionId(id, sessionId, conversation);
  await store.moveCardManual(id, "todo");
  assert.ok(await store.setSessionStateIfSession(id, sessionId, "released"));
  await store.markSessionLost(id, sessionId);
  const active = () =>
    store.getCard(id)?.sessions?.find((s) => s.id === sessionId);
  assert.equal(active()?.state, "released");
  assert.equal(active()?.claudeSessionId, conversation);
  assert.equal(store.getCard(id)?.claudeSessionId, conversation);
  assert.equal(active()?.tmuxSession, undefined);
  return { id, sessionId, fields, active };
}

type Pane = "shell" | "agent" | "failed" | "gone";
type Probe = "has-session" | "display-message" | "ps";

async function withParkedCard(
  conversation: string | undefined,
  pane: Pane,
  expected: Probe[],
  check: (card: Awaited<ReturnType<typeof parkedCard>>) => Promise<void>,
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
    const card = await parkedCard(conversation);
    const target = "=" + card.fields.tmuxSession;
    const calls = {
      "has-session": ["tmux", ...TMUX_SERVER_ARGS, "has-session", "-t", target],
      "display-message": [
        "tmux",
        ...TMUX_SERVER_ARGS,
        "display-message",
        "-p",
        "-t",
        target + ":",
        "#{pane_pid}",
      ],
      ps: ["ps", "-o", "pgid=,tpgid=", "-p", "42"],
    };
    fs.writeFileSync(log, "");
    function script(command: "tmux" | "ps", probes: Probe[]) {
      const responses = {
        "has-session": pane === "gone" ? "exit 1" : "exit 0",
        "display-message": pane === "failed" ? "exit 1" : "echo 42",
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
    fs.writeFileSync(tmux, script("tmux", ["has-session", "display-message"]));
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
