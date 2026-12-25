import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
  parseBoardKey,
} from "../../shared/board-key.js";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../test-support/fixtures.js";
import type { ArchivedGroup, BoardKey, Card } from "../../shared/types.js";

const env = isolateEnv();
test.after(() => env.cleanup());
const { openBoardDb, migrateToBoards, assertSchemaOpenable, BOARD_DB_PATH } =
  await import("./board-db.js");

void test("archive rows round-trip across a reopen, newest first, and delete reports once", () => {
  const row = (id: string, archivedAt: string): ArchivedGroup => ({
    id,
    identifier: id,
    title: "t",
    archivedAt,
    destination: "todo",
    card: {
      id,
      boardKey: DEFAULT_BOARD_KEY,
      issueId: id,
      identifier: id,
      title: "t",
      description: null,
      priority: 0,
      column: "parked",
      updatedAt: archivedAt,
      source: "group",
    },
    members: [],
  });
  const first = openBoardDb();
  first.upsertArchive(row("GROUP-1", "2026-09-01T00:00:00.000Z"));
  first.upsertArchive(row("GROUP-2", "2026-09-02T00:00:00.000Z"));

  const again = openBoardDb();
  assert.deepEqual(
    again.listArchive().map((r) => r.id),
    ["GROUP-2", "GROUP-1"],
  );
  assert.equal(again.listArchive()[1]?.card.column, "parked");
  assert.equal(again.deleteArchive("GROUP-1"), true);
  assert.equal(again.deleteArchive("GROUP-1"), false);
  assert.deepEqual(
    again.listArchive().map((r) => r.id),
    ["GROUP-2"],
  );
});

void test("items persist with their own rows and read back after a reopen", () => {
  const db = openBoardDb();
  const { cards, meta } = db.readAll();
  const base = {
    syncedAt: meta.syncedAt ?? null,
    workspaceFolders: meta.workspaceFolders ?? [],
    lastUsed: meta.lastUsed ?? null,
    schemaVersion: meta.schemaVersion,
  };
  const row = {
    id: "fake:1",
    source: "fake",
    type: "pr_review",
    title: "t",
    snippet: "s",
    createdAt: "2026-09-24T09:00:00.000Z",
    priority: 50,
    state: "snoozed" as const,
    snoozedUntil: "2026-09-25T09:00:00.000Z",
    meta: { repo: "acme/app" },
  };
  db.persist(cards, base, [], { upserts: [row] });
  const again = openBoardDb();
  assert.deepEqual(again.readAllItems(), [row]);
  again.persist(cards, base, [], { upserts: [{ ...row, state: "done" }] });
  assert.equal(openBoardDb().readAllItems()[0]?.state, "done");
});

void test("an unreadable items row is skipped on read instead of failing the load", () => {
  const db = openBoardDb();
  const { cards, meta } = db.readAll();
  const base = {
    syncedAt: meta.syncedAt ?? null,
    workspaceFolders: meta.workspaceFolders ?? [],
    lastUsed: meta.lastUsed ?? null,
    schemaVersion: meta.schemaVersion,
  };
  const good = {
    id: "fake:good",
    source: "fake",
    type: "pr_review",
    title: "t",
    snippet: "s",
    createdAt: "2026-09-24T09:00:00.000Z",
    priority: 1,
    state: "unread" as const,
    meta: {},
  };
  db.persist(cards, base, [], { upserts: [good] });
  const raw = new DatabaseSync(BOARD_DB_PATH);
  raw
    .prepare("INSERT INTO items (id, source, state, data) VALUES (?, ?, ?, ?)")
    .run("fake:bad", "fake", "unread", "{not json");
  raw.close();
  const logged: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => logged.push(args.join(" "));
  let rows: string[];
  try {
    rows = openBoardDb()
      .readAllItems()
      .map((r) => r.id)
      .filter((id) => id === "fake:good" || id === "fake:bad");
  } finally {
    console.error = original;
  }
  assert.deepEqual(rows, ["fake:good"]);
  const line = logged.find((l) => l.includes("fake:bad"));
  assert.ok(line, "the skip line names the row id");
  assert.equal(
    line.includes("not json"),
    false,
    "row bytes stay out of the log",
  );
});

