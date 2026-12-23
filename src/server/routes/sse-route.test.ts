import test, { after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { Server } from "node:http";
import type { Request, Response } from "express";
import type {
  ActivityEvent,
  BoardKey,
  BoardSnapshot,
  EventType,
  TunnelState,
} from "../../shared/types.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";
import { DONE_PAGE_SIZE } from "../../shared/done-limit.js";
import { isolateEnv, waitFor } from "../test-support/fixtures.js";
import { startedGroup } from "../test-support/group-fixtures.js";

const env = isolateEnv();
const { store } = await import("../store/board.store.js");
const express = (await import("express")).default;
const { sseHandler, sseRouter } = await import("./sse.route.js");
const { setOrchestrationConfig } = await import("../shared/config/index.js");
const { tunnelEmitter } = await import("../services/orchestration/tunnel.js");
const { unwindGroup } = await import("../modules/archive/index.js");
const { recordSample } =
  await import("../services/orchestration/memory-governor.js");
const { memorySample } = await import("../test-support/memory-fixtures.js");

function key(value: string): BoardKey {
  const parsed = parseBoardKey(value);
  assert.ok(parsed, value);
  return parsed;
}

const ACME = key("ACME");
const BETA = key("BETA");
const LOCAL = DEFAULT_BOARD_KEY;

setOrchestrationConfig({ linearApiKey: "" });
await store.load();
for (const [board, name] of [
  [ACME, "Acme"],
  [BETA, "Beta"],
] as const) {
  await store.createBoard({
    key: board,
    name,
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
}
await store.setBoardArchived(BETA, true);

const localCard = await store.createLocalCard(LOCAL, "stream local", "");
const acmeCard = await store.createLocalCard(ACME, "stream acme", "");

const app = express();
app.use("/api", sseRouter);
const server: Server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api`;

const open: AbortController[] = [];

after(() => {
  for (const c of open) c.abort();
  server.close();
  server.closeAllConnections();
  env.cleanup();
});

interface Stream {
  status: number;
  text(): string;
  frames(): string[];
  snapshots(): BoardSnapshot[];
  until(probe: () => boolean, label: string): Promise<void>;
}

async function connect(query = ""): Promise<Stream> {
  const controller = new AbortController();
  open.push(controller);
  const res = await fetch(`${base}/stream${query}`, {
    signal: controller.signal,
  });
  let text = "";
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  void (async () => {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        text += decoder.decode(value, { stream: true });
      }
    } catch {
      return;
    }
  })();
  const frames = () => text.split("\n\n").filter((f) => f !== "");
  const stream: Stream = {
    status: res.status,
    text: () => text,
    frames,
    snapshots: () =>
      frames()
        .filter((f) => f.startsWith("data: {"))
        .map((f) => JSON.parse(f.slice("data: ".length)) as BoardSnapshot),
    until: (probe, label) =>
      waitFor(() => Promise.resolve(probe()), 3000, label),
  };
  await stream.until(() => stream.snapshots().length > 0, "first frame");
  return stream;
}

function cardIds(stream: Stream, index = 0): string[] {
  return stream.snapshots()[index].cards.map((c) => c.id);
}

test("two clients on two boards get disjoint snapshots", async () => {
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  assert.ok(cardIds(local).includes(localCard.id));
  assert.ok(!cardIds(local).includes(acmeCard.id));
  assert.ok(cardIds(acme).includes(acmeCard.id));
  assert.ok(!cardIds(acme).includes(localCard.id));
});

test("an orchestration event sends no SSE frame", async () => {
  const acme = await connect("?board=ACME");
  store.appendOrchestrationEvent({
    boardKey: ACME,
    cardId: acmeCard.id,
    sessionId: null,
    kind: "supervisor_action",
    data: {},
    ts: new Date().toISOString(),
  });
  const own = await store.createLocalCard(ACME, "after orchestration", "");
  await acme.until(() => acme.text().includes(own.id), "ACME activity");
  assert.equal(
    acme.frames().some((f) => f.startsWith("event: orchestration")),
    false,
  );
});

test("eleven clients add no store listener and raise no listener warning", async () => {
  const warnings: string[] = [];
  const onWarning = (warning: Error) => warnings.push(warning.name);
  process.on("warning", onWarning);
  const channels = ["change", "activity"];
  const before = channels.map((name) => store.listenerCount(name));
  for (let i = 0; i < 11; i++) await connect("?board=ACME");
  await new Promise((resolve) => setImmediate(resolve));
  process.off("warning", onWarning);
  assert.deepEqual(
    channels.map((name) => store.listenerCount(name)),
    before,
  );
  assert.deepEqual(warnings, []);
});

test("an activity of ACME reaches only the ACME client", async () => {
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  const created = await store.createLocalCard(ACME, "stream acme live", "");
  await acme.until(
    () =>
      acme.text().includes(`event: activity\ndata: {`) &&
      acme.text().includes(created.id),
    "ACME activity",
  );
  const own = await store.createLocalCard(LOCAL, "stream local live", "");
  await local.until(() => local.text().includes(own.id), "LOCAL activity");
  assert.ok(!local.text().includes(created.id));
  assert.ok(acme.text().includes(created.id));
  assert.ok(!acme.text().includes(own.id));
  const activities = (s: Stream) =>
    s.frames().filter((f) => f.startsWith("event: activity"));
  assert.ok(activities(local).length > 0);
  assert.ok(activities(local).every((f) => f.includes('"boardKey":"LOCAL"')));
  assert.ok(activities(acme).every((f) => f.includes('"boardKey":"ACME"')));
});

for (const [name, query] of [
  ["an unknown board", "?board=ZZZZ"],
  ["a malformed board", "?board=acme%21"],
  ["a repeated board", "?board=ACME&board=LOCAL"],
  ["an archived board", "?board=BETA"],
] as const) {
  test(`${name} falls back to LOCAL with no 4xx`, async () => {
    const stream = await connect(query);
    assert.equal(stream.status, 200);
    assert.ok(cardIds(stream).includes(localCard.id));
    assert.ok(!cardIds(stream).includes(acmeCard.id));
    assert.ok(stream.text().includes("event: tunnel"));
    const created = await store.createLocalCard(LOCAL, "fallback live", "");
    await stream.until(() => stream.text().includes(created.id), "LOCAL feed");
    await store.createLocalCard(ACME, "fallback acme live", "");
    await store.createLocalCard(LOCAL, "fallback tail", "");
    await stream.until(
      () => stream.text().includes("fallback tail"),
      "LOCAL tail",
    );
    assert.ok(!stream.text().includes("fallback acme live"));
  });
}

test("two clients on one board and one window share one serialized frame", async (t) => {
  const first = await connect(`?board=ACME&doneLimit=5`);
  const second = await connect(`?board=ACME&doneLimit=5`);
  const wider = await connect(`?board=ACME&doneLimit=7`);
  const local = await connect(`?board=LOCAL&doneLimit=5`);
  const all = [first, second, wider, local];
  const before = all.map((s) => s.snapshots().length);
  const snapshot = t.mock.method(store, "snapshot");
  await store.createLocalCard(ACME, "shared frame", "");
  await Promise.all(
    all.map((s, i) =>
      s.until(() => s.snapshots().length > before[i], `frame ${i}`),
    ),
  );
  const calls = snapshot.mock.calls.map((c) => c.arguments);
  const count = (board: BoardKey, doneLimit: number) =>
    calls.filter(([b, o]) => b === board && o?.doneLimit === doneLimit).length;
  assert.equal(count(ACME, 5), 1);
  assert.equal(count(ACME, 7), 1);
  assert.equal(count(LOCAL, 5), 1);
  const lastFrame = (s: Stream) =>
    s
      .frames()
      .filter((f) => f.startsWith("data: {"))
      .at(-1);
  assert.equal(lastFrame(first), lastFrame(second));
  assert.ok(lastFrame(first)!.includes("shared frame"));
  assert.ok(!lastFrame(local)!.includes("shared frame"));
});

test("a client with no board gets the first frame of today", async () => {
  const stream = await connect();
  const expected = `data: ${JSON.stringify(
    store.snapshot(LOCAL, { doneLimit: DONE_PAGE_SIZE }),
  )}\n\n`;
  assert.equal(stream.frames()[0] + "\n\n", expected);
  assert.ok(cardIds(stream).includes(localCard.id));
  assert.ok(!cardIds(stream).includes(acmeCard.id));
});

function activityFrames(stream: Stream): ActivityEvent[] {
  return stream
    .frames()
    .filter((f) => f.startsWith("event: activity\ndata: "))
    .map(
      (f) =>
        JSON.parse(f.slice("event: activity\ndata: ".length)) as ActivityEvent,
    );
}

test("the real mutations of a card on ACME send their activity frames to the ACME client only", async () => {
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  const card = await store.createLocalCard(ACME, "real mutations", "");
  await store.moveCardManual(card.id, "parked");
  const { g } = await startedGroup(store, { board: ACME });
  assert.equal((await unwindGroup(g.id, "todo")).ok, true);
  await acme.until(
    () => activityFrames(acme).some((e) => e.type === "group_unwound"),
    "ACME group_unwound",
  );
  const own = await store.createLocalCard(LOCAL, "real mutations local", "");
  await local.until(
    () => activityFrames(local).some((e) => e.cardId === own.id),
    "LOCAL tail",
  );
  const types = new Set(activityFrames(acme).map((e) => e.type));
  for (const type of [
    "local_created",
    "move_manual",
    "group_created",
    "session_start",
    "group_unwound",
  ] as const) {
    assert.ok(types.has(type), `ACME client got ${type}`);
  }
  assert.ok(activityFrames(acme).every((e) => e.boardKey === "ACME"));
  assert.deepEqual(
    activityFrames(local).filter((e) => e.boardKey !== "LOCAL"),
    [],
  );
  assert.ok(!local.text().includes("group_unwound"));
});

test("an activity event of every type on ACME reaches no LOCAL client and every ACME client", async () => {
  const everyType: Record<EventType, true> = {
    sync_in: true,
    move_manual: true,
    move_auto: true,
    status_needs_input: true,
    status_agent_done: true,
    status_done: true,
    session_start: true,
    session_resume: true,
    session_relaunch: true,
    session_lost: true,
    session_failed: true,
    resume_failed: true,
    cleanup: true,
    local_created: true,
    sync_out: true,
    group_created: true,
    group_unwound: true,
    group_restored: true,
    archive_deleted: true,
    session_reset: true,
    item_promoted: true,
    linear_state_pushed: true,
    card_board_moved: true,
    board_deleted: true,
  };
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  const types = (Object.keys(everyType) as EventType[]).filter(
    (type) => type !== "board_deleted",
  );
  const fromId = 900_000;
  types.forEach((type, i) => {
    store.emit("activity", {
      id: fromId + i,
      cardId: acmeCard.id,
      type,
      fromCol: null,
      toCol: null,
      reason: null,
      source: null,
      ts: new Date().toISOString(),
      boardKey: ACME,
    } satisfies ActivityEvent);
  });
  await acme.until(
    () =>
      activityFrames(acme).filter((e) => e.id >= fromId).length ===
      types.length,
    "every ACME activity",
  );
  assert.deepEqual(
    activityFrames(acme)
      .filter((e) => e.id >= fromId)
      .map((e) => e.type),
    types,
  );
  const tail = await store.createLocalCard(LOCAL, "after every type", "");
  await local.until(
    () => activityFrames(local).some((e) => e.cardId === tail.id),
    "LOCAL tail",
  );
  assert.deepEqual(
    activityFrames(local).filter((e) => e.id >= fromId),
    [],
  );
});

test("a tunnel change frame reaches the clients of both boards", async () => {
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  const state: TunnelState = {
    status: "on",
    url: "https://tunnel.example.test",
    code: "123456",
  };
  const frame = `event: tunnel\ndata: ${JSON.stringify(state)}`;
  tunnelEmitter.emit("change", state);
  await Promise.all(
    [local, acme].map((s) =>
      s.until(() => s.frames().includes(frame), "tunnel change frame"),
    ),
  );
  assert.equal(local.frames().filter((f) => f === frame).length, 1);
  assert.equal(acme.frames().filter((f) => f === frame).length, 1);
});

test("a client gets a memory frame on connect and one per sample on every board", async () => {
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  const memory = (s: Stream) =>
    s.frames().filter((f) => f.startsWith("event: memory"));
  await local.until(() => memory(local).length === 1, "memory on connect");
  const sample = memorySample({ freeMb: 700, swapUsedMb: 4200 });
  recordSample(sample);
  const frame = `event: memory\ndata: ${JSON.stringify({ supported: true, sample, stale: false })}`;
  await Promise.all(
    [local, acme].map((s) =>
      s.until(() => s.frames().includes(frame), "memory sample frame"),
    ),
  );
});

test("a board move reaches the clients of the source and the target board only", async () => {
  const DELTA = key("DELTA");
  await store.createBoard({
    key: DELTA,
    name: "Delta",
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  const delta = await connect("?board=DELTA");
  const card = await store.createLocalCard(ACME, "moves to LOCAL", "");
  const oldIdentifier = card.identifier;
  const moved = await store.moveCardToBoard(card.id, LOCAL);
  assert.ok(moved.ok);
  const isMove = (e: ActivityEvent) =>
    e.type === "card_board_moved" && e.cardId === card.id;
  await local.until(() => activityFrames(local).some(isMove), "LOCAL move");
  await acme.until(() => activityFrames(acme).some(isMove), "ACME move");
  const move = activityFrames(acme).find(isMove);
  assert.equal(move?.boardKey, LOCAL);
  assert.equal(move?.source, ACME);
  assert.equal(move?.reason, oldIdentifier);
  const tail = await store.createLocalCard(DELTA, "delta tail", "");
  await delta.until(
    () => activityFrames(delta).some((e) => e.cardId === tail.id),
    "DELTA tail",
  );
  assert.equal(activityFrames(delta).some(isMove), false);
  await local.until(
    () => cardIds(local, local.snapshots().length - 1).includes(card.id),
    "LOCAL snapshot holds the card",
  );
  await acme.until(
    () => !cardIds(acme, acme.snapshots().length - 1).includes(card.id),
    "ACME snapshot drops the card",
  );
});

test("a board delete reaches a client that followed the board before its archive and every other client", async () => {
  const GONE = key("GONE");
  await store.createBoard({
    key: GONE,
    name: "Gone",
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  const gone = await connect("?board=GONE");
  const acme = await connect("?board=ACME");
  await store.setBoardArchived(GONE, true);
  const deleted = await store.deleteBoard(GONE);
  assert.ok(deleted.ok);
  const isDelete = (e: ActivityEvent) =>
    e.type === "board_deleted" && e.reason === "GONE";
  await gone.until(() => activityFrames(gone).some(isDelete), "GONE delete");
  await acme.until(() => activityFrames(acme).some(isDelete), "ACME delete");
  assert.equal(activityFrames(acme).find(isDelete)?.boardKey, LOCAL);
  assert.equal(activityFrames(acme).find(isDelete)?.cardId, null);
});

test("an account_moved event with no card reaches a client on every board", async () => {
  const local = await connect("?board=LOCAL");
  const acme = await connect("?board=ACME");
  await store.recordAccountEvent(
    "account_moved",
    "chat to Work, header switch",
  );
  const isMove = (e: ActivityEvent) =>
    (e.type as string) === "account_moved" && e.cardId === null;
  await local.until(() => activityFrames(local).some(isMove), "LOCAL move");
  await acme.until(() => activityFrames(acme).some(isMove), "ACME move");
});

test("Stop broadcasts the active session end time in an unnamed board snapshot", async (t) => {
  const { applyHookEvent } =
    await import("../services/orchestration/hook-events.js");
  const { id } = await store.createLocalCard(LOCAL, "stream stop", "");
  await store.completeStart(id, undefined, {
    workspacePath: "/tmp/ws-stream-stop",
    tmuxSession: "dsp-stream-stop",
    branch: "stream-stop",
  });
  const sessionId = store.getCard(id)!.activeSessionId!;
  await applyHookEvent(id, sessionId, {
    hook_event_name: "UserPromptSubmit",
    prompt: "Check",
  });
  const snapshots: BoardSnapshot[] = [];
  const req = Object.assign(new EventEmitter(), { query: {} });
  const res = Object.assign(new EventEmitter(), {
    status() {
      return this;
    },
    set() {
      return this;
    },
    flushHeaders: () => {},
    write(frame: string) {
      if (frame.startsWith("data: {"))
        snapshots.push(JSON.parse(frame.slice(6)) as BoardSnapshot);
      return true;
    },
  });
  t.after(() => {
    req.emit("close");
  });
  sseHandler(req as unknown as Request, res as unknown as Response);
  const before = snapshots.length;
  await applyHookEvent(id, sessionId, {
    hook_event_name: "Stop",
    last_assistant_message: "Ready",
  });
  const end = store
    .getCard(id)
    ?.sessions?.find((s) => s.id === sessionId)?.turnEndedAt;
  assert.ok(end);
  assert.ok(
    snapshots
      .slice(before)
      .some((snapshot) =>
        snapshot.cards
          .find((card) => card.id === id)
          ?.sessionSummaries?.some(
            (s) => s.id === sessionId && s.turnEndedAt === end,
          ),
      ),
  );
});
