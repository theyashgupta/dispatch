import {
  utimesSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
} from "node:fs";
import { installFakeTmux } from "../../test-support/fake-tmux.js";
import test, { after, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";
import { urlHost } from "../../test-support/url-host.js";

const env = isolateEnv();
after(env.cleanup);
const fake = installFakeTmux(env);
const { UPDATE_CACHE_PATH, UPDATE_MARKER_PATH, UPDATE_OUTCOME_PATH } =
  await import("../../shared/config/index.js");
const { autoUpdateTick, updateTools, updateInstalling, readOutcome } =
  await import("./updates.service.js");

const { checkForUpdate, readCurrentVersion } =
  await import("../../services/orchestration/update.js");
const idleStatus = updateTools.status;
const now = Date.parse("2026-12-18T12:00:00Z");

function fetchRelease(url: string | URL | Request) {
  return Promise.resolve(
    Response.json(
      urlHost(url) === "registry.npmjs.org"
        ? { version: "91.0.0" }
        : { name: "New release" },
    ),
  );
}

function cacheRelease() {
  writeFileSync(
    UPDATE_CACHE_PATH,
    JSON.stringify({
      latestSeen: "90.0.0",
      checkedFrom: readCurrentVersion(),
      lastCheckedAt: new Date(now).toISOString(),
      latestSummary: "Old release",
    }),
  );
}

const noSessions = () => Promise.resolve([]);
const sampleSessions = mock.method(updateTools, "sessions", noSessions);
beforeEach(() => sampleSessions.mock.mockImplementation(noSessions));
after(() => sampleSessions.mock.restore());

test("only eligible idle installs run and failure blocks the same release", async () => {
  let mode = "tell",
    turn = "idle",
    review = "done",
    latest = "4.18.0",
    installMode = "global";
  let starting = false,
    plist = true,
    installs = 0,
    exits = 0,
    spawned = 0;
  sampleSessions.mock.mockImplementation(() => Promise.resolve([{ turn }]));
  Object.assign(updateTools, {
    settings: () => ({ updateMode: mode, installMode, hasService: plist }),
    status: () =>
      Promise.resolve({
        current: "4.17.0",
        latest,
        updateAvailable: true,
        installMode,
      }),
    reviews: () => Promise.resolve([{ runs: [{ status: review }] }]),
    active: () => starting,
    install: async () => {
      installs++;
      assert.ok(updateInstalling());
      await autoUpdateTick();
      const { sendStream } =
        await import("../../services/orchestration/stream-session.js");
      await assert.rejects(sendStream("card", "session", "text"), {
        status: 409,
        code: "update-installing",
      });
      return installs === 1
        ? { ok: false, command: "manual" }
        : { ok: true, version: latest };
    },
    restore: () => Promise.resolve(false),
    spawn: (path: string) => {
      assert.match(path, /restart-watch\.(js|ts)$/);
      spawned++;
      return Promise.resolve();
    },
    exit: () => {
      exits++;
      return Promise.resolve();
    },
  });
  await autoUpdateTick();
  mode = "off";
  await autoUpdateTick();
  mode = "idle";
  plist = false;
  await autoUpdateTick();
  plist = true;
  installMode = "npx";
  await autoUpdateTick();
  installMode = "global";
  for (turn of ["busy", "limit", "unknown"]) await autoUpdateTick();
  turn = "idle";
  for (review of ["starting", "running"]) await autoUpdateTick();
  review = "done";
  starting = true;
  await autoUpdateTick();
  assert.equal(installs, 0);
  starting = false;
  await autoUpdateTick();
  assert.equal(installs, 1);
  assert.equal(exits, 0);
  assert.equal(updateInstalling(), false);
  const failed = readOutcome();
  assert.ok(failed && !failed.ok);
  assert.equal(failed.error, "install-failed");
  assert.equal(failed.to, "4.18.0");
  await autoUpdateTick();
  assert.equal(installs, 1);
  latest = "4.19.0";
  await autoUpdateTick();
  assert.equal(installs, 2);
  assert.equal(exits, 1);
  assert.equal(spawned, 1);
});

test("only the intended build can confirm boot", async () => {
  const { readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const { UPDATE_MARKER_PATH } = await import("../../shared/config/index.js");
  const { readCurrentVersion } =
    await import("../../services/orchestration/update.js");
  const { markBooted } = await import("./updates.service.js");
  const write = (to: string) =>
    writeFileSync(
      UPDATE_MARKER_PATH,
      JSON.stringify({ from: "4.16.0", to, startedAt: "start" }),
    );
  const read = () =>
    JSON.parse(readFileSync(UPDATE_MARKER_PATH, "utf8")) as {
      bootedAt?: string;
    };
  write("9.99.0");
  markBooted();
  assert.equal(read().bootedAt, undefined);
  write(readCurrentVersion());
  updateTools.now = () => "confirmed";
  markBooted();
  assert.equal(read().bootedAt, "confirmed");
  rmSync(UPDATE_MARKER_PATH);
});

test("manual installs serialize writes without blocking user or background work", async () => {
  setup();
  const { manualUpdate, admitTurn, backgroundTurn } =
    await import("./updates.service.js");
  updateTools.settings = () => ({
    updateMode: "tell",
    installMode: "global",
    hasService: true,
  });
  sampleSessions.mock.mockImplementation(() =>
    Promise.resolve([{ turn: "busy" }]),
  );
  updateTools.install = async () => {
    assert.equal(updateInstalling(), false);
    admitTurn();
    assert.equal(backgroundTurn(), undefined);
    await assert.rejects(manualUpdate(), { code: "update-busy" });
    return { ok: true, version: "4.19.0" };
  };
  assert.equal((await manualUpdate()).ok, true);
  assert.equal(updateInstalling(), false);
});

test("automatic restarts immediately refuse typed sends and user review starts", async () => {
  setup();
  const { runAgain, reReview, startReview, sendReviewInput } =
    await import("../../services/orchestration/pr-review-session.js");
  const { createChat, sendChatInput } = await import("../chats/index.js");
  const { userSendInput } =
    await import("../../services/orchestration/session-input.js");
  const { store } = await import("../../store/board.store.js");
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  await store.load();
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "idle", "");
  const results: string[] = [];
  updateTools.install = async () => {
    const actions = [
      createChat({
        permissionMode: "ask",
        text: "draft",
        fromCardId: "unknown",
      }),
      sendChatInput("chat", "hello", []),
      userSendInput(card, "hello"),
      sendReviewInput("review", "hello", []),
      runAgain("absent"),
      reReview("absent"),
      startReview({
        owner: "acme",
        repo: "api",
        number: 12,
        playbook: "review",
        model: "opus",
        effort: "high",
        capUsd: 1,
      }),
    ];
    for (const action of actions) {
      void action.then(
        () => results.push("accepted"),
        (error: { status: number; code: string }) =>
          results.push(`${error.status} ${error.code}`),
      );
    }
    await new Promise<void>((resolve) => setImmediate(resolve));
    return { ok: false, command: "manual" };
  };
  await autoUpdateTick();
  assert.deepEqual(results, Array(7).fill("409 update-installing"));
});

test("watcher startup failure restores the old package before releasing the hold", async () => {
  const calls: string[] = [];
  Object.assign(updateTools, {
    settings: () => ({
      updateMode: "idle",
      installMode: "global",
      hasService: true,
    }),
    status: () =>
      Promise.resolve({
        current: "4.18.0",
        latest: "4.20.0",
        updateAvailable: true,
        installMode: "global",
      }),
    reviews: () => Promise.resolve([]),
    active: () => false,
    install: () => Promise.resolve({ ok: true, version: "4.20.0" }),
    spawn: () => {
      return Promise.reject(new Error("worker-start-failed"));
    },
    restore: (version: string) => {
      calls.push(version);
      return Promise.resolve(true);
    },
    exit: () => {
      calls.push("exit");
      return Promise.resolve();
    },
  });
  await autoUpdateTick();
  assert.deepEqual(calls, ["4.18.0"]);
  const outcome = readOutcome();
  assert.ok(outcome && !outcome.ok);
  assert.equal(outcome.rolledBackTo, "4.18.0");
  assert.equal(updateInstalling(), false);
});

function setup() {
  for (const file of [UPDATE_MARKER_PATH, UPDATE_OUTCOME_PATH])
    rmSync(file, { force: true });
  const calls: string[] = [];
  Object.assign(updateTools, {
    now: () => "2026-12-18T12:00:00Z",
    settings: () => ({
      updateMode: "idle",
      installMode: "global",
      hasService: true,
    }),
    status: () =>
      Promise.resolve({
        current: "4.18.0",
        latest: "4.19.0",
        installMode: "global",
        updateAvailable: true,
      }),
    reviews: () => Promise.resolve([]),
    active: () => false,
    install: () => {
      calls.push("install");
      return Promise.resolve({ ok: true, version: "4.19.1" });
    },
    spawn: () => {
      calls.push("spawn");
      return Promise.resolve();
    },
    restore: () => {
      calls.push("restore");
      return Promise.resolve(true);
    },
    exit: () => {
      calls.push("exit");
      return Promise.resolve();
    },
  });
  return calls;
}

test("idle ticks refresh hourly while the web still accepts the daily cache", async (t) => {
  setup();
  updateTools.status = idleStatus;
  t.mock.timers.enable({ apis: ["Date"], now });
  cacheRelease();
  const fetches = t.mock.method(globalThis, "fetch", fetchRelease);
  t.mock.timers.tick(60 * 60 * 1000 - 1);
  await autoUpdateTick();
  t.mock.timers.tick(1);
  assert.equal((await checkForUpdate({ liveCheck: false })).latest, "90.0.0");
  assert.equal(fetches.mock.callCount(), 0);
  await autoUpdateTick();
  assert.equal((await checkForUpdate({ liveCheck: false })).latest, "91.0.0");
  t.mock.timers.tick(5 * 60 * 1000);
  await autoUpdateTick();
  assert.equal(fetches.mock.callCount(), 2);
});

for (const mode of ["manual", "automatic"]) {
  test(`a successful ${mode} install invalidates the web cache`, async (t) => {
    const calls = setup();
    const { manualUpdate } = await import("./updates.service.js");
    t.mock.timers.enable({ apis: ["Date"], now });
    cacheRelease();
    t.mock.method(globalThis, "fetch", fetchRelease);
    if (mode === "manual") await manualUpdate();
    else await autoUpdateTick();
    assert.ok(calls.includes("install"));
    const refreshed = await checkForUpdate({ liveCheck: false });
    assert.equal(refreshed.latest, "91.0.0");
    assert.equal(refreshed.summary, "New release");
  });
}

test("a check started before installation cannot repopulate the cache afterward", async (t) => {
  setup();
  const { manualUpdate } = await import("./updates.service.js");
  t.mock.timers.enable({ apis: ["Date"], now });
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    respond = resolve;
  });
  t.mock.method(globalThis, "fetch", (url: string | URL | Request) =>
    urlHost(url) === "registry.npmjs.org"
      ? pending
      : Promise.resolve(Response.json({ name: "Old release" })),
  );
  const checking = checkForUpdate({ liveCheck: true });
  await manualUpdate();
  respond(Response.json({ version: "90.0.0" }));
  assert.equal((await checking).latest, null);
  assert.equal(existsSync(UPDATE_CACHE_PATH), false);
});

