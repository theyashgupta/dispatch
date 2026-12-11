import test, { after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../test-support/fixtures.js";
import { DEFAULT_BOARD_KEY, parseBoardKey } from "../../shared/board-key.js";
import type { BoardKey, Card } from "../../shared/types.js";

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

function key(value: string): BoardKey {
  const parsed = parseBoardKey(value);
  assert.ok(parsed, value);
  return parsed;
}

async function board(value: string): Promise<BoardKey> {
  const k = key(value);
  const created = await store.createBoard({
    key: k,
    name: value,
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  assert.ok(created.ok, value);
  return k;
}

async function moved(id: string, target: BoardKey): Promise<Card> {
  const result = await store.moveCardToBoard(id, target);
  assert.ok(result.ok, `move of ${id} to ${target}`);
  return result.card;
}

async function refusal(id: string, target: BoardKey): Promise<string> {
  const result = await store.moveCardToBoard(id, target);
  assert.equal(result.ok, false);
  return result.ok ? "" : result.reason;
}

const ACME = await board("ACME");
const BETA = await board("BETA");
const SHUT = await board("SHUT");
await store.setBoardArchived(SHUT, true);

void test("a move mints the next identifier of the target board and keeps the card id and its fields", async () => {
  const card = await store.createLocalCard(LOCAL, "keep me", "body");
  const oldIdentifier = card.identifier;
  await store.addLocalComment(card.id, {
    id: "c1",
    body: "a comment",
    createdAt: "2026-12-01T00:00:00.000Z",
    author: "me",
  } as never);
  await store.moveCardManual(card.id, "parked");
  const acmeCard = await store.createLocalCard(ACME, "acme first", "");
  const result = await moved(oldIdentifier, ACME);
  assert.equal(result.id, card.id);
  assert.equal(result.issueId, card.issueId);
  assert.equal(result.boardKey, ACME);
  assert.equal(
    result.identifier,
    `ACME-${Number(acmeCard.identifier.split("-")[1]) + 1}`,
  );
  assert.deepEqual(result.formerIdentifiers, [oldIdentifier]);
  assert.equal(result.title, "keep me");
  assert.equal(result.description, "body");
  assert.equal(result.column, "parked");
  assert.equal(result.comments?.length, 1);
  assert.ok(store.listCards(ACME).some((c) => c.id === card.id));
  assert.ok(!store.listCards(LOCAL).some((c) => c.id === card.id));
  const row = raw
    .prepare("SELECT board_key FROM cards WHERE id = ?")
    .get(card.id) as { board_key: string };
  assert.equal(row.board_key, "ACME");
});

void test("old and new identifiers resolve through getCard and hasCard, also after a reload", async () => {
  const card = await store.createLocalCard(ACME, "twice", "");
  const first = card.identifier;
  const second = (await moved(card.id, BETA)).identifier;
  const third = (await moved(second, LOCAL)).identifier;
  assert.deepEqual(store.getCard(card.id)?.formerIdentifiers, [first, second]);
  for (const id of [first, second, third]) {
    assert.equal(store.getCard(id)?.id, card.id, id);
    assert.equal(store.hasCard(id), true, id);
  }
  assert.equal(store.getCard("ACME-9999"), undefined);
  assert.equal(store.hasCard("ACME-9999"), false);
  await store.load();
  for (const id of [first, second, third]) {
    assert.equal(store.getCard(id)?.id, card.id, `${id} after reload`);
  }
});

void test("a move back to the source board mints a new identifier and keeps the old ones reserved", async () => {
  const card = await store.createLocalCard(LOCAL, "round trip", "");
  const original = card.identifier;
  const atAcme = (await moved(card.id, ACME)).identifier;
  const back = await moved(card.id, LOCAL);
  assert.notEqual(back.identifier, original);
  assert.match(back.identifier, /^LOCAL-\d+$/);
  assert.deepEqual(back.formerIdentifiers, [original, atAcme]);
  const fresh = await store.createLocalCard(ACME, "after round trip", "");
  assert.notEqual(fresh.identifier, atAcme);
  assert.equal(store.getCard(atAcme)?.id, card.id);
});

void test("search finds a card by a former identifier", async () => {
  const card = await store.createLocalCard(LOCAL, "searchable move", "");
  const old = card.identifier;
  await moved(card.id, BETA);
  const { results } = store.searchCards(BETA, old, 10);
  assert.ok(results.some((r) => r.id === card.id));
});

void test("the events, orchestration events and archive row of a card follow it, and survive a delete of the source board", async () => {
  const OLD = await board("OLD");
  const card = await store.createLocalCard(OLD, "history", "");
  store.appendOrchestrationEvent({
    boardKey: OLD,
    cardId: card.id,
    sessionId: null,
    kind: "note",
    data: {},
    ts: new Date().toISOString(),
  } as never);
  raw
    .prepare(
      "INSERT INTO archive (id, data, archived_at, board_key) VALUES (?, ?, '2026-12-01T00:00:00.000Z', 'OLD')",
    )
    .run(card.id, JSON.stringify({ id: card.id, boardKey: "OLD", card: {} }));
  await moved(card.id, ACME);
  const events = store.listEvents(ACME, card.id, 50).map((e) => e.type);
  assert.ok(events.includes("local_created"));
  assert.ok(events.includes("card_board_moved"));
  assert.equal(store.listEvents(OLD, card.id, 50).length, 0);
  assert.equal(
    store
      .listLatestOrchestrationEvents(ACME, 50)
      .filter((e) => e.cardId === card.id).length,
    1,
  );
  const archive = raw
    .prepare(
      "SELECT board_key, json_extract(data, '$.boardKey') AS dataKey FROM archive WHERE id = ?",
    )
    .get(card.id) as { board_key: string; dataKey: string };
  assert.deepEqual({ ...archive }, { board_key: "ACME", dataKey: "ACME" });
  await store.setBoardArchived(OLD, true);
  assert.ok((await store.deleteBoard(OLD)).ok);
  assert.ok(
    store.listEvents(ACME, card.id, 50).some((e) => e.type === "local_created"),
  );
  assert.ok(raw.prepare("SELECT 1 FROM archive WHERE id = ?").get(card.id));
});

void test("a board made again after a delete never mints a former identifier", async () => {
  const ORIG = await board("ORIG");
  const MID = await board("MID");
  const card = await store.createLocalCard(ORIG, "travels", "");
  const atMid = (await moved(card.id, MID)).identifier;
  await moved(card.id, ACME);
  await store.setBoardArchived(MID, true);
  assert.ok((await store.deleteBoard(MID)).ok);
  assert.ok((await board("MID")) === MID);
  raw
    .prepare(
      "UPDATE meta SET data = json_set(data, '$.identifierCounters.MID', 0) WHERE id = 0",
    )
    .run();
  await store.load();
  const fresh = await store.createLocalCard(MID, "new mid", "");
  assert.notEqual(fresh.identifier, atMid);
  assert.equal(store.getCard(atMid)?.id, card.id);
});

void test("a board key that a moved card id still starts with stays in use after its delete", async () => {
  const SRC = await board("SRC");
  const card = await store.createLocalCard(SRC, "id keeps prefix", "");
  await moved(card.id, ACME);
  await store.setBoardArchived(SRC, true);
  assert.ok((await store.deleteBoard(SRC)).ok);
  const again = await store.createBoard({
    key: SRC,
    name: "SRC",
    workspaceRoot: null,
    repositories: [],
    linearTeamKeys: [],
  });
  assert.deepEqual(again, { ok: false, reason: "key-in-use", source: "local" });
});

void test("a live session keeps its stored tmux name, folder and branch across a move", async () => {
  const card = await store.createLocalCard(LOCAL, "live", "");
  const oldIdentifier = card.identifier;
  await store.completeStart(card.id, undefined, {
    workspacePath: `/sessions/${oldIdentifier}`,
    branch: oldIdentifier,
    tmuxSession: `dsp-${oldIdentifier}`,
  });
  const before = structuredClone(store.getCard(card.id)!.sessions);
  const result = await moved(card.id, ACME);
  assert.deepEqual(result.sessions, before);
  assert.equal(result.tmuxSession, `dsp-${oldIdentifier}`);
  assert.equal(result.workspacePath, `/sessions/${oldIdentifier}`);
});

void test("each refusal rule answers its reason and changes nothing", async () => {
  const plain = await store.createLocalCard(LOCAL, "plain", "");
  assert.equal(await refusal("NOPE-1", ACME), "unknown-card");
  assert.equal(await refusal(plain.id, key("ZZZZ")), "unknown-board");
  assert.equal(await refusal(plain.id, LOCAL), "same-board");
  assert.equal(await refusal(plain.id, SHUT), "board-archived");

  raw
    .prepare(
      "INSERT INTO cards (id, data, board_key) VALUES ('linear-uuid-1', ?, 'LOCAL')",
    )
    .run(
      JSON.stringify({
        id: "linear-uuid-1",
        issueId: "linear-uuid-1",
        identifier: "ENG-1",
        title: "linear",
        description: null,
        priority: 0,
        column: "todo",
        updatedAt: "2026-12-01T00:00:00.000Z",
        boardKey: "LOCAL",
      }),
    );
  await store.load();
  assert.equal(await refusal("linear-uuid-1", ACME), "linear-card");
  assert.equal(store.getCard("ENG-1"), undefined);
  assert.equal(store.hasCard("ENG-1"), false);

  const a = await store.createLocalCard(LOCAL, "member a", "");
  const b = await store.createLocalCard(LOCAL, "member b", "");
  const group = await store.createGroupCard(LOCAL, "group", [a.id, b.id]);
  assert.ok(group.ok);
  assert.equal(await refusal(group.card.id, ACME), "grouped-card");
  assert.equal(await refusal(a.id, ACME), "grouped-card");

  const blocked = await store.createLocalCard(LOCAL, "blocked", "");
  const blocker = await store.createLocalCard(LOCAL, "blocker", "");
  await store.setBlockedBy(blocked.id, [blocker.id]);
  assert.equal(await refusal(blocked.id, ACME), "blocked-links");
  assert.equal(await refusal(blocker.id, ACME), "blocked-links");

  store.beginStart(plain.id);
  assert.equal(await refusal(plain.id, ACME), "card-starting");
  store.endStart(plain.id);
  await store.setProvisioning(plain.id, "Preparing workspace…");
  assert.equal(await refusal(plain.id, ACME), "card-starting");

  assert.equal(store.getCard(plain.id)?.boardKey, LOCAL);
  assert.equal(store.getCard(plain.id)?.formerIdentifiers, undefined);
});