void test("a stored sentry item is purged on open and other items survive", () => {
  openBoardDb();
  const raw = new DatabaseSync(BOARD_DB_PATH);
  const insert = raw.prepare(
    "INSERT INTO items (id, source, state, data) VALUES (?, ?, ?, ?)",
  );
  const data = (id: string, source: string): string =>
    JSON.stringify({
      id,
      source,
      type: "t",
      title: "t",
      snippet: "s",
      createdAt: "2026-09-24T09:00:00.000Z",
      priority: 1,
      state: "dismissed",
      meta: {},
    });
  insert.run("sentry:1", "sentry", "dismissed", data("sentry:1", "sentry"));
  insert.run("fake:kept", "fake", "dismissed", data("fake:kept", "fake"));
  raw.close();
  const ids = openBoardDb()
    .readAllItems()
    .map((r) => r.id);
  assert.equal(ids.includes("sentry:1"), false);
  assert.equal(ids.includes("fake:kept"), true);
});

void test("a stored slack item is purged on every open and other items survive", () => {
  openBoardDb();
  const raw = new DatabaseSync(BOARD_DB_PATH);
  const insert = raw.prepare(
    "INSERT INTO items (id, source, state, data) VALUES (?, ?, ?, ?)",
  );
  const data = (id: string, source: string): string =>
    JSON.stringify({
      id,
      source,
      type: "t",
      title: "t",
      snippet: "s",
      createdAt: "2026-09-24T09:00:00.000Z",
      priority: 1,
      state: "dismissed",
      meta: {},
    });
  insert.run("slack:C1:1", "slack", "dismissed", data("slack:C1:1", "slack"));
  insert.run("fake:kept2", "fake", "dismissed", data("fake:kept2", "fake"));
  raw.close();
  const ids = () =>
    openBoardDb()
      .readAllItems()
      .map((r) => r.id);
  const first = ids();
  assert.equal(first.includes("slack:C1:1"), false);
  assert.equal(first.includes("fake:kept2"), true);
  assert.deepEqual(ids(), first);
});

function versionTwoBoard(opts: { schemaVersion?: number } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boards-migration-"));
  const db = new DatabaseSync(path.join(dir, "board.db"));
  db.exec(`
    CREATE TABLE cards (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 0), data TEXT NOT NULL);
    CREATE TABLE events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT, type TEXT NOT NULL, from_col TEXT,
      to_col TEXT, reason TEXT, source TEXT, ts TEXT NOT NULL
    );
    CREATE TABLE archive (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived_at TEXT NOT NULL);
    CREATE TABLE items (id TEXT PRIMARY KEY, source TEXT NOT NULL, state TEXT NOT NULL, data TEXT NOT NULL);
  `);
  for (const id of ["LOCAL-1", "LOCAL-2", "GROUP-1"]) {
    db.prepare("INSERT INTO cards (id, data) VALUES (?, ?)").run(
      id,
      JSON.stringify({ id, identifier: id, title: id, column: "todo" }),
    );
  }
  db.prepare("INSERT INTO meta (id, data) VALUES (0, ?)").run(
    JSON.stringify({
      syncedAt: null,
      workspaceFolders: ["/work/dispatch"],
      lastUsed: "/work/dispatch",
      identifierCounters: { LOCAL: 2, GROUP: 1 },
      schemaVersion: opts.schemaVersion ?? 2,
    }),
  );
  for (const cardId of ["LOCAL-1", "LOCAL-2", null]) {
    db.prepare(
      "INSERT INTO events (card_id, type, ts) VALUES (?, 'local_created', '2026-10-01T00:00:00.000Z')",
    ).run(cardId);
  }
  db.prepare(
    "INSERT INTO archive (id, data, archived_at) VALUES ('GROUP-0', ?, '2026-10-01T00:00:00.000Z')",
  ).run(JSON.stringify({ id: "GROUP-0", card: { id: "GROUP-0" } }));
  db.prepare(
    "INSERT INTO items (id, source, state, data) VALUES ('fake:1', 'fake', 'unread', '{}')",
  ).run();
  return { db, copyPath: path.join(dir, "board.db.pre-boards") };
}

function dump(db: DatabaseSync): string {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence' ORDER BY name",
    )
    .all() as { name: string }[];
  return JSON.stringify(
    tables.map(({ name }) => [
      name,
      db.prepare(`SELECT * FROM ${name} ORDER BY rowid`).all(),
    ]),
  );
}

function count(db: DatabaseSync, sql: string): number {
  return (db.prepare(sql).get() as { n: number }).n;
}

