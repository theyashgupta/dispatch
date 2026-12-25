import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import test, { after, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { DEFAULT_BOARD_KEY } from "../../shared/board-key.js";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../shared/types.js";
import type { StreamExit } from "../modules/providers/index.js";
import { fakeBoardRepository } from "../test-support/fake-board-repository.js";

const root = mkdtempSync(resolve(".test-stream-"));
const previous = {
  HOME: process.env.HOME,
  DISPATCH_DIR: process.env.DISPATCH_DIR,
};
process.env.HOME = root;
process.env.DISPATCH_DIR = root;
after(() => {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

const { store } = await import("../store/board.store.js");
const { setBoardRepository } = await import("../store/board-repository.js");
const moves =
  await import("../services/orchestration/session-account-apply.js");
const stream = await import("../services/orchestration/stream-session.js");
const { getProvider } = await import("../modules/providers/index.js");
const source = "11111111-1111-4111-8111-111111111111";
const target = DEFAULT_CLAUDE_ACCOUNT_ID;
await store.load();

async function limitedTurn(t: TestContext, supervisor = stream) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, t.name, "");
  await store.completeStart(id, undefined, {
    workspacePath: root,
    branch: "limit",
    tmuxSession: undefined,
    claudeAccountId: source,
  });
  const card = () => store.getCard(id)!;
  const sid = card().activeSessionId!;
  await store.setSessionRuntime(id, sid, "stream");
  const session = () => card().sessions!.find((s) => s.id === sid)!;
  let onAccountWrite: (() => void) | undefined;
  let stateWrite: Promise<boolean> | undefined;
  setBoardRepository(
    fakeBoardRepository({
      getCard: store.getCard.bind(store),
      listCards: () => [card()],
      sessionsWithTmux: () => [],
      isStarting: store.isStarting.bind(store),
      beginStart: store.beginStart.bind(store),
      endStart: store.endStart.bind(store),
      resumeSession: store.resumeSession.bind(store),
      setSessionStateIfSession(...args) {
        stateWrite = store.setSessionStateIfSession(...args);
        return stateWrite;
      },
      flipBack: store.flipBack.bind(store),
      clearLastMarker: store.clearLastMarker.bind(store),
      setStatusReason: store.setStatusReason.bind(store),
      applyMarker: store.applyMarker.bind(store),
      getBoard: store.getBoard.bind(store),
      setSessionAccount(...args) {
        const write = store.setSessionAccount(...args);
        onAccountWrite?.();
        return write;
      },
      recordAccountEvent: store.recordAccountEvent.bind(store),
      clearPendingAccountsExcept: store.clearPendingAccountsExcept.bind(store),
      setPendingAccount: store.setPendingAccount.bind(store),
    }),
  );

  let receive!: (line: string) => void;
  let onClose: (() => void) | undefined;
  let sent = 0;
  const adapter = getProvider("claude");
  const spawn: typeof adapter.spawnStream = (_args, _opts, line) => {
    receive = line;
    let exit!: (value: StreamExit) => void;
    const exited = new Promise<StreamExit>((done) => {
      exit = done;
    });
    return {
      exited,
      write(value) {
        const frame = JSON.parse(value) as {
          type: string;
          message: { content: string };
        };
        if (frame.type === "user" && frame.message.content === "Continue.")
          sent++;
      },
      stop() {
        onClose?.();
        onClose = undefined;
        exit({ code: 0, signal: null });
        return exited;
      },
    };
  };
  t.mock.method(adapter, "spawnStream", spawn);
  for (const instance of new Set([stream, supervisor])) {
    instance.setStreamLauncher(() =>
      Promise.resolve({
        argv: [],
        cwd: root,
        env: {},
        accountId: session().claudeAccountId,
      }),
    );
  }
  t.after(async () => {
    await stream.stopStream(sid);
    await supervisor.stopStream(sid);
    setBoardRepository(store);
  });
  await supervisor.sendStream(id, sid, "start");
  const reject = () =>
    receive(
      '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected"}}',
    );
  reject();
  assert.ok(await stateWrite);
  assert.equal(session().state, "usage_limit_wait");
  assert.equal(supervisor.streamBusy(sid), true);

  const finish = () =>
    receive(
      '{"type":"result","subtype":"error_during_execution","is_error":true}',
    );

  return {
    id,
    sid,
    stop: () => supervisor.interruptStreamTurn(id, sid),
    async stopAndFinish() {
      assert.ok(await supervisor.interruptStreamTurn(id, sid));
      finish();
      await stateWrite;
      await setImmediate();
      assert.equal(supervisor.streamBusy(sid), false);
      assert.equal(supervisor.streamInterrupted(sid), false);
    },
    state: () => session().state,
    finishDuringAccountWrite() {
      onAccountWrite = finish;
    },
    reject,
    flush: () => stateWrite,
    duringClose(callback: () => void) {
      onClose = callback;
    },
    async move() {
      const result = await moves.applyAccountChoice("all", target);
      assert.deepEqual(result.moved, [{ cardId: id, sessionId: sid }]);
      assert.equal(session().claudeAccountId, target);
    },
    count: () => sent,
  };
}

void test("Stop suppresses Continue after a server restart", async (t) => {
  const url = new URL(
    "../services/orchestration/stream-session.ts?first",
    import.meta.url,
  );
  const first = (await import(url.href)) as typeof stream;
  assert.notEqual(first.interruptStreamTurn, stream.interruptStreamTurn);
  const turn = await limitedTurn(t, first);
  assert.ok(await turn.stop());
  turn.reject();
  await turn.flush();
  await first.stopAllStreams();
  await turn.move();
  assert.equal(turn.count(), 0);
});

void test("Stop suppresses Continue while the move closes the child", async (t) => {
  const turn = await limitedTurn(t);
  t.mock.timers.tick(60_000);
  let stopped: ReturnType<typeof turn.stop> | undefined;
  turn.duringClose(() => {
    stopped = turn.stop();
  });
  await turn.move();
  assert.ok(await stopped);
  assert.equal(turn.count(), 0);
});

void test("a limited card moved without Stop gets Continue once", async (t) => {
  const turn = await limitedTurn(t);
  t.mock.timers.tick(60_000);
  await turn.move();
  assert.equal(turn.count(), 1);
});

void test("a new user turn after Stop gets Continue once when moved at a limit", async (t) => {
  const turn = await limitedTurn(t);
  await turn.stopAndFinish();
  assert.equal(await stream.sendStream(turn.id, turn.sid, "next"), "sent");
  turn.reject();
  await turn.flush();
  t.mock.timers.tick(60_000);
  await turn.move();
  assert.equal(turn.count(), 1);
});

void test("a terminal limit after a chat Stop gets Continue once when moved", async (t) => {
  const { continueInTerminal, streamTerminalTools } =
    await import("../services/orchestration/stream-terminal.js");
  const turn = await limitedTurn(t);
  await turn.stopAndFinish();
  await store.setClaudeSessionId(turn.id, turn.sid, "conversation");
  t.mock.method(streamTerminalTools, "account", () =>
    Promise.resolve({ id: source }),
  );
  t.mock.method(streamTerminalTools, "launch", () => Promise.resolve(true));
  t.mock.method(streamTerminalTools, "ensure", () => Promise.resolve());
  t.mock.method(streamTerminalTools, "kill", () => Promise.resolve());
  await continueInTerminal(turn.id);
  assert.ok(store.getCard(turn.id)?.sessions?.[0].tmuxSession);
  await store.setSessionStateIfSession(turn.id, turn.sid, "usage_limit_wait");
  await store.detachSessionTerminal(turn.id, turn.sid);
  await turn.move();
  assert.equal(turn.count(), 1);
});

void test("a rejection after a stopped turn ends puts the session back at the limit", async (t) => {
  const turn = await limitedTurn(t);
  await turn.stopAndFinish();
  assert.equal(turn.state(), "idle");
  turn.reject();
  await turn.flush();
  assert.equal(turn.state(), "usage_limit_wait");
  assert.equal(stream.streamInterrupted(turn.sid), false);
});

void test("Stop suppresses Continue when the result arrives during the account write", async (t) => {
  const turn = await limitedTurn(t);
  assert.ok(await turn.stop());
  await turn.flush();
  t.mock.timers.tick(60_000);
  turn.finishDuringAccountWrite();
  await turn.move();
  assert.equal(turn.count(), 0);
});

void test("a Stop during close ends with the move and a later limit continues once", async (t) => {
  const { streamTools } =
    (await import("../services/orchestration/cleanup.js")) as Pick<
      typeof import("../services/orchestration/cleanup.js"),
      "streamTools"
    >;
  const watch = t.mock.method(streamTools, "watchStop");
  const turn = await limitedTurn(t);
  t.mock.timers.tick(60_000);
  turn.duringClose(() => {
    void turn.stop();
  });
  await turn.move();
  assert.equal(turn.count(), 0);
  assert.equal(stream.streamInterrupted(turn.sid), false);
  assert.equal(watch.mock.calls[0].result?.stopped(), false);
  await store.setSessionAccount(turn.id, turn.sid, source);
  assert.equal(await stream.sendStream(turn.id, turn.sid, "next"), "sent");
  turn.reject();
  await turn.flush();
  t.mock.timers.tick(60_000);
  await turn.move();
  assert.equal(turn.count(), 1);
});
