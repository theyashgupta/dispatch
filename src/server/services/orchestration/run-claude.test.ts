import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  isolateTmuxEnv,
  readArgv,
  waitFor,
  writeFakeRepl,
} from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import type { Config } from "../../../shared/types.js";

const env = await isolateTmuxEnv();
const tmux = await import("../../shared/tmux/index.js");
const { store } = await import("../../store/board.store.js");
const { launchClaude } = await import("./steps.js");
const { runClaude } = await import("./run-claude.js");
const { recordTurnEvent, recordedTurnState, turnKnownEnded } =
  await import("./session-turn.js");
const { setHooksRuntime, setOrchestrationConfig } =
  await import("../../shared/config/index.js");
setHooksRuntime({ capable: true, port: 1, statusChannel: "auto" });

void test(
  "runClaude relaunches only into a pane at its shell prompt, resumes a recorded id or starts fresh, and never mints a token",
  { skip: !env.canRunRealTmux },
  async () => {
    const argvFile = path.join(env.root, "claude-argv.txt");
    writeFakeRepl(env, argvFile);
    await store.load();
    const card = await store.createLocalCard(
      DEFAULT_BOARD_KEY,
      "run claude",
      "",
    );
    const tmuxSession = `dsp-runtest-${process.pid}`;
    const target = `=${tmuxSession}:`;
    const cwd = path.join(env.root, "worktree");
    fs.mkdirSync(cwd, { recursive: true });
    const exitClaude = async () => {
      await tmux.sendKeys(target, ["C-c"]);
      await waitFor(() => tmux.paneAtPrompt(target), 5000, "shell prompt");
      fs.rmSync(argvFile, { force: true });
    };
    const typed = async () => {
      await waitFor(
        () => Promise.resolve((readArgv(argvFile) ?? []).some((a) => a !== "")),
        5000,
        "the relaunch line to reach the fake claude",
      );
      return readArgv(argvFile)?.filter((a) => !a.startsWith("/"));
    };

    try {
      await launchClaude({
        cardId: card.id,
        tmuxSession,
        cwd,
        leadingArgs: [],
        account: { id: "default" },
      });
      await store.completeStart(card.id, undefined, {
        workspacePath: cwd,
        tmuxSession,
        branch: "run-claude",
      });
      const tokenBefore = store.getCard(card.id)?.hookToken;
      assert.equal(typeof tokenBefore, "string");
      const firstArgv = readArgv(argvFile);

      assert.equal(
        await runClaude(card.id),
        "program-running",
        "claude is running",
      );
      await new Promise((r) => setTimeout(r, 700));
      assert.deepEqual(readArgv(argvFile), firstArgv, "nothing typed");

      await exitClaude();
      const turnSessionId = store.getCard(card.id)?.activeSessionId as string;
      const waitForRelaunch = () =>
        waitFor(
          () => Promise.resolve(turnKnownEnded(card.id, turnSessionId)),
          5000,
          "Run Claude",
        );
      recordTurnEvent(card.id, turnSessionId, "UserPromptSubmit", undefined);
      assert.equal(recordedTurnState(card.id, turnSessionId), "busy");
      assert.equal(await runClaude(card.id), "launched");
      assert.notEqual(
        recordedTurnState(card.id, turnSessionId),
        "busy",
        "an interrupted turn sends no Stop hook, so the relaunch clears the recorded busy",
      );
      assert.deepEqual(
        await typed(),
        ["--settings", "--dangerously-skip-permissions"],
        "no recorded conversation id: a new conversation, never a guessed --continue",
      );
      assert.equal(
        store.getCard(card.id)?.hookToken,
        tokenBefore,
        "no re-mint",
      );
      assert.deepEqual([...(await tmux.listSessions())], [tmuxSession]);

      await waitForRelaunch();
      await exitClaude();
      await store.setClaudeSessionId(card.id, undefined, "sess-123");
      assert.equal(await runClaude(card.id), "launched");
      assert.deepEqual(await typed(), [
        "--resume",
        "sess-123",
        "--settings",
        "--dangerously-skip-permissions",
      ]);

      await waitForRelaunch();
      await exitClaude();
      const outcomes = await Promise.all([
        runClaude(card.id),
        runClaude(card.id),
        runClaude(card.id),
      ]);
      assert.deepEqual(
        outcomes.filter((o) => o === "launched"),
        ["launched"],
        "overlapping relaunches: exactly one types, the rest are busy",
      );
      assert.deepEqual((await typed())?.slice(0, 2), ["--resume", "sess-123"]);

      await waitForRelaunch();
      await exitClaude();
      await new Promise((r) => setTimeout(r, 2));
      await store.setClaudeSessionId(card.id, undefined, "missing-777");
      assert.equal(store.getCard(card.id)?.claudeSessionId, "missing-777");
      assert.equal(await runClaude(card.id), "launched");
      await waitFor(
        () =>
          Promise.resolve(
            store.getCard(card.id)?.claudeSessionId === "sess-123",
          ),
        10000,
        "a refused --resume id falls back to the previous conversation node",
      );
      const nodes = store
        .getCard(card.id)
        ?.sessions?.find(
          (s) => s.id === store.getCard(card.id)?.activeSessionId,
        )?.claudeSessions;
      assert.deepEqual(
        nodes?.map((n) => [n.id, typeof n.missingAt]),
        [
          ["sess-123", "undefined"],
          ["missing-777", "string"],
        ],
        "the refused node is stamped missing and kept, the sibling untouched",
      );
      await waitFor(
        () => tmux.paneAtPrompt(target),
        5000,
        "prompt after refusal",
      );
      fs.rmSync(argvFile, { force: true });
      assert.equal(await runClaude(card.id), "launched");
      assert.deepEqual(
        await typed(),
        [
          "--resume",
          "sess-123",
          "--settings",
          "--dangerously-skip-permissions",
        ],
        "the click after a refused resume reopens the previous conversation",
      );
      const launched = () =>
        store
          .getCard(card.id)
          ?.sessions?.find(
            (s) => s.id === store.getCard(card.id)?.activeSessionId,
          )?.launchModel;
      assert.deepEqual(launched(), {}, "no flag: the account default");

      await waitForRelaunch();
      await exitClaude();
      setOrchestrationConfig({
        linearApiKey: "",
        claudeArgs: "--model claude-sonnet-5-5 --effort high",
      });
      try {
        assert.equal(await runClaude(card.id), "launched");
        await typed();
      } finally {
        setOrchestrationConfig(null as unknown as Config);
      }
      assert.deepEqual(
        launched(),
        { model: "claude-sonnet-5-5", effort: "high" },
        "the Settings model and effort are recorded at launch",
      );

      await waitForRelaunch();
      await exitClaude();
      await store.setSessionModelChoice(card.id, turnSessionId, {
        model: "sonnet",
        effort: "low",
      });
      assert.equal(await runClaude(card.id), "launched");
      await typed();
      assert.deepEqual(launched(), { model: "sonnet", effort: "low" });
      await waitForRelaunch();
      await exitClaude();
      store.beginStart(card.id);
      try {
        assert.equal(await runClaude(card.id), "busy", "a start in flight");
      } finally {
        store.endStart(card.id);
      }

      const activeSessionId = store.getCard(card.id)?.activeSessionId as string;
      await store.markCardPaused(card.id, activeSessionId, {
        at: "2026-10-13T00:00:00.000Z",
        by: "user",
        sessionId: activeSessionId,
        pids: [],
      });
      try {
        assert.equal(await runClaude(card.id), "busy", "a paused card");
      } finally {
        await store.clearCardPaused(card.id);
      }

      const orphan = await store.createLocalCard(
        DEFAULT_BOARD_KEY,
        "no session",
        "",
      );
      assert.equal(await runClaude(orphan.id), "no-session");
      assert.equal(await runClaude("no-such-card"), "no-session");
      assert.equal(await tmux.hasSession(`=dsp-${orphan.identifier}`), false);

      const dead = await store.createLocalCard(
        DEFAULT_BOARD_KEY,
        "dead session",
        "",
      );
      await store.completeStart(dead.id, undefined, {
        workspacePath: cwd,
        tmuxSession: "dsp-no-such-session",
        branch: "dead",
      });
      assert.equal(await runClaude(dead.id), "no-session");

      const legacyName = `dsp-legacy-${process.pid}`;
      await tmux.newSession(legacyName, cwd, ["sleep", "300"]);
      const legacy = await store.createLocalCard(
        DEFAULT_BOARD_KEY,
        "pre-upgrade session",
        "",
      );
      await store.completeStart(legacy.id, undefined, {
        workspacePath: cwd,
        tmuxSession: legacyName,
        branch: "legacy",
      });
      try {
        assert.equal(
          await runClaude(legacy.id),
          "legacy",
          "a session whose pane root is not a marked login shell is never typed into",
        );
      } finally {
        await tmux.killSession(`=${legacyName}`);
      }

      const stale = await store.createLocalCard(
        DEFAULT_BOARD_KEY,
        "stale account",
        "",
      );
      await store.completeStart(stale.id, undefined, {
        workspacePath: cwd,
        tmuxSession,
        branch: "stale",
        claudeAccountId: "no-such-account",
      });
      assert.equal(await runClaude(stale.id), "account");
      assert.equal(
        readArgv(argvFile),
        null,
        "an unresolved account types nothing",
      );
    } finally {
      await tmux.killSession(`=${tmuxSession}`);
      await env.killServer();
    }
  },
);

