import test, { after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate as nextTick } from "node:timers/promises";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { agentSessionId } from "../../../shared/active-session.js";

const env = isolateEnv();
const fake = installFakeTmux(env);
const fakeBinary = join(env.binDir, "tmux");
writeFileSync(
  fakeBinary,
  readFileSync(fakeBinary, "utf8").replace(
    "  has-session)",
    `  has-session)
    if [ -f "$state/probe-error.$name" ]; then echo "Too many open files" >&2; exit 1; fi
    if [ -f "$state/dead.$name" ]; then echo "no such session" >&2; fi`,
  ),
);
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
  interruptStreamTurn,
  reapStreamViews,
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

const { failure } = await import("./utils/index.js");
const { CodexOrphanGroupError } = await import("./codex-server.service.js");
const { steps } = await import("../../services/orchestration/steps.js");
const { codexStart, codexViewTools } = await import("./codex-card.service.js");
const { resetCard } = await import("../../services/orchestration/reset.js");
const { stopDoneCard, stopDoneSession } =
  await import("../../services/orchestration/done-stop.js");
const { cleanupWorkspace } =
  await import("../../services/orchestration/cleanup.js");
const { resumeSession, reconnectTerminal } =
  await import("../../services/orchestration/resume-session.js");
const views = new Map<string, string>();
codexViewTools.ensure = (name, id) => {
  views.set(id, name);
  return Promise.resolve(3456);
};
codexViewTools.kill = (name) => {
  for (const [id, view] of views) if (view === name) views.delete(id);
};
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
const failStart = new Set<string>();
const failStop = new Set<string>();
let rejectTurn = false;
type StopResult = "clean" | "orphan" | "other";
let rejectOpen: StopResult | undefined;
const stopErrors = new Map<string, Error>();
const servers = new Set<string>();
function stopFault(key: string, result: StopResult) {
  if (result === "orphan") stopErrors.set(key, new CodexOrphanGroupError());
  if (result === "other")
    stopErrors.set(key, new Error("Cannot stop the Codex process group."));
}
let disconnect: () => void;
const codexPath = join(env.binDir, "codex");
const provider = createCodexProvider({
  server: {
    command: [codexPath],
    start: (key) => {
      starts.push(key);
      if (failStart.delete(key))
        return Promise.reject(new Error("Cannot open"));
      servers.add(key);
      return Promise.resolve({ socketPath: "/socket" });
    },
    stop: (key) => {
      stops.push(key);
      const error = stopErrors.get(key);
      if (error) return Promise.reject(error);
      if (failStop.delete(key))
        return Promise.reject(
          new Error("Cannot verify the Codex process group"),
        );
      servers.delete(key);
      return Promise.resolve();
    },
  },
  client: (_, events) => {
    disconnect = () =>
      events.onFailure?.(failure("transport", "lost", "Socket lost."));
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
        if (rejectTurn) {
          rejectTurn = false;
          return Promise.reject(new Error("Rejected"));
        }
        prompts.push(text);
        turnId = randomUUID();
        return Promise.resolve({ turn: { id: turnId } });
      },
      steerTurn: () => Promise.resolve({ turnId }),
      interruptTurn: () => Promise.resolve({}),
      answer: () => {},
    };
  },
});
lookupProvider("codex").stop = (sessionId) => provider.stop!(sessionId);
lookupProvider("codex").open = (input) => {
  assert.equal(input.claude, undefined);
  if (rejectOpen) {
    if (rejectOpen !== "orphan") servers.add(input.sessionId);
    stopFault(input.sessionId, rejectOpen);
    rejectOpen = undefined;
    return Promise.reject(new Error("Cannot connect"));
  }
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
  assert.equal(c.read().provisioningIntent, undefined);
  assert.equal(c.session().provider, "codex");
  assert.equal(c.session().runtime, "stream");
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(c.session().hookToken, undefined);
  assert.equal(Object.hasOwn(c.session(), "viewSession"), false);
  assert.equal(views.has(c.session().id), false);
  const log = join(fake.state, "calls.log");
  if (existsSync(log))
    assert.ok(
      !readFileSync(log, "utf8").includes("dsp-codex-view-" + c.session().id),
    );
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
async function openView(c: Awaited<ReturnType<typeof started>>) {
  const name = "dsp-codex-view-" + c.key;
  await Promise.all([reconnectTerminal(c.id), reconnectTerminal(c.id)]);
  assert.equal(c.session().viewSession, name);
  assert.equal(views.get(c.key), name);
  assert.equal(c.session().tmuxSession, undefined);
  assert.equal(c.read().tmuxSession, undefined);
  assert.equal(c.read().ttydPort, 3456);
  const calls = readFileSync(join(fake.state, "calls.log"), "utf8").split("\n");
  const launches = calls.filter(
    (line) => line.includes("new-session") && line.includes(name),
  );
  assert.equal(launches.length, 1);
  assert.ok(
    launches[0].endsWith(
      [
        "env",
        "-u",
        "DISPATCH_HOOK_TOKEN",
        codexPath,
        "resume",
        agentSessionId(c.session()),
        "--remote",
        "unix:///socket",
      ].join("\t"),
    ),
  );
  assert.doesNotMatch(
    launches[0],
    /HOOK_TOKEN=|bypass|dangerously|trust-hooks/,
  );
}

void test("a terminal without a thread refuses before launching", async () => {
  const c = await card();
  await store.prepareCodexSession(c.id, c.session().id);
  await assert.rejects(reconnectTerminal(c.id), /thread/);
  assert.equal(views.has(c.session().id), false);
});

void test("opening after stream close resumes the saved thread and web input waits for the terminal turn", async () => {
  const c = await started();
  finish("ok");
  await flush();
  await stopStream(c.key);
  const count = prompts.length;
  await openView(c);
  await reconnectTerminal(c.id);
  assert.equal(resumed.at(-1), agentSessionId(c.session()));
  turnId = randomUUID();
  notify("turn/started", { turn: { id: turnId } });
  await flush();
  assert.equal(await sendStream(c.id, c.key, "next"), "queued");
  assert.equal(prompts.length, count);
  finish("ok");
  await flush();
  assert.equal(prompts.at(-1), "next");
  const calls = () =>
    readFileSync(join(fake.state, "calls.log"), "utf8")
      .split("\n")
      .filter((line) => line.includes("dsp-codex-view-" + c.key));
  assert.equal(
    calls().filter((line) => line.includes("new-session")).length,
    1,
  );
  const beforeStop = calls().length;
  await stopStream(c.key);
  assert.deepEqual(calls().slice(beforeStop), [
    "kill-session\t-t\t=dsp-codex-view-" + c.key,
  ]);
  assert.equal(c.session().viewSession, undefined);
  assert.equal(c.read().ttydPort, undefined);
  assert.equal(views.has(c.key), false);
});

void test("interrupting the turn leaves the terminal and its draft in place until session stop", async () => {
  const c = await started();
  await openView(c);
  const name = c.session().viewSession;
  assert.ok(await interruptStreamTurn(c.id, c.key));
  assert.equal(views.get(c.key), name);
  assert.equal(c.session().viewSession, name);
  assert.equal(c.read().ttydPort, 3456);
  await stopStream(c.key);
  assert.equal(views.has(c.key), false);
  assert.equal(c.session().viewSession, undefined);
  assert.equal(c.read().ttydPort, undefined);
});

void test("a failed probe preserves the live view and the sweep still closes a missing view", async () => {
  const live = await started();
  await openView(live);
  const gone = await started();
  await openView(gone);
  const name = live.session().viewSession;
  const missing = gone.session().viewSession;
  assert.ok(name && missing);
  await flush();
  writeFileSync(join(fake.state, "probe-error." + name), "");
  writeFileSync(join(fake.state, "dead." + missing), "");
  const log = join(fake.state, "calls.log");
  const before = readFileSync(log, "utf8").length;
  await reapStreamViews();
  const calls = readFileSync(log, "utf8").slice(before);
  assert.ok(calls.includes("has-session\t-t\t=" + name));
  assert.ok(!calls.includes("kill-session\t-t\t=" + name));
  assert.equal(views.get(live.key), name);
  assert.equal(live.session().viewSession, name);
  assert.equal(live.read().ttydPort, 3456);
  assert.equal(views.has(gone.key), false);
  assert.equal(gone.session().viewSession, undefined);
  assert.equal(gone.read().ttydPort, undefined);
  await stopStream(live.key);
  await stopStream(gone.key);
});

void test("quitting the TUI releases the port and permits a fresh view on the same stream", async () => {
  const c = await started();
  await openView(c);
  const name = c.session().viewSession;
  assert.ok(name);
  await reapStreamViews();
  assert.equal(views.get(c.key), name);
  const dead = join(fake.state, "dead." + name);
  writeFileSync(dead, "");
  await reapStreamViews();
  assert.equal(views.has(c.key), false);
  assert.equal(c.session().viewSession, undefined);
  assert.equal(c.read().ttydPort, undefined);
  assert.ok(servers.has(c.key));
  unlinkSync(dead);
  await reconnectTerminal(c.id);
  assert.equal(views.get(c.key), name);
  assert.equal(c.read().ttydPort, 3456);
  assert.equal(starts.filter((id) => id === c.key).length, 1);
  const launches = readFileSync(join(fake.state, "calls.log"), "utf8")
    .split("\n")
    .filter((line) => line.includes("new-session") && line.includes(name));
  assert.equal(launches.length, 2);
  await stopStream(c.key);
});

void test("a slow terminal open cannot delay child close or hide a failed stop", async (t) => {
  const c = await started();
  await flush();
  let release!: (port: number) => void;
  const pending = new Promise<number>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const opening = new Promise<void>((resolve) => {
    entered = resolve;
  });
  t.mock.method(codexViewTools, "ensure", (name: string, id: string) => {
    views.set(id, name);
    entered();
    return pending;
  });
  failStop.add(c.key);
  const refused = assert.rejects(reconnectTerminal(c.id), /session-changed/);
  await opening;
  const stopped = assert.rejects(
    stopStream(c.key),
    /Cannot verify the Codex process group/,
  );
  await nextTick();
  const closedBeforePort = stops.includes(c.key);
  release(3456);
  await Promise.all([refused, stopped]);
  assert.equal(closedBeforePort, true);
  assert.equal(views.has(c.key), false);
  assert.equal(c.session().viewSession, undefined);
  assert.equal(c.read().ttydPort, undefined);
  await stopStream(c.key, undefined, "codex");
});

void test("loading the board clears a stale view and leaves a session without a view unchanged", async () => {
  const plain = await card();
  const before = JSON.stringify(plain.session());
  const c = await card();
  const key = c.session().id;
  await store.prepareCodexSession(c.id, key);
  await store.setClaudeSessionId(c.id, key, randomUUID());
  assert.ok(await store.setCodexView(c.id, key, "dsp-codex-view-" + key, 3456));
  await store.load();
  assert.equal(c.read().ttydPort, undefined);
  assert.equal(c.session().viewSession, undefined);
  assert.equal(JSON.stringify(plain.session()), before);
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
  await openView(c);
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

void test("an unmarked Codex answer returns the card to Needs Input", async () => {
  const c = await started();
  finish("No marker here");
  await flush();
  assert.equal(c.read().column, "needs_input");
  assert.match(c.read().statusReason ?? "", /Turn ended with no known status/);
  await stopStream(c.key);
});

void test("a failed turn and a mid-turn disconnect both need attention", async () => {
  const c = await started();
  notify("turn/completed", {
    turn: { id: turnId, status: "failed", error: { message: "Failed" } },
  });
  await flush();
  assert.equal(c.read().column, "needs_input");
  assert.ok(c.read().statusReason);
  await sendStream(c.id, c.key, "again");
  await flush();
  assert.equal(c.read().column, "in_progress");
  await openView(c);
  disconnect();
  await flush();
  await stopStream(c.key);
  assert.equal(views.has(c.key), false);
  assert.equal(c.session().viewSession, undefined);
  assert.equal(c.read().column, "needs_input");
});

void test("a rejected kickoff needs attention even before the start finishes", async () => {
  const c = await card();
  await flush();
  rejectTurn = true;
  await startSession(c.id, "", config, choice);
  await flush();
  assert.equal(c.read().column, "needs_input");
  await stopStream(c.session().id);
});

async function failedStart() {
  const c = await card();
  const before = structuredClone(c.session());
  await flush();
  failStart.add(before.id);
  await startSession(c.id, "", config, choice);
  assert.ok(c.read().startError);
  assert.equal(c.read().provisioningIntent, undefined);
  return { ...c, before };
}

void test("Retry carries Codex through the dialog and refuses a blocked retry", async (t) => {
  const c = await failedStart();
  assert.equal(c.read().startError?.provider, "codex");
  await flush();
  let providerId: string | undefined;
  const capture: typeof startSession = (_id, _text, _config, opts) => {
    providerId = opts?.provider;
    return Promise.resolve();
  };
  t.mock.method(sessionStarter, "start", capture);
  const retry = { extraDirection: "", provider: c.read().startError?.provider };
  await startCardFromDialog(c.id, retry);
  assert.equal(providerId, "codex");
  await startCardFromDialog(c.id, { extraDirection: "" });
  assert.equal(providerId, undefined);
  await store.setBlockedBy(c.id, ["other"]);
  await assert.rejects(prepareCardStart(c.id, retry), /blocked/i);
});

void test("which provider a start uses depends on the request and the existing thread", async () => {
  const c = await card();
  const first = structuredClone(c.read());
  const error = {
    step: "preparing workspace",
    stderr: "Failed",
    provider: "codex" as const,
  };
  const early = { ...first, startError: error };
  const another = { ...first, startError: { ...error, newSession: true } };
  const failed = await failedStart();
  const late = structuredClone(failed.read());
  const during = await card();
  await store.setProvisioning(during.id, "Starting Codex…", {
    provider: "codex",
    sessionId: during.session().id,
  });
  await store.prepareCodexSession(during.id, during.session().id);
  await store.setProvisioning(c.id, "Preparing workspace…", {
    provider: "codex",
    newSession: true,
  });
  await store.load();
  const interrupted = c.read();
  assert.equal(interrupted.startError?.step, "interrupted");
  assert.equal(interrupted.startError?.newSession, true);
  assert.equal(interrupted.startError?.sessionId, undefined);
  assert.equal(interrupted.provisioningIntent, undefined);
  const prepared = during.read();
  assert.equal(during.session().state, "stopped");
  assert.equal(during.session().codexStopPending, true);
  const thread = {
    ...prepared,
    sessions: [{ ...during.session(), claudeSessionId: randomUUID() }],
  };
  const claude = {
    ...first,
    sessions: [{ ...first.sessions![0], claudeSessionId: randomUUID() }],
  };
  const rows = [
    ["first default", first, undefined, false, undefined, false],
    ["first Claude", first, "claude", false, undefined, false],
    ["first explicit", first, "codex", false, undefined, true],
    [
      "retry before preparation",
      early,
      early.startError.provider,
      false,
      undefined,
      true,
    ],
    [
      "retry after preparation",
      late,
      late.startError?.provider,
      false,
      undefined,
      true,
    ],
    [
      "retry new session",
      another,
      another.startError.provider,
      true,
      undefined,
      true,
    ],
    [
      "retry after restart",
      interrupted,
      interrupted.startError?.provider,
      true,
      undefined,
      true,
    ],
    ["fresh without account", late, undefined, false, undefined, false],
    ["fresh with account", late, undefined, false, "default", false],
    ["threadless Claude choice", prepared, "claude", false, undefined, false],
    ["new Claude session", thread, "claude", true, undefined, false],
    ["no thread", prepared, undefined, false, undefined, false],
    [
      "retry interrupted open",
      prepared,
      prepared.startError?.provider,
      false,
      undefined,
      true,
    ],
    ["existing Codex thread", thread, undefined, false, undefined, true],
    [
      "existing Claude conversation",
      claude,
      undefined,
      false,
      undefined,
      false,
    ],
    ["refuse conversion", claude, "codex", false, undefined, /conversation/i],
  ] as const;
  for (const [name, record, provider, newSession, account, expected] of rows) {
    const select = () =>
      codexStart(record, provider, newSession, undefined, account);
    if (expected instanceof RegExp) assert.throws(select, expected, name);
    else assert.equal(select(), expected, name);
  }
});

void test("a Claude start cannot change a Codex thread", async () => {
  const c = await started();
  await flush();
  const before = structuredClone(c.read());
  await assert.rejects(
    startCardFromDialog(c.id, { extraDirection: "", provider: "claude" }),
    /Codex.*new session.*Claude/i,
  );
  assert.deepEqual(c.read(), before);
  await stopStream(c.key);
});

void test("Retry returns to the failed Codex session after Claude becomes active", async (t) => {
  const c = await card();
  const key = c.session().id;
  const sibling = await store.reserveNewSession(c.id, c.id);
  assert.ok(sibling);
  await store.setSessionRuntime(c.id, sibling.sessionId, "stream");
  await store.setSessionStateIfSession(c.id, sibling.sessionId, "idle");
  await flush();
  for (const restart of [false, true]) {
    rejectOpen = "other";
    await startSession(c.id, "", config, choice);
    await flush();
    assert.equal(c.session().id, sibling.sessionId);
    assert.equal(c.read().startError?.sessionId, key);
    if (restart) {
      await store.setProvisioning(c.id, "Starting Codex…", {
        provider: "codex",
        sessionId: key,
      });
      await store.load();
      assert.equal(c.read().startError?.step, "interrupted");
      assert.equal(c.read().startError?.sessionId, key);
    }
    await store.setBlockedBy(c.id, ["other"]);
    await assert.rejects(startCardFromDialog(c.id, choice), /blocked/i);
    await store.setBlockedBy(c.id, []);
    await assert.rejects(
      startCardFromDialog(c.id, { ...choice, inheritFrom: key }),
      /inheritance requires a new session/,
    );
    assert.equal(c.session().id, sibling.sessionId);
  }
  stopErrors.delete(key);
  const starter = t.mock.method(sessionStarter, "start");
  await startCardFromDialog(c.id, choice);
  await starter.mock.calls[0].result;
  assert.equal(c.read().startError, null);
  assert.equal(c.session().id, key);
  assert.equal(starts.at(-1), key);
  await stopStream(key);
});

void test("Retry ignores a missing Codex session", async () => {
  const c = await card();
  const key = c.session().id;
  await store.setStartError(c.id, {
    provider: "codex",
    sessionId: randomUUID(),
    step: "interrupted",
    stderr: "Interrupted",
  });
  await prepareCardStart(c.id, choice);
  await startSession(c.id, "", config, choice);
  assert.equal(starts.at(-1), key);
  await stopStream(key);
});

void test("failed undo retains the stopped Codex owner until Stop or Reset succeeds", async () => {
  for (const newSession of [false, true]) {
    const c = await card();
    await flush();
    rejectOpen = "orphan";
    await startSession(c.id, "", config, { ...choice, newSession });
    assert.equal(c.read().startError?.provider, "codex");
    assert.equal(c.read().startError?.newSession === true, newSession);
    assert.equal(
      c.read().startError?.sessionId,
      newSession ? undefined : c.session().id,
    );
    assert.equal(c.read().provisioningIntent, undefined);
    const sessions = c.read().sessions!;
    assert.equal(sessions.length, newSession ? 2 : 1);
    const owner = sessions.at(-1)!;
    assert.equal(owner.provider, "codex");
    assert.equal(owner.state, "stopped");
    assert.equal(owner.codexStopPending, true);
    assert.equal(owner.runtime, "stream");
    assert.equal(stops.at(-1), owner.id);
    stopErrors.delete(owner.id);
    if (newSession) {
      await store.moveCardManual(c.id, "done");
      await stopDoneSession(c.id);
      await assert.rejects(stopDoneSession(c.id), /no live session/);
    } else {
      assert.deepEqual(await resetCard(c.id), { ok: true });
    }
    assert.equal(stops.filter((key) => key === owner.id).length, 2);
  }
});

void test("a failed Codex start never blocks its Retry or leaves a second app-server", async (t) => {
  const rows = [
    ["same", "clean", "clean"],
    ["same", "orphan", "orphan"],
    ["same", "other", "other"],
    ["new", "clean", "clean"],
    ["new", "orphan", "orphan"],
    ["new", "other", "other"],
    ["new", "other", "clean"],
    ["multiple", "other", "clean"],
    ["restart", "orphan", "orphan"],
    ["Claude", "orphan", "orphan"],
  ] as const;
  for (const [action, failure, retryStop] of rows) {
    const label = [action, failure, retryStop].join(" / ");
    const c = await card();
    const newSession = action === "new" || action === "multiple";
    const earlier: string[] = [];
    await flush();
    if (action === "multiple") {
      rejectOpen = "orphan";
      await startSession(c.id, "", config, choice);
      await flush();
      earlier.push(c.session().id);
    }
    rejectOpen = failure;
    await startSession(c.id, "", config, { ...choice, newSession });
    await flush();
    assert.equal(c.read().startError?.provider, "codex", label);
    const key = stops.at(-1)!;
    const before = c.read().sessions!.map((s) => s.id);
    const ordinal = c.read().nextSessionOrdinal;
    assert.equal(
      before.includes(key),
      !newSession || failure !== "clean",
      label,
    );
    if (action === "restart") {
      await store.setProvisioning(c.id, "Starting Codex…", {
        provider: "codex",
        sessionId: key,
      });
      await store.load();
      assert.equal(c.read().startError?.step, "interrupted");
    }
    if (retryStop === "clean") stopErrors.delete(key);
    const stopCount = stops.length;
    const startCount = starts.length;
    if (action === "Claude") {
      const launch = steps.find((step) => step.name === "starting claude")!;
      t.mock.method(store, "releaseCodexSession", () =>
        Promise.reject(new Error("Unexpected provider change")),
      );
      await assert.rejects(
        launch.run({
          card: c.read(),
          identifier: c.id,
          sessionName: c.id,
          sessionId: key,
          workspacePath: env.root,
          extraDirection: "",
          config,
          createdWorkspaceDir: false,
          createdWorktrees: [],
          createdBranches: [],
          tmuxSessionCreated: false,
          restarted: true,
          warnings: [],
        }),
        /Cannot verify the Codex process group/,
      );
      assert.deepEqual(stops.slice(stopCount), [key]);
      assert.equal(c.session().provider, "codex");
      stopErrors.delete(key);
      continue;
    }
    const retry = c.read().startError!;
    assert.equal(retry.provider, "codex", label);
    await startSession(c.id, "", config, {
      provider: retry.provider,
      newSession: retry.newSession,
    });
    await flush();
    assert.deepEqual(
      stops.slice(stopCount),
      newSession && failure !== "clean" ? [...earlier, key] : [],
      label,
    );
    stopErrors.delete(key);
    if (newSession && retryStop === "other") {
      assert.match(c.read().startError?.stderr ?? "", /stop.*Codex/i);
      assert.equal(c.read().startError?.provider, "codex");
      assert.equal(c.read().startError?.newSession, true);
      assert.deepEqual(
        c.read().sessions!.map((s) => s.id),
        before,
      );
      assert.equal(c.read().nextSessionOrdinal, ordinal);
      assert.equal(starts.length, startCount);
      assert.equal(c.read().sessions!.at(-1)?.codexStopPending, true);
      await stopStream(key, undefined, "codex");
      continue;
    }
    assert.equal(c.read().startError, null, label);
    assert.equal(c.session().id === key, !newSession, label);
    assert.deepEqual(starts.slice(startCount), [c.session().id], label);
    const pending = c.read().sessions!.filter((s) => s.codexStopPending);
    assert.deepEqual(
      pending.map((s) => s.id),
      newSession && retryStop === "orphan" ? [key] : earlier,
      label,
    );
    assert.deepEqual(
      c
        .read()
        .sessions!.filter((s) => servers.has(s.id))
        .map((s) => s.id),
      [c.session().id],
      label,
    );
    for (const id of earlier) stopErrors.delete(id);
    await stopStream(c.session().id);
  }
});

void test("start, send and resume on session one must stop a pending second server", async () => {
  for (const action of ["start", "send", "resume"]) {
    const c = await started();
    await flush();
    await stopStream(c.key);
    await store.setSessionStateIfSession(c.id, c.key, "stopped");
    await flush();
    rejectOpen = "other";
    await startSession(c.id, "", config, { ...choice, newSession: true });
    await flush();
    const sibling = c.read().sessions!.at(-1)!;
    assert.notEqual(sibling.id, c.key);
    assert.ok(sibling.codexStopPending);
    const count = starts.length;
    if (action === "start") {
      await startSession(c.id, "", config);
      assert.match(c.read().startError?.stderr ?? "", /stop.*Codex/i);
      assert.equal(c.read().startError?.newSession, false);
      assert.equal(c.read().startError?.sessionId, c.key);
    } else if (action === "send") {
      await assert.rejects(sendStream(c.id, c.key, "again"), /stop.*Codex/i);
    } else {
      await resumeSession(c.id);
      assert.ok(c.read().resumeError);
    }
    assert.equal(starts.length, count);
    stopErrors.delete(sibling.id);
    if (action === "start") await startSession(c.id, "", config);
    else {
      if (action === "resume") {
        await resumeSession(c.id);
        assert.ok(!sibling.codexStopPending);
      }
      await sendStream(c.id, c.key, "again");
    }
    assert.ok(!sibling.codexStopPending);
    assert.ok(!servers.has(sibling.id));
    assert.equal(starts.length, count + 1);
    assert.equal(starts.at(-1), c.key);
    await stopStream(c.key);
  }
});

void test("Claude dialog starts leave rejection handling to the starter", async (t) => {
  const c = await card();
  await flush();
  const pending = Promise.resolve();
  const caught = t.mock.method(pending, "catch");
  t.mock.method(sessionStarter, "start", () => pending);
  await startCardFromDialog(c.id, { extraDirection: "" });
  assert.equal(caught.mock.callCount(), 0);
});

void test("account moves recheck the active session after account validation", async (t) => {
  const c = await card();
  const first = c.read();
  const second = { ...c.session(), id: randomUUID(), provider: "codex" };
  const switched = {
    ...first,
    activeSessionId: second.id,
    sessions: [c.session(), second],
  };
  await flush();
  let current = first;
  t.mock.method(store, "getCard", () => current);
  const move = moveOrQueue(c.id, "default", undefined, { inTerminal: true });
  current = switched;
  await assert.rejects(move, /Codex/);
});

void test("Claude launch clears the stream runtime on the session active after account lookup", async (t) => {
  const c = await card();
  await store.setSessionRuntime(c.id, c.session().id, "stream");
  const first = c.read();
  const second = { ...c.session(), id: randomUUID() };
  const switched = {
    ...first,
    activeSessionId: second.id,
    sessions: [c.session(), second],
  };
  await flush();
  let current = first;
  t.mock.method(store, "getCard", () => current);
  const clear = t.mock.method(store, "setSessionRuntime", () =>
    Promise.reject(new Error("end before launch")),
  );
  const launch = steps
    .find((step) => step.name === "starting claude")!
    .run({
      card: first,
      identifier: c.id,
      sessionName: c.id,
      sessionId: undefined,
      workspacePath: env.root,
      extraDirection: "",
      config,
      requestedAccountId: "default",
      createdWorkspaceDir: false,
      createdWorktrees: [],
      createdBranches: [],
      tmuxSessionCreated: false,
      restarted: false,
      warnings: [],
    });
  current = switched;
  await assert.rejects(launch, /end before launch/);
  assert.deepEqual(clear.mock.calls[0].arguments, [c.id, second.id, undefined]);
});

void test("a failed first open restores the session and allows another Codex session", async () => {
  const c = await failedStart();
  assert.equal(c.session().provider, c.before.provider);
  assert.equal(c.session().runtime, c.before.runtime);
  assert.equal(c.session().agentLabel, c.before.agentLabel);
  await startSession(c.id, "", config, { ...choice, newSession: true });
  const second = c.session().id;
  assert.notEqual(second, c.before.id);
  await stopStream(second);
  await store.markSessionLost(c.id, second);
  await startSession(c.id, "", config);
  assert.equal(c.read().startError, null);
  await stopStream(second);
});

void test("failed relaunch keeps the thread stopped and resumable", async () => {
  const c = await started();
  const thread = agentSessionId(c.session());
  assert.ok(thread);
  await stopStream(c.key);
  await store.markSessionLost(c.id, c.key);
  await flush();
  failStart.add(c.key);
  await startSession(c.id, "", config);
  assert.ok(c.read().startError);
  assert.equal(c.session().state, "stopped");
  assert.equal(agentSessionId(c.session()), thread);
});

void test("cleanup warns about an unverified process group and removes the workspace", async () => {
  const c = await started();
  const path = c.session().workspacePath!;
  assert.ok(existsSync(path));
  await flush();
  failStop.add(c.key);
  await cleanupWorkspace(c.id, c.key, { force: true });
  assert.match(c.session().cleanupWarning ?? "", /Codex process group/);
  assert.equal(existsSync(path), false);
});

void test("reset reports the leftover process group and preserves the workspace for retry", async () => {
  const c = await started();
  await flush();
  failStop.add(c.key);
  const result = await resetCard(c.id);
  assert.ok(!result.ok);
  assert.equal(result.status, 500);
  assert.match(result.error, /Codex process group/);
  assert.ok(existsSync(c.session().workspacePath!));
  assert.deepEqual(await resetCard(c.id), { ok: true });
});

void test("Stop on Done retries an unverified process group", async () => {
  const c = await started();
  await store.moveCardManual(c.id, "done");
  await flush();
  failStop.add(c.key);
  await assert.rejects(stopDoneSession(c.id), /Codex process group/);
  await stopDoneSession(c.id);
  assert.equal(c.session().state, "stopped");
  assert.equal(stops.filter((id) => id === c.key).length, 2);
});

void test("Done, workspace deletion and shutdown each close the card app-server", async () => {
  const board = store.getBoard(DEFAULT_BOARD_KEY)!;
  await store.setBoardPolicy(DEFAULT_BOARD_KEY, {
    ...board.policy,
    sessionRuntime: "stream",
  });
  const done = await started();
  await openView(done);
  await store.moveCardManual(done.id, "done");
  await stopDoneCard(done.id);
  const deleted = await started();
  await openView(deleted);
  await cleanupWorkspace(deleted.id, deleted.key, { force: true });
  const live = await started();
  await openView(live);
  const reset = await started();
  await openView(reset);
  assert.deepEqual(await resetCard(reset.id), { ok: true });
  assert.deepEqual([...views.keys()], [live.key]);
  await stopAllStreams();
  assert.equal(views.size, 0);
  for (const { key } of [done, deleted, live])
    assert.equal(stops.filter((id) => id === key).length, 1);
});