void test("the boards migration puts every card, event and archive row on LOCAL and keeps the items", () => {
  const { db, copyPath } = versionTwoBoard();
  assert.equal(migrateToBoards(db, copyPath), true);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM cards"), 3);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM events"), 3);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM archive"), 1);
  assert.equal(count(db, "SELECT COUNT(*) AS n FROM items"), 1);
  for (const table of ["cards", "events", "archive"]) {
    assert.equal(
      count(
        db,
        `SELECT COUNT(*) AS n FROM ${table} WHERE board_key <> 'LOCAL'`,
      ),
      0,
    );
  }
  for (const table of ["cards", "archive"]) {
    assert.equal(
      count(
        db,
        `SELECT COUNT(*) AS n FROM ${table} WHERE json_extract(data, '$.boardKey') IS NOT 'LOCAL'`,
      ),
      0,
    );
  }
  const board = db.prepare("SELECT * FROM boards").all() as {
    key: string;
    name: string;
    workspace_root: string | null;
    repositories: string;
    policy: string;
    archived: number;
  }[];
  assert.equal(board.length, 1);
  assert.equal(board[0]?.key, "LOCAL");
  assert.equal(board[0]?.workspace_root, null);
  assert.equal(board[0]?.repositories, "[]");
  assert.equal(board[0]?.archived, 0);
  assert.equal(
    (JSON.parse(board[0]?.policy ?? "{}") as { supervisor?: string })
      .supervisor,
    "off",
  );
  assert.equal(
    count(db, "SELECT json_extract(data, '$.schemaVersion') AS n FROM meta"),
    3,
  );
  assert.equal(fs.statSync(copyPath).mode & 0o777, 0o600);
  const copy = new DatabaseSync(copyPath, { readOnly: true });
  assert.equal(count(copy, "SELECT COUNT(*) AS n FROM cards"), 3);
  assert.equal(
    count(
      copy,
      "SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'boards'",
    ),
    0,
  );
});

void test("a second migration run changes nothing", () => {
  const { db, copyPath } = versionTwoBoard();
  migrateToBoards(db, copyPath);
  const first = dump(db);
  assert.equal(migrateToBoards(db, copyPath), false);
  assert.equal(dump(db), first);
});

void test("a failure inside the migration rolls every change back", () => {
  const { db, copyPath } = versionTwoBoard();
  const before = dump(db);
  assert.throws(
    () => migrateToBoards(db, copyPath, { failInTransaction: true }),
    /rolled back.*pre-migration copy is at/,
  );
  assert.equal(dump(db), before);
  assert.equal(fs.existsSync(copyPath), true);
});

void test("a failed pre-migration copy stops the migration before any change", () => {
  const { db } = versionTwoBoard();
  const before = dump(db);
  assert.throws(
    () => migrateToBoards(db, path.join(os.tmpdir(), "no-such-dir", "copy")),
    /could not write its pre-migration copy/,
  );
  assert.equal(dump(db), before);
});

void test("a re-upgrade after a rollback writes a fresh copy over the old one", () => {
  const { db, copyPath } = versionTwoBoard();
  fs.writeFileSync(copyPath, "stale");
  assert.equal(migrateToBoards(db, copyPath), true);
  const copy = new DatabaseSync(copyPath, { readOnly: true });
  assert.equal(count(copy, "SELECT COUNT(*) AS n FROM cards"), 3);
  copy.close();
});

void test("the copy is kept when an older build re-ran the migration on a boards database", () => {
  const { db, copyPath } = versionTwoBoard();
  migrateToBoards(db, copyPath);
  fs.writeFileSync(copyPath, "first copy");
  db.prepare("UPDATE cards SET data = json_remove(data, '$.boardKey')").run();
  assert.equal(migrateToBoards(db, copyPath), true);
  assert.equal(fs.readFileSync(copyPath, "utf8"), "first copy");
});

void test("the copy also lands at pre-v3 and an older pre-v3 is moved aside", () => {
  const { db, copyPath } = versionTwoBoard();
  const legacy = copyPath.replace(/\.pre-boards$/, ".pre-v3");
  fs.writeFileSync(legacy, "months old");
  migrateToBoards(db, copyPath);
  assert.equal(
    fs.readFileSync(`${legacy}.before-boards`, "utf8"),
    "months old",
  );
  assert.deepEqual(fs.readFileSync(legacy), fs.readFileSync(copyPath));
});

