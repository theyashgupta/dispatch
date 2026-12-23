import test, { after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";
import type { BoardKey } from "../../shared/types.js";

const env = isolateEnv();
const { BOARD_DB_PATH } = await import("./board-db.js");
const { store } = await import("./board.store.js");
await store.load();
const raw = new DatabaseSync(BOARD_DB_PATH);

after(() => {
  raw.close();
  env.cleanup();
});

const LOCAL = DEFAULT_BOARD_KEY;

async function board(value: string, archived = true): Promise<BoardKey> {
  const k = parseBoardKey(value);
  assert.ok(k, value);
  const created = await store.createBoard({
    key: k,
    name: value,
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  assert.ok(created.ok, value);
  if (archived) await store.setBoardArchived(k, true);
  return k;
}

function count(sql: string, ...args: string[]): number {
  return (raw.prepare(sql).get(...args) as { n: number }).n;
}

void test("a delete removes the board row, its cards, events, orchestration events and archive rows, and nothing else", async () => {
  const GONE = await board("GONE", false);
  const KEEP = await board("KEEP", false);
  const a = await store.createLocalCard(GONE, "a", "");
  const b = await store.createLocalCard(GONE, "b", "");
  const other = await store.createLocalCard(KEEP, "other", "");
  const roamer = await store.createLocalCard(KEEP, "roamer", "");
  const moved = await store.moveCardToBoard(roamer.id, GONE);
  assert.ok(moved.ok);
  const roamerAlias = moved.card.identifier;
  for (const k of [GONE, KEEP]) {
    store.appendOrchestrationEvent({
      boardKey: k,
      cardId: null,
      sessionId: null,
      kind: "note",
      data: {},
      ts: new Date().toISOString(),
    } as never);
    raw
      .prepare(
        "INSERT INTO archive (id, data, archived_at, board_key) VALUES (?, ?, '2026-12-01T00:00:00.000Z', ?)",
      )
      .run(`${k}-900`, JSON.stringify({ id: `${k}-900`, boardKey: k }), k);
  }
  await store.setBoardArchived(GONE, true);

  const result = await store.deleteBoard(GONE);
  assert.ok(result.ok);
  assert.deepEqual(
    result.cards.map((c) => c.id).sort(),
    [a.id, b.id, roamer.id].sort(),
  );
  assert.equal(store.getBoard(GONE), undefined);
  assert.equal(store.getCard(a.id), undefined);
  assert.equal(store.getCard(roamerAlias), undefined);
  assert.equal(store.getCard(roamer.id), undefined);
  assert.equal(count("SELECT COUNT(*) AS n FROM boards WHERE key = 'GONE'"), 0);
  assert.equal(
    count("SELECT COUNT(*) AS n FROM cards WHERE board_key = 'GONE'"),
    0,
  );
  assert.equal(
    count("SELECT COUNT(*) AS n FROM events WHERE board_key = 'GONE'"),
    0,
  );
  assert.equal(
    count(
      "SELECT COUNT(*) AS n FROM orchestration_events WHERE board_key = 'GONE'",
    ),
    0,
  );
  assert.equal(
    count("SELECT COUNT(*) AS n FROM archive WHERE board_key = 'GONE'"),
    0,
  );

  assert.ok(store.getCard(other.id));
  assert.equal(
    count(
      "SELECT COUNT(*) AS n FROM orchestration_events WHERE board_key = 'KEEP'",
    ),
    1,
  );
  assert.equal(
    count("SELECT COUNT(*) AS n FROM archive WHERE board_key = 'KEEP'"),
    1,
  );
  assert.ok(store.listEvents(KEEP, other.id, 10).length > 0);

  const deleted = store
    .listEvents(LOCAL, null, 50)
    .find((e) => e.type === "board_deleted");
  assert.equal(deleted?.reason, "GONE");
  assert.equal(deleted?.cardId, null);
  assert.equal(deleted?.boardKey, LOCAL);

  await store.load();
  assert.equal(store.getBoard(GONE), undefined);
  assert.equal(store.getCard(a.id), undefined);
  assert.deepEqual(await store.deleteBoard(GONE), {
    ok: false,
    reason: "unknown-board",
  });
});

void test("a delete refuses the default board, an open board and a board with a live or starting session", async () => {
  assert.deepEqual(await store.deleteBoard(LOCAL), {
    ok: false,
    reason: "default-board",
  });
  const OPEN = await board("OPEN", false);
  assert.deepEqual(await store.deleteBoard(OPEN), {
    ok: false,
    reason: "board-not-archived",
  });

  const LIVE = await board("LIVE", false);
  const live = await store.createLocalCard(LIVE, "live", "");
  await store.completeStart(live.id, undefined, {
    workspacePath: "/sessions/live",
    branch: live.identifier,
    tmuxSession: `dsp-${live.identifier}`,
  });
  await store.setBoardArchived(LIVE, true);
  assert.deepEqual(await store.deleteBoard(LIVE), {
    ok: false,
    reason: "sessions-running",
  });

  const START = await board("START", false);
  const starting = await store.createLocalCard(START, "starting", "");
  await store.setBoardArchived(START, true);
  store.beginStart(starting.id);
  assert.deepEqual(await store.deleteBoard(START), {
    ok: false,
    reason: "sessions-running",
  });
  store.endStart(starting.id);
  assert.ok(store.getCard(starting.id));
  assert.ok((await store.deleteBoard(START)).ok);
});

void test("a delete refuses with board-changed when the card set differs from the previewed set", async () => {
  const SEEN = await board("SEEN", false);
  const a = await store.createLocalCard(SEEN, "a", "");
  const b = await store.createLocalCard(SEEN, "b", "");
  await store.setBoardArchived(SEEN, true);
  for (const ids of [[a.id], [a.id, b.id, "SEEN-99"], [a.id, "SEEN-99"]]) {
    assert.deepEqual(await store.deleteBoard(SEEN, ids), {
      ok: false,
      reason: "board-changed",
    });
  }
  assert.ok(store.getCard(a.id));
  assert.ok((await store.deleteBoard(SEEN, [b.id, a.id])).ok);
});

void test("removing a session or its board signals answer cleanup", async (t) => {
  const removed: string[] = [];
  const collect = (id: string) => removed.push(id);
  store.on("session-removed", collect);
  t.after(() => {
    store.off("session-removed", collect);
  });
  for (const whole of [false, true]) {
    const key = await board(whole ? "WHOLE" : "SINGLE", false);
    const card = await store.createLocalCard(key, "answer", "");
    await store.completeStart(card.id, undefined, {
      workspacePath: "/sessions/answer",
      branch: card.identifier,
      tmuxSession: "dsp-answer",
    });
    const session = store.getCard(card.id)!.activeSessionId!;

    if (whole) {
      await store.markSessionLost(card.id, session);
      await store.setBoardArchived(key, true);
      assert.ok((await store.deleteBoard(key)).ok);
    } else await store.finishCleanup(card.id, session);
    assert.equal(removed.at(-1), session);
  }
});