test("a deferred restart reuses the installed patch after refreshing the registry", async () => {
  const calls = setup();
  sampleSessions.mock.mockImplementation(() =>
    Promise.resolve(calls.includes("spawn") ? [{ turn: "busy" }] : []),
  );
  await autoUpdateTick();
  const original = updateTools.status;
  updateTools.status = async () => ({
    ...(await original()),
    latest: "4.19.1",
  });
  sampleSessions.mock.mockImplementation(noSessions);
  await autoUpdateTick();
  assert.deepEqual(calls, ["install", "spawn", "spawn", "exit"]);
});

test("a recent marker protects the watcher but an abandoned marker expires", async () => {
  const calls = setup();
  for (const startedAt of ["2026-12-18T11:58:01Z", "2026-12-18T11:00:00Z"]) {
    writeFileSync(
      UPDATE_MARKER_PATH,
      JSON.stringify({ from: "4.17.0", to: "4.18.0", startedAt }),
    );
    utimesSync(UPDATE_MARKER_PATH, new Date(startedAt), new Date(startedAt));
    await autoUpdateTick();
  }
  assert.deepEqual(calls, ["install", "spawn", "exit"]);
});

test("a live watcher protects the entire restore and refreshes its deadline", async () => {
  const calls = setup();
  const { manualUpdate } = await import("./updates.service.js");
  for (const marker of [
    { startedAt: "2026-12-18T11:53:00Z" },
    { startedAt: "2026-12-18T10:00:00Z", heartbeatAt: "2026-12-18T11:59:30Z" },
  ]) {
    writeFileSync(
      UPDATE_MARKER_PATH,
      JSON.stringify({
        startedAt: marker.startedAt,
        from: "4.18.0",
        to: "4.19.0",
      }),
    );
    const touched = new Date(marker.heartbeatAt ?? marker.startedAt);
    utimesSync(UPDATE_MARKER_PATH, touched, touched);
    await autoUpdateTick();
    await assert.rejects(manualUpdate(), { code: "update-busy" });
    assert.deepEqual(calls, []);
    assert.equal(existsSync(UPDATE_MARKER_PATH), true);
  }
});

