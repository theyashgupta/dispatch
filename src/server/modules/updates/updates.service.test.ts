import test, { after } from "node:test";
import assert from "node:assert/strict";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
after(env.cleanup);
const { autoUpdateTick, updateTools, updateInstalling, readOutcome } =
  await import("./updates.service.js");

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
  Object.assign(updateTools, {
    settings: () => ({ updateMode: mode, installMode, hasService: plist }),
    status: () =>
      Promise.resolve({
        current: "4.17.0",
        latest,
        updateAvailable: true,
        installMode,
      }),
    sessions: () => Promise.resolve([{ turn }]),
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

test("a send during sampling cancels a manual install and the hold covers all runtimes", async () => {
  const { manualUpdate, admitTurn, withTurnAdmission } =
    await import("./updates.service.js");
  const { createChat, sendChatInput } = await import("../chats/index.js");
  const { runAgain, reReview, startReview } =
    await import("../../services/orchestration/pr-review-session.js");
  const { userSendInput } =
    await import("../../services/orchestration/session-input.js");
  const { store } = await import("../../store/board.store.js");
  const { DEFAULT_BOARD_KEY } = await import("../../../shared/board-key.js");
  await store.load();
  const card = await store.createLocalCard(DEFAULT_BOARD_KEY, "idle", "");
  updateTools.install = () => Promise.resolve({ ok: false, command: "manual" });
  updateTools.active = () => false;
  updateTools.reviews = () => Promise.resolve([]);
  updateTools.sessions = () => {
    admitTurn();
    return Promise.resolve([]);
  };
  await assert.rejects(manualUpdate(), { code: "update-busy" });
  updateTools.sessions = () => Promise.resolve([]);
  await withTurnAdmission(async () => {
    await assert.rejects(manualUpdate(), { code: "update-busy" });
  });
  updateTools.install = async () => {
    const refusal = { code: "update-installing", status: 409 };
    await assert.rejects(
      createChat({
        permissionMode: "ask",
        text: "draft",
        fromCardId: "unknown",
      }),
      refusal,
    );
    await assert.rejects(sendChatInput("chat", "hello", []), refusal);
    await assert.rejects(userSendInput(card, "hello"), refusal);
    await assert.rejects(runAgain("review"), refusal);
    await assert.rejects(reReview("review"), refusal);
    await assert.rejects(
      startReview({
        owner: "acme",
        repo: "web",
        number: 1,
        playbook: "own",
        model: "opus",
        effort: "high",
        capUsd: 5,
      }),
      refusal,
    );
    await assert.rejects(manualUpdate(), { code: "update-busy" });
    return { ok: true, version: "4.19.0" };
  };
  assert.equal((await manualUpdate()).ok, true);
  assert.equal(updateInstalling(), false);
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
    sessions: () => Promise.resolve([]),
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
