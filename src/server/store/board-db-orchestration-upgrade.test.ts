import test, { after } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { isolateEnv } from "../test-support/fixtures.js";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
  parseBoardKey,
} from "../../shared/board-key.js";
import type { Board, BoardKey, Card } from "../../shared/types.js";

const env = isolateEnv();
after(() => env.cleanup());
const { openBoardDb, BOARD_DB_PATH } = await import("./board-db.js");

const SBX = parseBoardKey("SBX") as BoardKey;
const AT = "2026-10-07T00:00:00.000Z";
const RETIRED_POLICY_KEYS = [
  "orchestratorModel",
  "wakeMinutes",
  "roadmapApproval",
  "shipRights",
];
const LEGACY_CARD_FIELDS = [
  "createdByOrchestrator",
  "ownerOrchestrator",
  "startQueued",
  "dependsOn",
  "shipFlow",
];

const orchestratorCard = {
  id: "SBX-1",
  issueId: "SBX-1",
  identifier: "SBX-1",
  title: "Orchestrator: main",
  description: "",
  priority: 0,
  column: "todo",
  updatedAt: AT,
  source: "orchestrator",
  boardKey: SBX,
  ownerOrchestrator: "main",
  activeSessionId: "SBX-1",
  tmuxSession: "dsp-SBX-1",
  sessions: [
    { id: "SBX-1", createdAt: AT, updatedAt: AT, tmuxSession: "dsp-SBX-1" },
  ],
} as unknown as Card;

const ticketCard = {
  id: "SBX-2",
  issueId: "SBX-2",
  identifier: "SBX-2",
  title: "Ticket",
  description: "",
  priority: 0,
  column: "todo",
  updatedAt: AT,
  source: "local",
  boardKey: SBX,
  createdByOrchestrator: "main",
  ownerOrchestrator: "main",
  startQueued: true,
  dependsOn: ["SBX-3"],
  shipFlow: { state: "running", branches: [] },
} as unknown as Card;

const sandbox: Board = {
  key: SBX,
  name: "Sandbox",
  workspaceRoot: null,
  repositories: [],
  linearTeamKeys: [],
  lastUsedFolder: null,
  policy: defaultBoardPolicy(SBX),
  createdAt: AT,
  archived: false,
};

/**
 * Write a version 3 `board.db` in the shape an orchestrator build left behind.
 *
 * @remarks The current open creates the base tables; the raw steps add the column, the two tables
 * and the rows that only the older build wrote.
 */
function seedOldDatabase(): void {
  openBoardDb().persist(
    [orchestratorCard, ticketCard],
    { schemaVersion: 3 } as never,
    [],
    undefined,
    [sandbox],
  );
  const conn = new DatabaseSync(BOARD_DB_PATH);
  conn.exec(`
    ALTER TABLE boards ADD COLUMN orchestrators TEXT NOT NULL DEFAULT '[]';
    CREATE TABLE orchestrator_tokens (
      token_hash      TEXT PRIMARY KEY,
      board_key       TEXT NOT NULL,
      orchestrator_id TEXT NOT NULL,
      created_at      TEXT NOT NULL,
      revoked_at      TEXT
    );
    CREATE TABLE decision_items (
      id        TEXT PRIMARY KEY,
      board_key TEXT NOT NULL,
      state     TEXT NOT NULL,
      data      TEXT NOT NULL
    );
  `);
  const records = [
    { id: "main", name: "Main", role: "main", cardId: "SBX-1" },
    { id: "infra", name: "Infra", role: "extra", cardId: null },
  ];
  conn
    .prepare("UPDATE boards SET orchestrators = ?, policy = ? WHERE key = ?")
    .run(
      JSON.stringify(records),
      JSON.stringify({
        ...defaultBoardPolicy(SBX),
        concurrencyCap: 5,
        orchestratorModel: "opus",
        wakeMinutes: 15,
        roadmapApproval: "rules",
        shipRights: "merge",
      }),
      SBX,
    );
  conn
    .prepare(
      "INSERT INTO orchestrator_tokens VALUES ('hash', 'SBX', 'main', ?, NULL)",
    )
    .run(AT);
  conn
    .prepare(
      "INSERT INTO decision_items VALUES ('d1', 'SBX', 'open', '{\"id\":\"d1\"}')",
    )
    .run();
  conn
    .prepare(
      `INSERT INTO orchestration_events (board_key, card_id, session_id, kind, data, ts)
       VALUES ('SBX', 'SBX-1', NULL, 'tool_call', '{}', ?)`,
    )
    .run(AT);
  conn.close();
}