test("work arriving during watcher startup defers exit until the next idle tick", async () => {
  const calls = setup();
  sampleSessions.mock.mockImplementation(() =>
    Promise.resolve(calls.includes("spawn") ? [{ turn: "busy" }] : []),
  );
  await autoUpdateTick();
  assert.deepEqual(calls, ["install", "spawn"]);
  assert.equal(updateInstalling(), false);
  assert.equal(existsSync(UPDATE_MARKER_PATH), false);
  assert.equal(readOutcome(), null);
  sampleSessions.mock.mockImplementation(noSessions);
  await autoUpdateTick();
  assert.deepEqual(calls, ["install", "spawn", "spawn", "exit"]);
});

test("a newer installed patch failing startup blocks the cached release too", async () => {
  const calls = setup();
  updateTools.spawn = () => Promise.reject(new Error("failed"));
  await autoUpdateTick();
  await autoUpdateTick();
  assert.equal(readOutcome()?.to, "4.19.1");
  assert.deepEqual(calls, ["install", "restore"]);
});

test("a user turn arriving during the idle sample prevents automatic installation", async () => {
  const calls = setup();
  const { admitTurn, withTurnAdmission } = await import("./updates.service.js");
  sampleSessions.mock.mockImplementationOnce(() => {
    admitTurn();
    return noSessions();
  });
  await autoUpdateTick();
  await withTurnAdmission(autoUpdateTick);
  assert.deepEqual(calls, []);
});

