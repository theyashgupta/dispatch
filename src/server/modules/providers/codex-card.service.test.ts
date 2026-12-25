import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as nextTick } from "node:timers/promises";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { agentSessionId } from "../../../shared/active-session.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
afterEach(() => {
  const log = join(fake.state, "calls.log");
  const calls = existsSync(log) ? readFileSync(log, "utf8") : "";
  assert.doesNotMatch(
    calls,
    /^(?:send-keys|paste-buffer|new-session)(?:\t|$)/m,
  );
});
after(() => env.cleanup());
const { store } = await import("../../store/board.store.js");
const { startSession, prepareCardStart, startCardFromDialog, sessionStarter } =
  await import("../../services/orchestration/start-session.js");
const { setOrchestrationConfig } = await import("../../shared/config/index.js");
const { memoryWaitTools } =
  await import("../../services/orchestration/memory-wait.js");
const { lookupProvider } = await import("./providers.service.js");
const { createCodexProvider } = await import("./codex-provider.service.js");
const {
  stopStream,
  sendStream,
  stopAllStreams,
  streamBusy,
  streamStatus,
  setCardDone,
} = await import("../../services/orchestration/stream-session.js");
const { continueInTerminal } =
  await import("../../services/orchestration/stream-terminal.js");
const { moveOrQueue, chatStreamSessions } =
  await import("../../services/orchestration/session-account-apply.js");

const { stopDoneCard } =
  await import("../../services/orchestration/done-stop.js");
const { cleanupWorkspace } =
  await import("../../services/orchestration/cleanup.js");
const { resumeSession } =
  await import("../../services/orchestration/resume-session.js");