void test("a failed pre-v3 write is logged and the migration still runs", () => {
  const { db, copyPath } = versionTwoBoard();
  fs.mkdirSync(copyPath.replace(/\.pre-boards$/, ".pre-v3"));
  assert.equal(migrateToBoards(db, copyPath), true);
  assert.equal(fs.existsSync(copyPath), true);
  assert.equal(
    count(db, "SELECT COUNT(*) AS n FROM boards WHERE key = 'LOCAL'"),
    1,
  );
});

void test("a blob that lost its board key keeps the board of its row", () => {
  const { db, copyPath } = versionTwoBoard();
  migrateToBoards(db, copyPath);
  db.prepare(
    "UPDATE cards SET board_key = 'ACME', data = json_remove(data, '$.boardKey') WHERE rowid = 1",
  ).run();
  assert.equal(migrateToBoards(db, copyPath), true);
  const row = db
    .prepare(
      "SELECT board_key, json_extract(data, '$.boardKey') AS blob FROM cards WHERE rowid = 1",
    )
    .get() as { board_key: string; blob: string };
  assert.deepEqual({ ...row }, { board_key: "ACME", blob: "ACME" });
});

void test("each partial boards state makes the migration due and the run completes it", () => {
  const states: [string, string][] = [
    [
      "a missing board_key column",
      "DROP INDEX idx_archive_board_key; ALTER TABLE archive DROP COLUMN board_key;",
    ],
    [
      "a schema version below 3 alone",
      "UPDATE meta SET data = json_set(data, '$.schemaVersion', 2) WHERE id = 0;",
    ],
    [
      "an archive blob without boardKey",
      "UPDATE archive SET data = json_remove(data, '$.boardKey');",
    ],
  ];
  for (const [name, degrade] of states) {
    const { db, copyPath } = versionTwoBoard();
    migrateToBoards(db, copyPath);
    db.exec(degrade);
    assert.equal(migrateToBoards(db, copyPath), true, name);
    assert.equal(migrateToBoards(db, copyPath), false, name);
    assert.equal(
      count(
        db,
        "SELECT COUNT(*) AS n FROM archive WHERE json_extract(data, '$.boardKey') = 'LOCAL'",
      ),
      1,
      name,
    );
  }
});

void test("the forward guard refuses a board above version 3 and names the rollback copy", () => {
  assert.doesNotThrow(() => assertSchemaOpenable(3));
  assert.throws(() => assertSchemaOpenable(4), /board\.db\.pre-boards/);
});

void test("a fresh database gets the boards schema with no pre-migration copy", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boards-fresh-"));
  const db = new DatabaseSync(path.join(dir, "board.db"));
  db.exec(`
    CREATE TABLE cards (id TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 0), data TEXT NOT NULL);
    CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT, type TEXT NOT NULL,
      from_col TEXT, to_col TEXT, reason TEXT, source TEXT, ts TEXT NOT NULL);
    CREATE TABLE archive (id TEXT PRIMARY KEY, data TEXT NOT NULL, archived_at TEXT NOT NULL);
  `);
  const copyPath = path.join(dir, "board.db.pre-boards");
  assert.equal(migrateToBoards(db, copyPath), true);
  assert.equal(
    count(db, "SELECT COUNT(*) AS n FROM boards WHERE key = 'LOCAL'"),
    1,
  );
  assert.equal(fs.existsSync(copyPath), false);
});

void test("a board from a newer build is left for the forward guard and not migrated", () => {
  const { db, copyPath } = versionTwoBoard({ schemaVersion: 4 });
  const before = dump(db);
  assert.equal(migrateToBoards(db, copyPath), false);
  assert.equal(dump(db), before);
  assert.equal(fs.existsSync(copyPath), false);
});