test("a turn-end account move waits for the installer and then clears the queued choice", async () => {
  setup();
  const { store } = await import("../../store/board.store.js");
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  const { runPendingMove } =
    await import("../../services/orchestration/session-account-apply.js");
  await store.load();
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "held-move", "");
  await store.completeStart(card.id, undefined, {
    workspacePath: env.root,
    tmuxSession: "held-move",
    branch: "held-move",
    claudeAccountId: "default",
  });
  const id = store.getCard(card.id)!.activeSessionId!;
  await store.setPendingAccount(card.id, id, "default");
  fake.reset();
  let early = false;
  let move: Promise<void> | undefined;
  updateTools.install = async () => {
    move = runPendingMove(card.id, id);
    await new Promise<void>((resolve) => setImmediate(resolve));
    early = existsSync(fake.state + "/calls.log");
    return { ok: false, command: "manual" };
  };
  await autoUpdateTick();
  assert.equal(early, false);
  assert.ok(move);
  await move;
  assert.match(readFileSync(fake.state + "/calls.log", "utf8"), /has-session/);
  assert.equal(
    store.getCard(card.id)?.sessions?.find((s) => s.id === id)
      ?.pendingClaudeAccountId,
    undefined,
  );
});

test("background moves, starts, resumes, stream sends and busy locks wait out an install", async () => {
  const calls = setup();
  const { moveSessionAccount } =
    await import("../../services/orchestration/session-account-move.js");
  const { startSession } =
    await import("../../services/orchestration/start-session.js");
  const { resumeSession } =
    await import("../../services/orchestration/resume-session.js");
  const { sendStream } =
    await import("../../services/orchestration/stream-session.js");
  const { withCardBusy } =
    await import("../../services/orchestration/session-input.js");
  const { store } = await import("../../store/board.store.js");
  await store.load();
  let work: Promise<PromiseSettledResult<unknown>[]> | undefined;
  updateTools.install = () => {
    work = Promise.allSettled([
      moveSessionAccount("absent", "default"),
      startSession("absent", "", {} as Parameters<typeof startSession>[2]),
      resumeSession("absent"),
      sendStream("absent", "none", "system", true),
      withCardBusy("test", () => {
        calls.push("lock");
        return Promise.resolve();
      }),
    ]);
    return Promise.resolve({ ok: false, command: "manual" });
  };
  await autoUpdateTick();
  assert.ok(work);
  const outcomes = await work;
  assert.equal(outcomes[0]?.status, "fulfilled");
  for (const result of outcomes)
    if (result.status === "rejected")
      assert.notEqual(
        (result.reason as { code: string }).code,
        "update-installing",
      );
  assert.deepEqual(calls, ["lock"]);
});