void test(
  "runClaude into a session stored released writes the state idle, and a busy refusal leaves it released",
  { skip: !env.canRunRealTmux },
  async () => {
    const argvFile = path.join(env.root, "claude-argv-released.txt");
    writeFakeRepl(env, argvFile);
    await store.load();
    const card = await store.createLocalCard(
      DEFAULT_BOARD_KEY,
      "released run",
      "",
    );
    const tmuxSession = `dsp-released-${process.pid}`;
    const target = `=${tmuxSession}:`;
    const cwd = path.join(env.root, "released-worktree");
    fs.mkdirSync(cwd, { recursive: true });
    try {
      await launchClaude({
        cardId: card.id,
        tmuxSession,
        cwd,
        leadingArgs: [],
        account: { id: "default" },
      });
      await store.completeStart(card.id, undefined, {
        workspacePath: cwd,
        tmuxSession,
        branch: "released-run",
      });
      const sessionId = store.getCard(card.id)!.activeSessionId!;
      const stored = () =>
        store.getCard(card.id)!.sessions!.find((s) => s.id === sessionId)
          ?.state;
      await store.setSessionStateIfSession(card.id, sessionId, "released");

      assert.equal(
        await runClaude(card.id, { wait: true }),
        "program-running",
        "claude is running",
      );
      assert.equal(stored(), "released");
      await tmux.sendKeys(target, ["C-c"]);
      await waitFor(() => tmux.paneAtPrompt(target), 5000, "shell prompt");
      fs.rmSync(argvFile, { force: true });
      assert.equal(await runClaude(card.id, { wait: true }), "resume-failed");
      await assert.rejects(runClaude(card.id), { code: "resume-refused" });
      assert.equal(readArgv(argvFile), null);
      assert.equal(stored(), "released");
      await store.setClaudeSessionId(card.id, sessionId, "saved");
      await store.setSessionStateIfSession(card.id, sessionId, "idle");
      assert.equal(await runClaude(card.id, { wait: true }), "resume-failed");
      assert.equal(readArgv(argvFile), null);
      await store.setSessionStateIfSession(card.id, sessionId, "released");
      assert.equal(await runClaude(card.id), "launched");
      assert.deepEqual(readArgv(argvFile)?.slice(0, 2), ["--resume", "saved"]);
      assert.match(await tmux.capturePane(target), /shortcuts/);
      assert.equal(stored(), "idle");

      await tmux.sendKeys(target, ["C-c"]);
      await waitFor(() => tmux.paneAtPrompt(target), 5000, "shell prompt");
      await store.setSessionStateIfSession(card.id, sessionId, "released");
      const getCard = store.getCard.bind(store);
      const spy = mock.method(
        store,
        "getCard",
        (id: string) => {
          const first = getCard(id)!;
          return {
            ...first,
            sessions: first.sessions!.map((s) => ({
              ...s,
              state: "working" as const,
            })),
          };
        },
        { times: 1 },
      );
      try {
        assert.equal(await runClaude(card.id), "launched");
      } finally {
        spy.mock.restore();
      }
      assert.equal(
        stored(),
        "idle",
        "the state is read live, not from the first read",
      );
    } finally {
      await tmux.killSession(`=${tmuxSession}`);
      await env.killServer();
    }
  },
);

void test.after(() => env.cleanup());