void test("persist writes the board key column and the boardKey field for each card", () => {
  const db = openBoardDb();
  const { cards, meta } = db.readAll();
  const card = {
    id: "LOCAL-900",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "LOCAL-900",
    identifier: "LOCAL-900",
    title: "t",
    description: null,
    priority: 0,
    column: "todo" as const,
    updatedAt: "2026-10-06T00:00:00.000Z",
    source: "local" as const,
  };
  db.persist(
    [...cards, card],
    {
      syncedAt: meta.syncedAt ?? null,
      workspaceFolders: meta.workspaceFolders ?? [],
      lastUsed: meta.lastUsed ?? null,
      schemaVersion: 3,
    },
    [
      {
        cardId: "LOCAL-900",
        type: "local_created",
        fromCol: null,
        toCol: null,
        reason: null,
        source: null,
        ts: "2026-10-06T00:00:00.000Z",
      },
    ],
  );
  const raw = new DatabaseSync(BOARD_DB_PATH, { readOnly: true });
  assert.equal(
    count(
      raw,
      "SELECT COUNT(*) AS n FROM cards WHERE id = 'LOCAL-900' AND board_key = 'LOCAL' AND json_extract(data, '$.boardKey') = 'LOCAL'",
    ),
    1,
  );
  assert.equal(
    count(
      raw,
      "SELECT COUNT(*) AS n FROM events WHERE card_id = 'LOCAL-900' AND board_key = 'LOCAL'",
    ),
    1,
  );
  raw.close();
});

function resetBoardDb(): void {
  const files = [BOARD_DB_PATH, `${BOARD_DB_PATH}-wal`, `${BOARD_DB_PATH}-shm`];
  for (const f of files) fs.rmSync(f, { force: true });
}

void test("a board stamped with a newer schema version is refused with its table list unchanged", () => {
  resetBoardDb();
  try {
    const seed = new DatabaseSync(BOARD_DB_PATH);
    seed.exec(`
      CREATE TABLE meta (id INTEGER PRIMARY KEY CHECK (id = 0), data TEXT NOT NULL);
      INSERT INTO meta (id, data) VALUES (0, '{"schemaVersion":4}');
    `);
    seed.close();
    const objects = () => {
      const raw = new DatabaseSync(BOARD_DB_PATH, { readOnly: true });
      const rows = raw
        .prepare("SELECT type, name FROM sqlite_master ORDER BY name")
        .all();
      raw.close();
      return rows;
    };
    const before = objects();
    assert.throws(() => openBoardDb(), /NEWER version/);
    assert.deepEqual(objects(), before);
  } finally {
    resetBoardDb();
  }
});