test("a typed send is pending during validation before the card lock", async () => {
  const calls = setup();
  const { userSendInput, cardInputBusy } =
    await import("../../services/orchestration/session-input.js");
  const { store } = await import("../../store/board.store.js");
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  await store.load();
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "validating", "");
  const refused = assert.rejects(userSendInput(card, "/invalid-command"));
  assert.equal(cardInputBusy(), false);
  await autoUpdateTick();
  await refused;
  assert.deepEqual(calls, []);
});

test("a tick after typing waits through Enter", async () => {
  const calls = setup();
  const { sendLine } =
    await import("../../services/orchestration/supervisor-send.js");
  const { store } = await import("../../store/board.store.js");
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  await store.load();
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "typing", "");
  fake.reset({ pane: "──────\n❯ \n──────\n? for shortcuts\n" });
  const log = () => readFileSync(fake.state + "/calls.log", "utf8");
  let tick: Promise<void> | undefined;
  await sendLine(
    card,
    { id: "test", createdAt: "", updatedAt: "", tmuxSession: "test" },
    "continue",
    "system",
    {
      readyMs: 0,
      pollMs: 0,
      confirmMs: 0,
      get settleMs() {
        assert.match(log(), /continue/);
        assert.doesNotMatch(log(), /Enter/);
        tick = autoUpdateTick();
        return 0;
      },
    },
    () => Promise.resolve(null),
  );
  assert.ok(tick);
  await tick;
  assert.deepEqual(calls, []);
  assert.match(log(), /continue[\s\S]*Enter/);
  await autoUpdateTick();
  assert.deepEqual(calls, ["install", "spawn", "exit"]);
});

test("supervisor delivery waits out an install and keeps another install out through Enter", async () => {
  const calls = setup();
  const { sendLine } =
    await import("../../services/orchestration/supervisor-send.js");
  const { store } = await import("../../store/board.store.js");
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  await store.load();
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "send", "");
  const session = {
    id: "test",
    createdAt: "",
    updatedAt: "",
    tmuxSession: "test",
  };
  fake.reset({ pane: "──────\n❯ \n──────\n? for shortcuts\n" });
  let send: ReturnType<typeof sendLine> | undefined;
  updateTools.install = () => {
    calls.push("install");
    send = sendLine(
      card,
      session,
      "continue",
      "system",
      { readyMs: 0, settleMs: 0, confirmMs: 0, pollMs: 0 },
      async () => {
        await autoUpdateTick();
        return null;
      },
    );
    return Promise.resolve({ ok: true, version: "4.19.1" });
  };
  await autoUpdateTick();
  await send;
  assert.deepEqual(calls, ["install"]);
  assert.match(
    readFileSync(fake.state + "/calls.log", "utf8"),
    /continue[\s\S]*Enter/,
  );
});

test("only the replacement process can publish its pid before boot finishes", async () => {
  setup();
  const { markStarting } = await import("./updates.service.js");
  const { readCurrentVersion } =
    await import("../../services/orchestration/update.js");
  writeFileSync(
    UPDATE_MARKER_PATH,
    JSON.stringify({
      from: "4.16.0",
      to: readCurrentVersion(),
      startedAt: updateTools.now(),
    }),
  );
  markStarting();
  const marker = JSON.parse(readFileSync(UPDATE_MARKER_PATH, "utf8")) as {
    pid?: number;
    bootedAt?: string;
  };
  assert.equal(marker.pid, process.pid);
  assert.equal(marker.bootedAt, undefined);
});