const config = { workspaceRoot: env.root, linearApiKey: "", claudeArgs: "" };
setOrchestrationConfig(config);
memoryWaitTools.check = () => ({ ok: true });
await store.load();
const stops: string[] = [];
const starts: string[] = [];
const resumed: string[] = [];
const prompts: string[] = [];
let notify: (method: string, params: Record<string, unknown>) => void;
let approve: () => void;
let turnId = "";
const provider = createCodexProvider({
  server: {
    start: (key) => {
      starts.push(key);
      return Promise.resolve({ socketPath: "" });
    },
    stop: (key) => {
      stops.push(key);
      return Promise.resolve();
    },
  },
  client: (_, events) => {
    let threadId: string = randomUUID();
    notify = (method, params) =>
      events.onNotification?.({
        method,
        params: { threadId, turnId, ...params },
      });
    approve = () =>
      events.onRequest?.({
        method: "item/commandExecution/requestApproval",
        id: 1,
        params: { threadId, turnId, itemId: "tool", command: "pwd" },
      });
    const reply = () =>
      Promise.resolve({ thread: { id: threadId }, model: "m" });
    return {
      connect: () => Promise.resolve(),
      close: () => {},
      startThread: reply,
      resumeThread: (id) => {
        resumed.push(id);
        threadId = id;
        return reply();
      },
      listTurns: () => Promise.resolve({ data: [], nextCursor: null }),
      startTurn: (
        _,
        text,
        _mode,
        _cwd,
        _model,
        _effort,
        _approval,
        context,
      ) => {
        assert.match(
          context?.["dispatch-01"]?.value ?? "",
          /cannot commit or push/,
        );
        prompts.push(text);
        turnId = randomUUID();
        return Promise.resolve({ turn: { id: turnId } });
      },
      interruptTurn: () => Promise.resolve({}),
      answer: () => {},
    };
  },
});
lookupProvider("codex").stop = provider.stop;
lookupProvider("codex").open = (input) => {
  assert.equal(input.claude, undefined);
  return provider.open(input);
};
const choice = {
  provider: "codex" as const,
  extraDirection: "check the result",
};
async function card() {
  const { id } = await store.createLocalCard(DEFAULT_BOARD_KEY, "task", "");
  await store.setCardWorkspace(id, { folder: "", repos: [] });
  const read = () => store.getCard(id)!;
  const session = () =>
    read().sessions!.find((s) => s.id === read().activeSessionId)!;
  return { id, read, session };
}
async function started() {
  const c = await card();
  await startSession(c.id, choice.extraDirection, config, choice);
  assert.equal(c.read().startError, null);
  assert.equal(c.session().provider, "codex");
  assert.equal(c.session().runtime, "stream");
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(c.session().hookToken, undefined);
  assert.equal(c.session().claudeAccountId, undefined);
  assert.equal(starts.at(-1), c.session().id);
  await nextTick();
  assert.match(prompts.at(-1)!, /check the result/);
  return { ...c, key: c.session().id };
}
async function flush() {
  for (let i = 0; i < 5; i++) await nextTick();
}
function finish(text: string) {
  notify("item/completed", {
    item: { type: "agentMessage", id: randomUUID(), text },
  });
  notify("turn/completed", { turn: { id: turnId, status: "completed" } });
}
void test("Codex refuses a queued card, loop, Claude account, inheritance and conversation before reservation", async () => {
  const members = await Promise.all([card(), card()]);
  const group = await store.createGroupCard(
    DEFAULT_BOARD_KEY,
    "group",
    members.map((m) => m.id),
  );
  assert.ok(group.ok);
  await assert.rejects(prepareCardStart(group.card.id, choice), /group/i);
  const c = await card();
  const inheritFrom = c.session().id;
  await assert.rejects(
    prepareCardStart(c.id, { ...choice, accountId: "default" }),
    /account/i,
  );
  await assert.rejects(
    prepareCardStart(c.id, { ...choice, newSession: true, inheritFrom }),
    /inherit/i,
  );
  await store.setBlockedBy(c.id, ["other"]);
  await assert.rejects(prepareCardStart(c.id, choice), /blocked/i);
  await store.setBlockedBy(c.id, []);
  await store.setClaudeSessionId(c.id, inheritFrom, randomUUID());
  await assert.rejects(prepareCardStart(c.id, choice), /conversation/i);
  await store.setCardLaunch(c.id, { direction: "" });
  await assert.rejects(prepareCardStart(c.id, choice), /loop/i);
  assert.equal(c.read().sessions?.length, 1);
  assert.equal(starts.length, 0);
});
void test("the dialog passes the Codex choice to the start saga", async (t) => {
  const c = await card();
  let providerId: string | undefined;
  const capture: typeof startSession = (_id, _text, _config, opts) => {
    providerId = opts?.provider;
    return Promise.resolve();
  };
  t.mock.method(sessionStarter, "start", capture);
  await startCardFromDialog(c.id, choice);
  assert.equal(providerId, "codex");
});
void test("continue in terminal refuses Codex before stopping or changing the stream", async () => {
  const c = await started();
  finish("ok");
  await flush();
  const before = structuredClone(c.read());
  await assert.rejects(continueInTerminal(c.id), /only.*Claude/i);
  assert.deepEqual(c.read(), before);
  assert.ok(!stops.includes(c.key));
  await stopStream(c.key);
});
void test("web and auto turns report approvals, the last answer and both status markers", async () => {
  const done: string[] = [];
  setCardDone((_cardId, _sessionId, text) => {
    done.push(text);
    return Promise.resolve();
  });
  const c = await started();
  await flush();
  assert.ok(c.session().turnStartedAt);
  approve();
  await flush();
  assert.equal(c.session().state, "permission_prompt");
  assert.equal(c.read().column, "needs_input");
  const request = streamStatus(c.id, c.key).requests[0];
  assert.ok(request?.kind === "permission");
  assert.equal(request.account, undefined);
  notify("serverRequest/resolved", { requestId: 1 });
  notify("item/completed", {
    item: {
      id: "first",
      type: "agentMessage",
      text: "DISPATCH_STATUS: DONE - early",
    },
  });
  finish("DISPATCH_STATUS: NEEDS_INPUT - pick one");
  await flush();
  assert.equal(c.read().column, "needs_input");
  turnId = randomUUID();
  notify("turn/started", { turn: { id: turnId } });
  await flush();
  assert.equal(c.read().column, "in_progress");
  assert.equal(streamBusy(c.key), true);
  notify("item/agentMessage/delta", {
    itemId: "last",
    delta: "DISPATCH_STATUS: DONE - complete",
  });
  notify("turn/completed", { turn: { id: turnId, status: "completed" } });
  await flush();
  assert.equal(c.read().column, "agent_done");
  assert.deepEqual(done, ["DISPATCH_STATUS: DONE - complete"]);
  await stopStream(c.key);
});
void test("a Codex session rejects account changes and a second live session, then resumes its thread after restart", async () => {
  const c = await started();
  const { applyPendingAtLaunch, setMovedAccount } =
    await import("../../services/orchestration/session-model.js");
  await assert.rejects(applyPendingAtLaunch(c.id, c.key), /Codex/);
  await assert.rejects(
    setMovedAccount(c.id, c.session(), "default", "session action"),
    /Codex/,
  );
  const { moveSessionAccount } =
    await import("../../services/orchestration/session-account-move.js");
  await assert.rejects(moveSessionAccount(c.id, "default", c.key), /Codex/);
  const { assertTranscriptProvider, currentTranscriptPath } =
    await import("../../services/orchestration/session-transcript.js");
  assertTranscriptProvider(c.id);
  assert.ok(await currentTranscriptPath(c.read(), c.session()));
  const native = agentSessionId(c.session());
  assert.ok(native);
  await assert.rejects(
    prepareCardStart(c.id, { ...choice, newSession: true }),
    /Codex/,
  );
  await assert.rejects(moveOrQueue(c.id, "default", c.key), /Codex/);
  assert.ok(!chatStreamSessions().some(({ session }) => session.id === c.key));
  assert.ok(!stops.includes(c.key));
  await stopStream(c.key);
  assert.equal(stops.at(-1), c.key);
  await store.setSessionStateIfSession(c.id, c.key, "idle", "turn_lost");
  assert.match(streamStatus(c.id, c.key).notice ?? "", /Codex/);
  assert.equal(c.session().state, "idle");
  assert.equal(c.session().stateReason, "turn_lost");
  await sendStream(c.id, c.key, "again");
  assert.equal(resumed.at(-1), native);
  await stopStream(c.key);
  await store.markSessionLost(c.id, c.key);
  await resumeSession(c.id);
  await sendStream(c.id, c.key, "resume");
  assert.equal(resumed.at(-1), native);
  await stopStream(c.key);
  await store.markSessionLost(c.id, c.key);
  await startSession(c.id, "", config);
  assert.equal(resumed.at(-1), native);
  assert.equal(starts.filter((id) => id === c.key).length, 4);
  await stopStream(c.key);
});
void test("Done stops a persisted app-server even before the first send after a crash", async () => {
  const c = await card();
  const key = c.session().id;
  await store.prepareCodexSession(c.id, key);
  await store.completeStart(c.id, undefined, {
    workspacePath: env.root,
    branch: c.id,
    tmuxSession: undefined,
  });
  await store.moveCardManual(c.id, "done");
  await stopDoneCard(c.id);
  assert.equal(stops.at(-1), key);
});

void test("Done, workspace deletion and shutdown each close the card app-server", async () => {
  const board = store.getBoard(DEFAULT_BOARD_KEY)!;
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: "stream",
  });
  const done = await started();
  await store.moveCardManual(done.id, "done");
  await stopDoneCard(done.id);
  const deleted = await started();
  await cleanupWorkspace(deleted.id, deleted.key, { force: true });
  const live = await started();
  await stopAllStreams();
  for (const { key } of [done, deleted, live])
    assert.equal(stops.filter((id) => id === key).length, 1);
});