void test("old conversation ids survive a reopen and an unrelated write to each record", async (t) => {
  resetBoardDb();
  const reviews = await import("./review.store.js");
  const at = "2026-01-01T00:00:00.000Z";
  const node = (id: string) => ({ id, createdAt: at, lastActiveAt: at });
  const card: Card = {
    id: "card-1",
    boardKey: DEFAULT_BOARD_KEY,
    issueId: "card-1",
    identifier: "card-1",
    title: "first",
    description: null,
    priority: 0,
    column: "parked",
    updatedAt: at,
    activeSessionId: "s2",
    claudeSessionId: "conv-3",
    sessions: [
      {
        id: "s1",
        createdAt: at,
        updatedAt: at,
        claudeSessionId: "conv-2",
        claudeSessions: [node("conv-1"), node("conv-2")],
      },
      {
        id: "s2",
        createdAt: at,
        updatedAt: at,
        claudeSessionId: "conv-3",
        claudeSessions: [node("conv-3")],
      },
    ],
  };
  const meta = { syncedAt: null, workspaceFolders: [], lastUsed: null };
  const archived = {
    id: "group-1",
    identifier: "group-1",
    title: "saved",
    archivedAt: at,
    destination: "todo",
    members: [],
    card: {
      ...card,
      id: "group-1",
      identifier: "group-1",
      issueId: "group-1",
      source: "group",
      activeSessionId: undefined,
      sessions: undefined,
      claudeSessionId: "conv-4",
    },
  };
  const chatRow = {
    id: "chat-1",
    title: "chat",
    folder: "/work/repo",
    scratch: false,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: at,
    updatedAt: at,
    lastMessageAt: at,
    claudeSessionId: "conv-5",
  };
  openBoardDb();
  const seed = new DatabaseSync(BOARD_DB_PATH);
  try {
    seed
      .prepare("INSERT INTO cards(id,data,board_key) VALUES(?,?,?)")
      .run(card.id, JSON.stringify(card), DEFAULT_BOARD_KEY);
    seed
      .prepare(
        "INSERT INTO archive(id,data,archived_at,board_key) VALUES(?,?,?,?)",
      )
      .run(archived.id, JSON.stringify(archived), at, DEFAULT_BOARD_KEY);
    seed
      .prepare("INSERT INTO chats(id,data) VALUES(?,?)")
      .run(chatRow.id, JSON.stringify(chatRow));
  } finally {
    seed.close();
  }
  const reviewId = "team__repo__1";
  const dir = path.join(env.dispatchDir, "reviews", reviewId);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "session.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      id: reviewId,
      owner: "team",
      repo: "repo",
      number: 1,
      author: "writer",
      isMine: false,
      repoPath: "/work/repo",
      worktreePath: "/work/review",
      tmuxSession: "review-1",
      state: "live",
      latestHeadSha: "a",
      runs: [],
      posts: [],
      claudeSessionId: "conv-6",
    }),
  );
  const raw = new DatabaseSync(BOARD_DB_PATH, { readOnly: true });
  t.after(() => {
    raw.close();
    resetBoardDb();
  });
  function checkRows() {
    for (const table of ["cards", "archive", "chats"]) {
      assert.equal(
        raw.prepare("SELECT COUNT(*) AS n FROM " + table).get()?.n,
        1,
        table,
      );
    }
  }
  checkRows();
  const db = openBoardDb();
  const [live] = db.readAll().cards;
  const [archive] = db.listArchive();
  const [chat] = db.listChats();
  const review = await reviews.readReviewSession(reviewId);
  assert.ok(review);
  function checkCard(row: Card) {
    assert.equal(row.claudeSessionId, "conv-3");
    assert.deepEqual(
      row.sessions?.map((s) => [
        s.id,
        s.claudeSessionId,
        s.claudeSessions?.map((n) => n.id),
      ]),
      [
        ["s1", "conv-2", ["conv-1", "conv-2"]],
        ["s2", "conv-3", ["conv-3"]],
      ],
    );
  }
  checkRows();
  checkCard(live);
  assert.deepEqual(
    [
      archive.card.claudeSessionId,
      chat.claudeSessionId,
      review.claudeSessionId,
    ],
    ["conv-4", "conv-5", "conv-6"],
  );
  db.persist([{ ...live, title: "changed" }], meta, []);
  db.upsertArchive({ ...archive, title: "changed" });
  db.putChat({ ...chat, title: "changed" });
  await reviews.writeReviewSession({ ...review, latestHeadSha: "b" });
  checkRows();
  const read = (table: "cards" | "archive" | "chats"): unknown =>
    JSON.parse(String(raw.prepare("SELECT data FROM " + table).get()?.data));
  const written = read("cards") as Card;
  checkCard(written);
  assert.equal(written.title, "changed");
  const saved = read("archive") as typeof archive;
  const updated = read("chats") as typeof chat;
  const posted = JSON.parse(fs.readFileSync(file, "utf8")) as typeof review;
  assert.deepEqual(
    [
      saved.title,
      saved.card.claudeSessionId,
      updated.title,
      updated.claudeSessionId,
      posted.latestHeadSha,
      posted.claudeSessionId,
    ],
    ["changed", "conv-4", "changed", "conv-5", "b", "conv-6"],
  );
});

void test("a stored policy keeps its known values, reads defaults for missing keys and drops retired keys", () => {
  openBoardDb();
  const OLD = parseBoardKey("OLD") as BoardKey;
  const legacy: Record<string, unknown> = {
    ...defaultBoardPolicy(OLD),
    concurrencyCap: 7,
    budgetPerGroup: 25,
    shipRights: "merge",
    wakeMinutes: 30,
  };
  delete legacy.groupPlaybook;
  delete legacy.crossSessionInbound;
  const conn = new DatabaseSync(BOARD_DB_PATH);
  conn
    .prepare(
      `INSERT INTO boards (key, name, workspace_root, repositories, linear_team_keys, last_used_folder, policy, created_at, archived)
       VALUES (?, 'Old', NULL, '[]', '[]', NULL, ?, ?, 0)`,
    )
    .run(OLD, JSON.stringify(legacy), "2026-10-07T00:00:00.000Z");
  conn.close();
  const read = openBoardDb()
    .readBoards()
    .find((b) => b.key === OLD);
  assert.deepEqual(read?.policy, {
    ...defaultBoardPolicy(OLD),
    concurrencyCap: 7,
    budgetPerGroup: 25,
  });
});