/** Run one read on a fresh raw connection and close it. */
function rawRead<T>(read: (conn: DatabaseSync) => T): T {
  const conn = new DatabaseSync(BOARD_DB_PATH);
  try {
    return read(conn);
  } finally {
    conn.close();
  }
}

function countRows(table: string): number {
  return rawRead(
    (conn) =>
      (
        conn.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
          n: number;
        }
      ).n,
  );
}

function readSchemaVersion(): unknown {
  return rawRead(
    (conn) =>
      (
        conn
          .prepare(
            "SELECT json_extract(data, '$.schemaVersion') AS v FROM meta WHERE id = 0",
          )
          .get() as { v: unknown }
      ).v,
  );
}

seedOldDatabase();
const { store } = await import("./board.store.js");

void test("an orchestrator build's database loads with no orchestrator state", async () => {
  await store.load();
  assert.equal(readSchemaVersion(), 3);
  const board = store.getBoard(SBX);
  assert.ok(board);
  assert.equal("orchestrators" in board, false);
  for (const key of RETIRED_POLICY_KEYS) {
    assert.equal(key in board.policy, false, key);
  }
  assert.equal(board.policy.concurrencyCap, 5);
  const ticket = store.getCard("SBX-2");
  assert.ok(ticket);
  for (const field of LEGACY_CARD_FIELDS) {
    assert.equal(field in ticket, false, field);
  }
  assert.equal(countRows("orchestrator_tokens"), 1);
  assert.equal(countRows("decision_items"), 1);
  assert.equal(countRows("orchestration_events"), 1);
});

void test("an older build's board upsert that names the orchestrators column still works", () => {
  rawRead((conn) =>
    conn
      .prepare(
        `INSERT INTO boards (key, name, workspace_root, repositories, linear_team_keys, last_used_folder, policy, orchestrators, created_at, archived)
         VALUES (?, 'Renamed', NULL, '[]', '[]', NULL, ?, '[]', ?, 0)
         ON CONFLICT(key) DO UPDATE SET name = excluded.name, policy = excluded.policy,
           orchestrators = excluded.orchestrators`,
      )
      .run(SBX, JSON.stringify(defaultBoardPolicy(SBX)), AT),
  );
  const boards = openBoardDb().readBoards();
  const renamed = boards.find((b) => b.key === SBX);
  assert.equal(renamed?.name, "Renamed");
  assert.equal("orchestrators" in (renamed ?? {}), false);
  assert.ok(boards.some((b) => b.key === DEFAULT_BOARD_KEY));
});

void test("removeOrchestratorCards removes only the orchestrator card and the removal persists", async () => {
  const removed = await store.removeOrchestratorCards();
  assert.deepEqual(
    removed.map((c) => c.id),
    ["SBX-1"],
  );
  assert.equal(removed[0]?.sessions?.[0]?.tmuxSession, "dsp-SBX-1");
  assert.equal(store.getCard("SBX-1"), undefined);
  assert.ok(store.getCard("SBX-2"));
  const rows = rawRead(
    (conn) =>
      conn.prepare("SELECT id, data FROM cards ORDER BY id").all() as {
        id: string;
        data: string;
      }[],
  );
  assert.deepEqual(
    rows.map((r) => r.id),
    ["SBX-2"],
  );
  const stored = JSON.parse(rows[0]?.data ?? "{}") as Record<string, unknown>;
  for (const field of LEGACY_CARD_FIELDS) {
    assert.equal(field in stored, false, field);
  }
  assert.deepEqual(await store.removeOrchestratorCards(), []);
  assert.equal(readSchemaVersion(), 3);
});
