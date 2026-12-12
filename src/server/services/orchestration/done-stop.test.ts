import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY } from "../../../shared/board-key.js";
import { ConflictError } from "../../shared/errors/index.js";

const env = isolateEnv();
const { store } = await import("../../store/board.store.js");
const { doneStopTools, stopDoneCard, stopDoneSession } =
  await import("./done-stop.js");
const { streamTools } = await import("./cleanup.js");
await store.load();
after(() => env.cleanup());

const calls: string[] = [];
const events: string[] = [];
store.on("activity", (event: { type: string }) => events.push(event.type));
let gate: Promise<void> | null = null;

Object.assign(doneStopTools, {
  find: (workspacePath: string, tmuxSession: string) => {
    calls.push(`find ${tmuxSession} ${workspacePath}`);
    return Promise.resolve([4001, 4002]);
  },
  kill: async (tmuxSession: string | undefined) => {
    calls.push(`kill ${tmuxSession}`);
    if (gate) await gate;
  },
  terminate: (pids: number[]) => {
    calls.push(`terminate ${pids.join(",")}`);
    return Promise.resolve();
  },
});

interface Fixture {
  id: string;
  dirs: string[];
  names: string[];
}

/** A card with `count` live sessions, each with a workspace folder holding one file. */
async function liveCard(title: string, count = 1): Promise<Fixture> {
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, title, "");
  const dirs: string[] = [];
  const names: string[] = [];
  for (let i = 1; i <= count; i++) {
    const dir = path.join(env.root, `${title}-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "work.txt"), `keep ${title} ${i}`);
    dirs.push(dir);
    names.push(`dsp-${title}-${i}`);
    const reserved =
      i === 1
        ? undefined
        : await store.reserveNewSession(
            created.id,
            store.getCard(created.id)!.identifier,
          );
    await store.completeStart(created.id, reserved?.sessionId, {
      workspacePath: dir,
      tmuxSession: names[i - 1],
      branch: `${title}-${i}`,
    });
  }
  return { id: created.id, dirs, names };
}

const reset = () => {
  calls.length = 0;
  events.length = 0;
};

void test("a Done card with three sessions stops them all, siblings first and the active one last, and keeps every file", async () => {
  reset();
  const fx = await liveCard("multi", 3);
  await store.moveCardManual(fx.id, "done");
  const before = store.getCard(fx.id)!;
  const active = before.activeSessionId!;
  const activeName = before.sessions!.find(
    (s) => s.id === active,
  )!.tmuxSession!;
  const dueAt = before.sessions!.map((s) => [s.id, s.cleanupDueAt]);
  assert.ok(dueAt.every(([, due]) => typeof due === "number"));
  events.length = 0;

  await stopDoneCard(fx.id);

  const kills = calls
    .filter((c) => c.startsWith("kill "))
    .map((c) => c.slice(5));
  assert.equal(kills.length, 3);
  assert.equal(kills.at(-1), activeName);
  assert.deepEqual([...kills].sort(), [...fx.names].sort());
  assert.ok(calls.includes("terminate 4001,4002"));
  const after = store.getCard(fx.id)!;
  assert.equal(after.column, "done");
  assert.equal(after.activeSessionId, active);
  assert.equal(after.tmuxSession, undefined);
  assert.equal(after.sessionLost, true);
  for (const s of after.sessions ?? []) {
    assert.equal(s.state, "stopped");
    assert.equal(s.tmuxSession, undefined);
    assert.equal(s.ttydPort, undefined);
    assert.ok(s.workspacePath);
  }
  assert.deepEqual(
    after.sessions!.map((s) => [s.id, s.cleanupDueAt]),
    dueAt,
  );
  assert.ok(!events.includes("session_lost"));
  fx.dirs.forEach((dir, i) => {
    assert.equal(
      fs.readFileSync(path.join(dir, "work.txt"), "utf8"),
      `keep multi ${i + 1}`,
    );
  });
});

void test("each session collects its pids before its processes are killed and ends them after", async () => {
  reset();
  const fx = await liveCard("order");
  await store.moveCardManual(fx.id, "done");
  await stopDoneCard(fx.id);
  assert.deepEqual(
    calls.map((c) => c.split(" ")[0]),
    ["find", "kill", "terminate"],
  );
});

void test("a card outside Done is left alone", async () => {
  reset();
  const fx = await liveCard("running");
  await stopDoneCard(fx.id);
  assert.deepEqual(calls, []);
  const card = store.getCard(fx.id)!;
  assert.equal(card.tmuxSession, fx.names[0]);
  assert.notEqual(card.sessions![0].state, "stopped");
});

void test("a card with no live session makes no call", async () => {
  reset();
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "bare", "");
  await store.moveCardManual(created.id, "done");
  await stopDoneCard(created.id);
  assert.deepEqual(calls, []);
});

void test("a second call while a stop runs waits for it and stops once", async () => {
  reset();
  const fx = await liveCard("twice");
  await store.moveCardManual(fx.id, "done");
  let release!: () => void;
  gate = new Promise((resolve) => {
    release = resolve;
  });
  const first = stopDoneCard(fx.id);
  const second = stopDoneCard(fx.id);
  release();
  await Promise.all([first, second]);
  gate = null;
  assert.equal(calls.filter((c) => c.startsWith("kill ")).length, 1);
  assert.equal(store.getCard(fx.id)?.sessions?.[0].state, "stopped");
});

void test("stopDoneSession answers 409 outside Done and for a card without a live session, and stops a live Done card", async () => {
  reset();
  const fx = await liveCard("manual");
  await assert.rejects(
    stopDoneSession(fx.id),
    (err) => err instanceof ConflictError,
  );
  await store.moveCardManual(fx.id, "done");
  await stopDoneSession(fx.id);
  assert.equal(store.getCard(fx.id)?.sessions?.[0].state, "stopped");
  await assert.rejects(
    stopDoneSession(fx.id),
    (err) =>
      err instanceof ConflictError && err.code === "card has no live session",
  );
});

void test("a restart of a stopped Done card keeps the column and the cleanup date and leaves stopped", async () => {
  reset();
  const fx = await liveCard("restart");
  await store.moveCardManual(fx.id, "done");
  const dueAt = store.getCard(fx.id)!.cleanupDueAt;
  await stopDoneCard(fx.id);
  const sessionId = store.getCard(fx.id)!.activeSessionId!;
  assert.equal(store.getCard(fx.id)?.sessions?.[0].state, "stopped");

  await store.resumeSession(fx.id, { session: fx.names[0] }, sessionId);

  const card = store.getCard(fx.id)!;
  assert.equal(card.column, "done");
  assert.equal(card.cleanupDueAt, dueAt);
  assert.equal(card.sessionLost, false);
  assert.equal(card.tmuxSession, fx.names[0]);
  assert.equal(card.sessions![0].state, undefined);
});

void test("leaving Done turns a stopped session into lost and a resume then works", async () => {
  reset();
  const fx = await liveCard("leave");
  await store.moveCardManual(fx.id, "done");
  await stopDoneCard(fx.id);
  await store.moveCardManual(fx.id, "in_progress");
  const card = store.getCard(fx.id)!;
  assert.equal(card.column, "in_progress");
  assert.equal(card.sessions![0].state, "lost");
  assert.equal(card.sessions![0].cleanupDueAt, undefined);
  assert.equal(card.sessionLost, true);

  await store.resumeSession(
    fx.id,
    { session: fx.names[0] },
    card.activeSessionId,
  );

  const resumed = store.getCard(fx.id)!;
  assert.equal(resumed.sessionLost, false);
  assert.equal(resumed.tmuxSession, fx.names[0]);
});

void test("a session is marked stopped before its kill, and a late state write cannot overwrite it", async () => {
  reset();
  const fx = await liveCard("order");
  await store.moveCardManual(fx.id, "done");
  const sessionId = store.getCard(fx.id)!.activeSessionId!;
  const seen: (string | undefined)[] = [];
  const kill = doneStopTools.kill;
  doneStopTools.kill = (tmuxSession) => {
    seen.push(
      store.getCard(fx.id)!.sessions!.find((s) => s.id === sessionId)!.state,
    );
    return kill(tmuxSession);
  };
  try {
    await stopDoneCard(fx.id);
  } finally {
    doneStopTools.kill = kill;
  }
  assert.deepEqual(seen, ["stopped"]);
  assert.equal(store.getCard(fx.id)!.tmuxSession, undefined);

  const written = await store.setSessionStateIfSession(
    fx.id,
    sessionId,
    "working",
  );
  assert.equal(written, false);
  assert.equal(
    store.getCard(fx.id)!.sessions!.find((s) => s.id === sessionId)!.state,
    "stopped",
  );
});

void test("a card that leaves Done while its pids are read keeps its live session and nothing is killed", async () => {
  reset();
  const fx = await liveCard("leaves");
  await store.moveCardManual(fx.id, "done");
  const find = doneStopTools.find;
  doneStopTools.find = async (workspacePath, tmuxSession) => {
    await store.moveCardManual(fx.id, "in_progress");
    return find(workspacePath, tmuxSession);
  };
  try {
    await stopDoneCard(fx.id);
  } finally {
    doneStopTools.find = find;
  }
  assert.ok(!calls.some((c) => c.startsWith("kill ")));
  assert.ok(!calls.some((c) => c.startsWith("terminate ")));
  const card = store.getCard(fx.id)!;
  assert.equal(card.column, "in_progress");
  assert.equal(card.tmuxSession, fx.names[0]);
  assert.notEqual(
    card.sessions!.find((s) => s.id === card.activeSessionId)!.state,
    "stopped",
  );
});

void test("stopDoneSession stops the process of a chat session with no tmux and marks it stopped", async () => {
  reset();
  const created = await store.createLocalCard(DEFAULT_BOARD_KEY, "chat", "");
  const dir = path.join(env.root, "chat-ws");
  fs.mkdirSync(dir, { recursive: true });
  await store.completeStart(created.id, undefined, {
    workspacePath: dir,
    tmuxSession: undefined,
    branch: "chat",
  });
  const sessionId = store.getCard(created.id)!.activeSessionId!;
  await store.setSessionRuntime(created.id, sessionId, "stream");
  await store.moveCardManual(created.id, "done");
  const stopped: string[] = [];
  const real = streamTools.stop;
  streamTools.stop = (id) => {
    stopped.push(id);
    return Promise.resolve();
  };
  try {
    await stopDoneSession(created.id);
  } finally {
    streamTools.stop = real;
  }
  assert.deepEqual(stopped, [sessionId]);
  assert.ok(!calls.some((c) => c.startsWith("kill ")));
  const session = store
    .getCard(created.id)!
    .sessions!.find((s) => s.id === sessionId)!;
  assert.equal(session.state, "stopped");
  assert.ok(fs.existsSync(dir));
});