void test("a stored policy that is JSON null or an array reads back as the defaults", () => {
  openBoardDb();
  const NUL = parseBoardKey("NUL") as BoardKey;
  const ARR = parseBoardKey("ARR") as BoardKey;
  const conn = new DatabaseSync(BOARD_DB_PATH);
  for (const [key, policy] of [
    [NUL, "null"],
    [ARR, "[1,2]"],
  ] as const) {
    conn
      .prepare(
        `INSERT INTO boards (key, name, workspace_root, repositories, linear_team_keys, last_used_folder, policy, created_at, archived)
         VALUES (?, 'Odd', NULL, '[]', '[]', NULL, ?, ?, 0)`,
      )
      .run(key, policy, "2026-10-07T00:00:00.000Z");
  }
  conn.close();
  const boards = openBoardDb().readBoards();
  for (const key of [NUL, ARR]) {
    assert.deepEqual(
      boards.find((b) => b.key === key)?.policy,
      defaultBoardPolicy(key),
    );
  }
});

test("chat worktree data survives a reopen and old chats have no worktree", async (t) => {
  const { tempRepoWithWorkspace } =
    await import("../test-support/git-fixtures.js");
  const { root, repo } = await tempRepoWithWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const db = openBoardDb();
  const at = new Date().toISOString();
  const row = {
    id: "old",
    folder: repo,
    title: "chat",
    scratch: false,
    permissionMode: "ask",
    state: "idle",
    turnLost: false,
    cost: 0,
    createdAt: at,
    updatedAt: at,
    lastMessageAt: at,
  } as const;
  db.putChat(row);
  const linked = {
    ...row,
    id: "linked",
    folder: path.join(env.dispatchDir, "chats", "linked", "repo"),
    worktree: { repo, branch: "chat/12345678" },
  };
  db.putChat(linked);
  const again = openBoardDb();
  assert.deepEqual(again.getChat(row.id), row);
  assert.deepEqual(again.getChat(linked.id), linked);
  assert.deepEqual(
    again.listChats().find((c) => c.id === linked.id),
    linked,
  );
});

test("session attachments survive reopen and disappear on session or owner deletion without queued rows", () => {
  const db = openBoardDb();
  const item = {
    id: "picture",
    name: "one",
    kind: "image" as const,
    mime: "image/png",
    size: 8,
    path: "/work/.dispatch-uploads/one",
    sha256: "digest",
  };
  for (const key of ["a", "b"]) db.queue.attachments?.save(key, "card", [item]);
  const queue = openBoardDb().queue;
  assert.deepEqual(
    queue.attachments?.list("a").map((row) => ({ ...row })),
    [item],
  );
  queue.records?.delete("a");
  assert.deepEqual(queue.attachments?.list("a"), []);
  assert.equal(queue.attachments?.list("b").length, 1);
  queue.records?.delete("card", true);
  assert.deepEqual(queue.attachments?.list("b"), []);
});

void test("restart holds card and review queues until an explicit send", async () => {
  const { insideReviews } = await import("./review.store.js");
  const review = "org__project__42";
  const file = insideReviews(review, "session.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "{}");
  const { queue } = openBoardDb();
  const db = new DatabaseSync(BOARD_DB_PATH);
  db.exec("INSERT INTO cards (id,data) VALUES ('queue-card','{}')");
  const owners = [
    ["queue-card", "other-session"],
    [review, "review:" + review],
  ];
  try {
    for (const [ownerId, sessionId] of owners) {
      for (const text of ["held", "waiting", "sending", "failed"]) {
        queue.addMessage({
          id: sessionId + text,
          ownerId,
          sessionId,
          text,
          files: [],
          state: text === "sending" ? "sending" : "waiting",
          system: false,
          clearHeld: false,
        });
      }
      queue.dropMessages(sessionId, [sessionId + "held"], true);
      db.prepare(
        "UPDATE queued_messages SET state='failed',reason='cap-reached' WHERE id=?",
      ).run(sessionId + "failed");
    }
    queue.sweepQueue();
    for (const [, key] of owners) {
      const rows = queue.records?.list(key);
      assert.ok(rows);
      assert.deepEqual(
        rows.map(({ state, reason }) => [state, reason]),
        [
          ["held", "restart"],
          ["held", "restart"],
          ["failed", "unknown"],
          ["failed", "cap-reached"],
        ],
      );
      assert.ok(rows[0].holdId);
      assert.equal(rows[0].holdId, rows[1].holdId);
      assert.deepEqual(queue.records?.waiting(key), []);
    }
  } finally {
    db.exec("DELETE FROM cards WHERE id='queue-card'");
    db.close();
    fs.unlinkSync(file);
    queue.sweepQueue();
  }
  for (const [, key] of owners) assert.deepEqual(queue.records?.list(key), []);
});
