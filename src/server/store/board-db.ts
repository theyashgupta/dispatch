import type { SessionAttachment } from "../../shared/session-attachments.js";
import { randomUUID } from "node:crypto";
import { showsQueue } from "../../shared/chat-queue.js";
import fs from "node:fs";
import path from "node:path";
import { DISPATCH_DATA_DIR } from "./data-dir.js";
import { DatabaseSync } from "node:sqlite";
import {
  DEFAULT_BOARD_KEY,
  defaultBoardPolicy,
} from "../../shared/board-key.js";
import type {
  AccountActivityEvent,
  ActivityEvent,
  Board,
  BoardKey,
  BoardSnapshot,
  Card,
  Column,
  EventType,
  ArchivedGroup,
  Item,
  OrchestrationEvent,
  SourceCursor,
  SupervisorState,
} from "../../shared/types.js";
import type { ChatPermissionMode, ChatWorktree } from "../../shared/chats.js";
import type { SessionModelChoice } from "../../shared/session-model.js";

export const BOARD_DB_PATH = path.join(DISPATCH_DATA_DIR, "board.db");

export const STORE_SCHEMA_VERSION = 3;

export const BACKUP_SLOTS = 5;

const HOUR_MS = 3_600_000;

const MAX_PUSH_SUBSCRIPTIONS = 20;

/**
 * Swallow ONLY node:sqlite's `ExperimentalWarning` so genuine deprecations still surface.
 *
 * @remarks node:sqlite emits the warning once, deferred (nextTick), when this module's `import {
 * DatabaseSync }` first evaluates. Installing this filter synchronously in the module body
 * catches that deferred emission. Never use `--no-warnings` (it hides all warnings for an
 * interactive tool).
 */
function installSqliteWarningFilter(): void {
  const original = process.emit.bind(process);
  const patched = (name: string, ...args: unknown[]): boolean => {
    const warning = args[0] as { name?: string; message?: string } | undefined;
    if (
      name === "warning" &&
      warning?.name === "ExperimentalWarning" &&
      typeof warning.message === "string" &&
      warning.message.includes("SQLite")
    ) {
      return false;
    }
    return (original as (...a: unknown[]) => boolean)(name, ...args);
  };
  process.emit = patched;
}

installSqliteWarningFilter();

export interface BoardMeta {
  syncedAt: string | null;
  workspaceFolders: string[];
  lastUsed: string | null;
  localTicketCounter?: number;
  groupTicketCounter?: number;
  identifierCounters?: Record<string, number>;
  schemaVersion?: number;
  sourceCursors?: Record<string, SourceCursor>;
  doneStopApplied?: boolean;
}

export interface ItemWrites {
  upserts: Item[];
}

export type HistoryWrite =
  | { kind: "move-card"; cardId: string; boardKey: BoardKey }
  | { kind: "delete-board"; boardKey: BoardKey };

export interface QueueMessage {
  id: string;
  sessionId: string;
  ownerId: string;
  text: string;
  files: readonly {
    name: string;
    kind: string;
    id?: string;
    mime?: string;
    path?: string;
    sha256?: string;
    size?: number;
  }[];
  clearHeld?: boolean;
  system: boolean;
  state: "waiting" | "sending";
}

export type QueueState =
  | QueueMessage["state"]
  | "held"
  | "failed"
  | "delivered"
  | "removed";

export interface QueueRow extends Omit<QueueMessage, "state"> {
  updatedAt?: number;
  state: QueueState;
  rev: number;
  position: number;
  reason: string | null;
  holdId: string | null;
}

interface QueueRecords {
  transaction<T>(step: () => T): T;
  find(id: string): QueueRow | undefined;
  list(key: string, byOwner?: boolean): QueueRow[];
  waiting(key: string): QueueRow[];
  queued(key: string): number;
  save(row: QueueRow): void;
  delete(key: string, byOwner?: boolean): void;
  onDelete?: (sessionId: string) => void;
}

export interface StoredAttachment extends SessionAttachment {
  path: string;
  sha256: string;
}
export interface QueueStore {
  attachments?: {
    forgetSend(sessionId: string, messageId: string): void;
    save(sessionId: string, ownerId: string, files: StoredAttachment[]): void;
    list(sessionId: string, inSendOrder?: boolean): StoredAttachment[];
    find(sessionId: string, id: string): StoredAttachment | undefined;
  };
  records?: QueueRecords;
  addMessage(input: QueueMessage): QueueState;
  finishTurn(sessionId: string, next?: string): boolean;
  dropMessages(sessionId: string, ids: readonly string[], keep: boolean): void;
  unsentText(sessionId: string): string | null;
  sweepQueue(): void;
}

/**
 * The store-facing surface of the SQLite persistence layer — the only place
 * node:sqlite is touched. `persist` writes the FULL card set (including each
 * `hookToken`) so secrets reach the DB; redaction stays the caller's snapshot()
 * concern (STORE-05). `cardCount` drives the one-time import decision in load().
 * @see docs/ARCHITECTURE.md#single-writer-store
 */
export interface BoardDb {
  queue: QueueStore;
  cardCount(): number;
  readAll(): { cards: Card[]; meta: Partial<BoardMeta> };
  readAllItems(): Item[];
  readBoards(): Board[];
  persist(
    cards: Card[],
    meta: BoardMeta,
    events: Omit<ActivityEvent | AccountActivityEvent, "id">[],
    itemWrites?: ItemWrites,
    boards?: Board[],
    historyWrites?: HistoryWrite[],
  ): number[];
  importParsed(parsed: Partial<BoardSnapshot>): void;
  listEvents(
    board: BoardKey,
    cardId: string | null,
    limit: number,
  ): ActivityEvent[];
  listEventsSince(
    board: BoardKey,
    cardId: string | null,
    sinceId: number,
    limit: number,
  ): ActivityEvent[];
  appendOrchestrationEvent(e: Omit<OrchestrationEvent, "id">): number;
  listOrchestrationEvents(
    board: BoardKey,
    sinceId: number,
    limit: number,
  ): OrchestrationEvent[];
  listLatestOrchestrationEvents(
    board: BoardKey,
    limit: number,
  ): OrchestrationEvent[];
  upsertArchive(row: ArchivedGroup): void;
  deleteArchive(id: string): boolean;
  getArchive(id: string): ArchivedGroup | undefined;
  listArchive(): ArchivedGroup[];
  /** Fold a WAL-consistent snapshot into the rotating `.bak.N` chain. See docs/adr/board-restore.md. */
  backupTick(force?: boolean): Promise<void>;
  /** Take the one-off, never-rotated pre-migration copy of `board.db`. See docs/adr/board-restore.md. */
  snapshotPreV3(): void;
  /** Upsert a subscription row, keyed by `endpoint`. See docs/adr/push-subscriptions.md. */
  addPushSubscription(sub: PushSubscriptionRow): boolean;
  /** Delete a subscription row by endpoint. See docs/adr/push-subscriptions.md. */
  removePushSubscription(endpoint: string): boolean;
  /** All subscription rows, for the send-time fan-out. See docs/adr/push-subscriptions.md. */
  listPushSubscriptions(): PushSubscriptionRow[];
  listChats(): ChatRow[];
  getChat(id: string): ChatRow | undefined;
  putChat(row: ChatRow): void;
  deleteChat(id: string): void;
}

interface EventRow {
  id: number;
  card_id: string | null;
  type: string;
  from_col: string | null;
  to_col: string | null;
  reason: string | null;
  source: string | null;
  ts: string;
  board_key: string;
}

/**
 * The board policy of a stored row. Each default key takes its stored value when the row has it.
 *
 * @remarks `key in stored` and not `??`, because `loopModel` and `budgetPerGroup` hold `null` on
 * purpose. A retired key such as `wakeMinutes` stays out, so it never reaches the API and goes
 * at the next board write. A stored value that is JSON `null` or an array leaves the defaults
 * alone.
 */
function mergedPolicy(row: BoardRow): Board["policy"] {
  const stored: unknown = JSON.parse(row.policy);
  const policy: Record<string, unknown> = {
    ...defaultBoardPolicy(row.key as BoardKey),
  };
  if (typeof stored === "object" && stored !== null && !Array.isArray(stored)) {
    for (const key of Object.keys(policy)) {
      if (key in stored) policy[key] = (stored as Record<string, unknown>)[key];
    }
  }
  return policy as unknown as Board["policy"];
}

function toActivityEvent(r: EventRow): ActivityEvent {
  return {
    id: r.id,
    cardId: r.card_id,
    type: r.type as EventType,
    fromCol: r.from_col as Column | null,
    toCol: r.to_col as Column | null,
    reason: r.reason,
    source: r.source,
    ts: r.ts,
    boardKey: r.board_key as BoardKey,
  };
}

interface OrchestrationEventRow {
  id: number;
  board_key: string;
  card_id: string | null;
  session_id: string | null;
  kind: string;
  data: string;
  ts: string;
}

/**
 * Parse an orchestration event data cell, falling back to an empty object.
 *
 * @remarks A cell edited by hand or truncated must not break a whole event listing.
 */
function parseEventData(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function toOrchestrationEvent(r: OrchestrationEventRow): OrchestrationEvent {
  return {
    id: r.id,
    boardKey: r.board_key as BoardKey,
    cardId: r.card_id,
    sessionId: r.session_id,
    kind: r.kind as OrchestrationEvent["kind"],
    data: parseEventData(r.data),
    ts: r.ts,
  };
}

interface BoardRow {
  key: string;
  name: string;
  workspace_root: string | null;
  repositories: string;
  linear_team_keys: string;
  last_used_folder: string | null;
  policy: string;
  created_at: string;
  archived: number;
}

export interface PushSubscriptionRow {
  endpoint: string;
  p256dh: string;
  auth: string;
  origin: string;
  createdAt: string;
}

export interface ChatRow {
  provider?: string;
  id: string;
  title: string;
  folder: string;
  scratch: boolean;
  worktree?: ChatWorktree;
  permissionMode: ChatPermissionMode;
  modelChoice?: SessionModelChoice;
  claudeAccountId?: string;
  pickedAccountId?: string;
  pendingClaudeAccountId?: string;
  claudeSessionId?: string;
  state: SupervisorState;
  turnLost: boolean;
  resumeLost?: boolean;
  firstSendFailed?: { text: string; notice: string };
  pinnedAt?: string;
  fromCardId?: string;
  ticketIds?: string[];
  cost: number;
  contextMax?: number;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
}

function bak(n: number): string {
  return `${BOARD_DB_PATH}.bak.${n}`;
}

/**
 * True only for genuine on-disk SQLite corruption, never for an engine/load, permission, disk-full, or busy failure.
 *
 * @remarks node:sqlite puts the numeric SQLite result code on `errcode`. The string `code` is
 * `"ERR_SQLITE_ERROR"` for ALL sqlite errors, so it cannot discriminate. `& 0xff` folds extended
 * codes to their primary.
 */
function isCorruption(err: unknown): boolean {
  const code = (err as { errcode?: number } | null)?.errcode;
  if (typeof code !== "number") return false;
  const primary = code & 0xff;
  return primary === 11 || primary === 26;
}

/**
 * Run fn in one IMMEDIATE transaction.
 *
 * @remarks A re-entrant call runs inline (a nested `BEGIN` would throw). BEGIN IMMEDIATE takes
 * the write lock up front so a failed lock upgrade can't strand a half-applied write. The
 * unconditional ROLLBACK on any throw prevents a stranded open txn from blocking every later
 * write.
 */
function withTxn<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn();
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw err;
  }
}

function messageQueue(db: DatabaseSync): QueueStore {
  let bootRows: { id: string; sessionId: string }[] | undefined;
  const lookup = db.prepare(
    "SELECT session_id,state FROM queued_messages WHERE id=?",
  );
  const insert = db.prepare(`INSERT INTO queued_messages
    (id,session_id,owner_id,text,files,position,state,system,created_at,updated_at)
    SELECT ?,?,?,?,?,coalesce(max(position),0)+1,?,?,?,? FROM queued_messages WHERE session_id=?`);
  const recordImages =
    db.prepare(`INSERT INTO chat_image_sends(session_id,message_id,slot,attachment_id)
    SELECT q.session_id,q.id,f.key,a.id
    FROM queued_messages q, json_each(q.files) f
    JOIN chat_attachments a ON a.session_id=q.session_id AND a.id=json_extract(f.value,'$.id')
    WHERE q.id=? AND a.kind='image' ORDER BY f.key
    ON CONFLICT(session_id,message_id,slot) DO NOTHING`);
  const clearHeld =
    db.prepare(`UPDATE queued_messages SET state='removed', text='', files='[]', rev=rev+1, updated_at=?
    WHERE session_id=? AND state='held'`);
  const deliver =
    db.prepare(`UPDATE queued_messages SET state='delivered', text='', files='[]', rev=rev+1, updated_at=?
    WHERE session_id=? AND state='sending'`);
  const claim =
    db.prepare(`UPDATE queued_messages SET state='sending', rev=rev+1, updated_at=?
    WHERE session_id=? AND id=? AND state='waiting'`);
  const hold =
    db.prepare(`UPDATE queued_messages SET state='held', rev=rev+1, updated_at=?, hold_id=coalesce(?,hold_id)
    WHERE session_id=? AND ((id IN (SELECT value FROM json_each(?)) AND state IN ('waiting','sending')) OR (? IS NOT NULL AND state='held'))`);
  const remove =
    db.prepare(`UPDATE queued_messages SET state='removed', text='', files='[]', rev=rev+1, updated_at=?
    WHERE session_id=? AND id IN (SELECT value FROM json_each(?)) AND state IN ('waiting','held')`);
  const trim = db.prepare(`DELETE FROM queued_messages WHERE id IN (
    SELECT id FROM queued_messages WHERE session_id=? AND state IN ('delivered','removed')
    ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET 50)`);
  function finishSending(sessionId: string, now: number) {
    db.prepare(
      "UPDATE queued_messages SET state='failed',reason='unknown',rev=rev+1,updated_at=? WHERE session_id=? AND state='sending' AND reason='tracked'",
    ).run(now, sessionId);
    if (deliver.run(now, sessionId).changes) trim.run(sessionId);
  }

  const unsent = db.prepare(
    `SELECT text FROM queued_messages WHERE session_id=? AND state='held' AND text<>'' ORDER BY position`,
  );
  const columns =
    "id,session_id AS sessionId,owner_id AS ownerId,text,files,position,state,system,hold_id AS holdId,reason,rev";
  function decode(row: Record<string, unknown>): QueueRow {
    return {
      ...row,
      system: Boolean(row.system),
      files: JSON.parse(String(row.files)) as QueueRow["files"],
    } as QueueRow;
  }
  const waiting = db.prepare(
    `SELECT ${columns} FROM queued_messages WHERE session_id=? AND state='waiting' ORDER BY position`,
  );
  const queued = db.prepare(
    "SELECT count(*) AS n FROM queued_messages WHERE session_id=? AND state='waiting'",
  );
  const records: QueueRecords = {
    waiting: (key) => waiting.all(key).map(decode),
    queued: (key) => Number(queued.get(key)?.n),
    transaction: (step) => withTxn(db, step),
    find(id) {
      const row = db
        .prepare(`SELECT ${columns} FROM queued_messages WHERE id=?`)
        .get(id);
      return row && decode(row);
    },
    list(key, byOwner = false) {
      return db
        .prepare(
          `SELECT ${columns}${byOwner ? ", updated_at AS updatedAt" : ""} FROM queued_messages WHERE ${byOwner ? "owner_id" : "session_id"}=? ORDER BY position`,
        )
        .all(key)
        .map(decode);
    },
    save(row) {
      const now = Date.now();
      db.prepare(`INSERT INTO queued_messages
      (id,session_id,owner_id,text,files,position,state,system,hold_id,reason,rev,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET text=excluded.text,files=excluded.files,position=excluded.position,state=excluded.state,
      hold_id=excluded.hold_id,reason=excluded.reason,rev=excluded.rev,updated_at=excluded.updated_at`).run(
        row.id,
        row.sessionId,
        row.ownerId,
        row.text,
        JSON.stringify(row.files),
        row.position,
        row.state,
        Number(row.system),
        row.holdId,
        row.reason,
        row.rev,
        now,
        now,
      );
      if (row.state === "sending" && row.files.length) recordImages.run(row.id);
      if (row.state === "removed" || row.state === "delivered")
        trim.run(row.sessionId);
    },
    delete(key, byOwner = false) {
      db.prepare(
        byOwner
          ? "DELETE FROM chat_attachments WHERE owner_id=?"
          : "DELETE FROM chat_attachments WHERE session_id=?",
      ).run(key);
      const rows = db
        .prepare(
          `DELETE FROM queued_messages WHERE ${byOwner ? "owner_id" : "session_id"}=? RETURNING session_id`,
        )
        .all(key);
      for (const id of new Set(rows.map((r) => String(r.session_id))))
        records.onDelete?.(id);
      if (!byOwner) records.onDelete?.(key);
    },
  };
  return {
    records,
    attachments: {
      forgetSend(sessionId, messageId) {
        db.prepare(
          "DELETE FROM chat_image_sends WHERE session_id=? AND message_id=?",
        ).run(sessionId, messageId);
      },
      save(sessionId, ownerId, files) {
        withTxn(db, () => {
          const insertFile = db.prepare(
            "INSERT INTO chat_attachments(session_id,owner_id,id,name,kind,mime,size,sha256,path) VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(session_id,path,sha256) DO NOTHING",
          );
          for (const file of files)
            insertFile.run(
              sessionId,
              ownerId,
              file.id,
              file.name,
              file.kind,
              file.mime,
              file.size,
              file.sha256,
              file.path,
            );
        });
      },
      find(sessionId, id) {
        return db
          .prepare(
            "SELECT id,name,kind,mime,size,sha256,path FROM chat_attachments WHERE session_id=? AND id=?",
          )
          .get(sessionId, id) as unknown as StoredAttachment | undefined;
      },
      list(sessionId, inSendOrder) {
        if (inSendOrder)
          return db
            .prepare(`SELECT a.id,a.name,a.kind,a.mime,a.size,a.sha256,a.path
          FROM chat_attachments a LEFT JOIN chat_image_sends s
          ON s.session_id=a.session_id AND s.attachment_id=a.id
          WHERE a.session_id=? ORDER BY s.seq IS NULL, s.seq, a.rowid`)
            .all(sessionId) as unknown as StoredAttachment[];
        return db
          .prepare(
            "SELECT id,name,kind,mime,size,sha256,path FROM chat_attachments WHERE session_id=? ORDER BY rowid",
          )
          .all(sessionId) as unknown as StoredAttachment[];
      },
    },
    addMessage(input) {
      return withTxn(db, () => {
        const { sessionId, id, state, ownerId, text, files, system } = input;
        const existing = lookup.get(id);
        if (existing) {
          if (existing.session_id !== sessionId)
            throw new Error("Message belongs to another session.");
          return existing.state as QueueState;
        }
        const now = Date.now();
        if (state === "sending") finishSending(sessionId, now);
        insert.run(
          id,
          sessionId,
          ownerId,
          text,
          JSON.stringify(
            files.map(({ name, kind, id, mime, size }) => ({
              name,
              kind,
              ...(id && { id, mime, size }),
            })),
          ),
          state,
          Number(system),
          now,
          now,
          sessionId,
        );
        if (state === "sending" && files.length) recordImages.run(id);
        if (
          (input.clearHeld ?? !system) &&
          clearHeld.run(now, sessionId).changes
        )
          trim.run(sessionId);
        return state;
      });
    },
    finishTurn(sessionId, next) {
      return withTxn(db, () => {
        const now = Date.now();
        finishSending(sessionId, now);
        if (next === undefined) return true;
        if (claim.run(now, sessionId, next).changes !== 1) return false;
        recordImages.run(next);
        return true;
      });
    },
    dropMessages(sessionId, ids, keep) {
      withTxn(db, () => {
        const now = Date.now();
        if (keep) {
          const holdId = showsQueue(sessionId) ? randomUUID() : null;
          hold.run(now, holdId, sessionId, JSON.stringify(ids), holdId);
        } else {
          remove.run(now, sessionId, JSON.stringify(ids));
          trim.run(sessionId);
        }
      });
    },
    unsentText(sessionId) {
      return (
        unsent
          .all(sessionId)
          .map((row) => row.text)
          .join("\n\n") || null
      );
    },
    sweepQueue() {
      const snapshot = (bootRows ??= db
        .prepare("SELECT id,session_id AS sessionId FROM queued_messages")
        .all() as { id: string; sessionId: string }[]);
      withTxn(db, () => {
        const exists = db.prepare("SELECT 1 FROM chats WHERE id=?");
        const discard = db.prepare(
          "DELETE FROM queued_messages WHERE id=? AND (? OR state IN ('waiting','held','sending','failed'))",
        );
        const recover = db.prepare(`UPDATE queued_messages SET
          state=CASE WHEN state='sending' THEN 'failed' ELSE 'held' END,
          reason=CASE WHEN state='sending' THEN 'unknown' ELSE 'restart' END,
          hold_id=CASE WHEN state='sending' THEN NULL ELSE ? END,
          updated_at=?,rev=rev+1
          WHERE id=? AND state IN ('waiting','held','sending') AND system=0`);
        const discardSystem = db.prepare(
          "DELETE FROM queued_messages WHERE id=? AND system=1 AND state IN ('waiting','held','sending','failed')",
        );
        const holds = new Map<string, string>();
        const now = Date.now();
        for (const { id, sessionId } of snapshot) {
          if (!sessionId.startsWith("chat:") || !showsQueue(sessionId)) {
            discard.run(id, 0);
            continue;
          }
          if (!exists.get(sessionId.slice(5))) {
            discard.run(id, 1);
            continue;
          }
          const holdId = holds.get(sessionId) ?? randomUUID();
          holds.set(sessionId, holdId);
          discardSystem.run(id);
          recover.run(holdId, now, id);
        }
      });
      bootRows = undefined;
    },
  };
}

/** Does a backup candidate open as a structurally-sound SQLite database? See docs/adr/board-recovery.md. */
function opensClean(candidate: string): boolean {
  let probe: DatabaseSync | undefined;
  try {
    probe = new DatabaseSync(candidate, { readOnly: true });
    const row = probe.prepare("PRAGMA integrity_check").get() as
      | { integrity_check?: string }
      | undefined;
    return row?.integrity_check === "ok";
  } catch {
    return false;
  } finally {
    try {
      probe?.close();
    } catch {}
  }
}

/** Read-only storage-health probe for the preflight report. See docs/adr/board-recovery.md. */
export function probeStorageHealth(): { ok: boolean; path: string } {
  if (!fs.existsSync(BOARD_DB_PATH)) return { ok: true, path: BOARD_DB_PATH };
  return { ok: opensClean(BOARD_DB_PATH), path: BOARD_DB_PATH };
}

/** The per-ticket workspace registry as `uninstall` reads it. See docs/adr/board-recovery.md. */
export function readWorkspaceRegistry(): {
  workspacePath: string;
  repoPaths: string[];
}[] {
  if (!fs.existsSync(BOARD_DB_PATH)) return [];
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(BOARD_DB_PATH, { readOnly: true });
    const rows = db.prepare("SELECT data FROM cards").all() as {
      data: string;
    }[];
    const out: { workspacePath: string; repoPaths: string[] }[] = [];
    for (const row of rows) {
      try {
        const card = JSON.parse(row.data) as Card;
        if (!card.workspacePath) continue;
        out.push({
          workspacePath: card.workspacePath,
          repoPaths: (card.workspace?.repos ?? [])
            .map((r) => r?.path)
            .filter((p): p is string => typeof p === "string" && p.length > 0),
        });
      } catch {
        console.warn(
          "[store] skipping a malformed card row while reading the workspace registry.",
        );
      }
    }
    return out;
  } catch {
    return [];
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

/** Quarantine an unopenable/corrupt primary and recover from the newest clean snapshot. See docs/adr/board-recovery.md. */
function quarantineAndRecover(cause: unknown): DatabaseSync {
  console.warn(
    `[store] board.db failed to open cleanly (${(cause as Error).message}), quarantining and walking the backup chain.`,
  );
  try {
    if (fs.existsSync(BOARD_DB_PATH)) {
      fs.renameSync(BOARD_DB_PATH, `${BOARD_DB_PATH}.corrupt`);
    }
  } catch {}
  for (const ext of ["-wal", "-shm"]) {
    try {
      fs.rmSync(`${BOARD_DB_PATH}${ext}`, { force: true });
    } catch {}
  }
  for (let i = 1; i <= BACKUP_SLOTS; i++) {
    if (opensClean(bak(i))) {
      try {
        fs.copyFileSync(bak(i), BOARD_DB_PATH);
        const restored = new DatabaseSync(BOARD_DB_PATH);
        console.warn(
          `[store] recovered board.db from ${bak(i)} after the primary was corrupt/unopenable.`,
        );
        return restored;
      } catch {}
    }
  }
  console.warn(
    `[store] board.db and every backup slot were unreadable, starting with an empty database.`,
  );
  try {
    fs.rmSync(BOARD_DB_PATH, { force: true });
  } catch {}
  return new DatabaseSync(BOARD_DB_PATH);
}

/** Open the primary and classify any open failure. See docs/adr/board-recovery.md. */
function connect(): DatabaseSync {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(BOARD_DB_PATH);
    const row = db.prepare("PRAGMA integrity_check").get() as
      | { integrity_check?: string }
      | undefined;
    if (row?.integrity_check === "ok") return db;
    try {
      db.close();
    } catch {}
    return quarantineAndRecover(
      new Error(
        `integrity_check reported: ${row?.integrity_check ?? "unknown"}`,
      ),
    );
  } catch (err) {
    try {
      db?.close();
    } catch {}
    if (isCorruption(err)) return quarantineAndRecover(err);
    throw new Error(
      `[store] board.db at ${BOARD_DB_PATH} could not be opened and this is NOT corruption ` +
        `(${(err as Error).message}). board.db and every backup were left untouched. ` +
        `Fix the underlying problem (file permissions on ~/.dispatch, free disk space, or a ` +
        `stuck lock) and restart, dispatch will not quarantine or overwrite your data on a ` +
        `non-corruption error.`,
      { cause: err },
    );
  }
}

/** Rebuild a BoardMeta from a loosely-typed parsed snapshot. See docs/adr/board-metadata.md. */
function toMeta(parsed: Partial<BoardSnapshot>): BoardMeta {
  return {
    syncedAt: typeof parsed.syncedAt === "string" ? parsed.syncedAt : null,
    workspaceFolders: Array.isArray(parsed.workspaceFolders)
      ? parsed.workspaceFolders
      : [],
    lastUsed: typeof parsed.lastUsed === "string" ? parsed.lastUsed : null,
  };
}

/**
 * Refuse to open a board whose persisted schema is newer than this build understands (`SESS-05`).
 *
 * @remarks A newer build may have moved data this build cannot read, so refusing is the only
 * option that is not a guess. It runs in `openBoardDb` before the boards migration and before any
 * statement is prepared, so the refusing boot changes nothing on disk.
 * @see docs/ARCHITECTURE.md#downgrade-safety
 */
export function assertSchemaOpenable(persistedSchemaVersion: number): void {
  if (persistedSchemaVersion <= STORE_SCHEMA_VERSION) return;
  throw new Error(
    `[store] ${BOARD_DB_PATH} was written by a NEWER version of dispatch than this one ` +
      `(board schema version ${persistedSchemaVersion}, this build understands ${STORE_SCHEMA_VERSION}). ` +
      `Opening it with this build would let it write a shape it cannot read back, silently ` +
      `desyncing your sessions, so it refused. Nothing was changed. board.db and every backup ` +
      `were left exactly as they were. Fix it by updating dispatch: run ` +
      `\`npx @theyashgupta/dispatch@latest\` (or restart the machine's dispatch service after ` +
      `updating) and start again. If you instead mean to stay on this older build, restore the ` +
      `pre-upgrade copy at ${BOARD_DB_PATH}.pre-boards over ${BOARD_DB_PATH} first, after you ` +
      `delete ${BOARD_DB_PATH}-wal and ${BOARD_DB_PATH}-shm. That file is ` +
      `your board as of before the newer version migrated it.`,
  );
}

const BOARD_KEY_TABLES = ["cards", "events", "archive"] as const;

function hasTable(db: DatabaseSync, name: string): boolean {
  return (
    db
      .prepare(
        "SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .get(name) !== undefined
  );
}

function hasBoardKeyColumn(db: DatabaseSync, table: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 AS ok FROM pragma_table_info(?) WHERE name = 'board_key'`,
      )
      .get(table) !== undefined
  );
}

/**
 * Delete stored Sentry items.
 *
 * @remarks The Sentry source was removed, so these rows have no reader and would only show in the Inbox Dismissed list.
 */
function purgeSentryItems(db: DatabaseSync): void {
  db.exec(`DELETE FROM items WHERE source = 'sentry'`);
}

/**
 * Delete stored Slack items.
 *
 * @remarks The Slack source was removed, so these rows have no reader and would only show in the Inbox Dismissed list.
 */
function purgeSlackItems(db: DatabaseSync): void {
  db.exec(`DELETE FROM items WHERE source = 'slack'`);
}

function persistedSchemaVersion(db: DatabaseSync): number | null {
  if (!hasTable(db, "meta")) return null;
  const row = db
    .prepare(
      "SELECT json_extract(data, '$.schemaVersion') AS v FROM meta WHERE id = 0",
    )
    .get() as { v: number | null } | undefined;
  return row === undefined ? null : (row.v ?? 0);
}

function hasBlobWithoutBoardKey(db: DatabaseSync, table: string): boolean {
  return (
    db
      .prepare(
        `SELECT 1 AS ok FROM ${table} WHERE json_extract(data, '$.boardKey') IS NULL LIMIT 1`,
      )
      .get() !== undefined
  );
}

function hasAnyRow(db: DatabaseSync): boolean {
  return BOARD_KEY_TABLES.some(
    (table) =>
      db.prepare(`SELECT 1 AS ok FROM ${table} LIMIT 1`).get() !== undefined,
  );
}

/**
 * Decide whether the boards migration has work to do, from the data and not only the counter.
 *
 * @remarks A board above {@link STORE_SCHEMA_VERSION} is never migrated, so the store's forward
 * guard can refuse it with nothing changed on disk.
 */
function boardsMigrationDue(db: DatabaseSync): boolean {
  const version = persistedSchemaVersion(db);
  if (version !== null && version > STORE_SCHEMA_VERSION) return false;
  return (
    !hasTable(db, "boards") ||
    BOARD_KEY_TABLES.some((table) => !hasBoardKeyColumn(db, table)) ||
    (version !== null && version < STORE_SCHEMA_VERSION) ||
    hasBlobWithoutBoardKey(db, "cards") ||
    hasBlobWithoutBoardKey(db, "archive")
  );
}

/** Make `board.db.pre-v3` hold the same board as the fresh pre-boards copy. See docs/adr/board-restore.md. */
function pointLegacyRestoreAtCopy(copyPath: string): void {
  const legacy = copyPath.replace(/\.pre-boards$/, ".pre-v3");
  if (legacy === copyPath) return;
  const aside = `${legacy}.before-boards`;
  const partial = `${legacy}.tmp`;
  try {
    if (fs.existsSync(legacy) && !fs.existsSync(aside))
      fs.renameSync(legacy, aside);
    fs.copyFileSync(copyPath, partial);
    fs.chmodSync(partial, 0o600);
    fs.renameSync(partial, legacy);
  } catch (err) {
    fs.rmSync(partial, { force: true });
    console.error(
      `[store] could not write ${legacy} (${(err as Error).message}). The rollback copy is ${copyPath}.`,
    );
  }
}

/** Move a version 2 board onto the boards schema. See docs/adr/board-restore.md. */
export function migrateToBoards(
  db: DatabaseSync,
  copyPath: string,
  opts: { failInTransaction?: boolean } = {},
): boolean {
  if (!boardsMigrationDue(db)) return false;
  const keepCopy = hasTable(db, "boards") && fs.existsSync(copyPath);
  if (hasAnyRow(db) && !keepCopy) {
    const partial = `${copyPath}.tmp`;
    try {
      fs.rmSync(partial, { force: true });
      db.prepare("VACUUM INTO ?").run(partial);
      fs.chmodSync(partial, 0o600);
      fs.renameSync(partial, copyPath);
    } catch (err) {
      fs.rmSync(partial, { force: true });
      throw new Error(
        `[store] the boards migration could not write its pre-migration copy at ${copyPath} ` +
          `(${(err as Error).message}). The migration did not run and board.db is unchanged. ` +
          `Free disk space or fix the permissions of the data folder, then start again.`,
        { cause: err },
      );
    }
    pointLegacyRestoreAtCopy(copyPath);
  }
  try {
    withTxn(db, () => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS boards (
          key              TEXT PRIMARY KEY,
          name             TEXT NOT NULL,
          workspace_root   TEXT,
          repositories     TEXT NOT NULL,
          linear_team_keys TEXT NOT NULL,
          last_used_folder TEXT,
          policy           TEXT NOT NULL,
          created_at       TEXT NOT NULL,
          archived         INTEGER NOT NULL DEFAULT 0
        );
      `);
      for (const table of BOARD_KEY_TABLES) {
        if (!hasBoardKeyColumn(db, table)) {
          db.exec(
            `ALTER TABLE ${table} ADD COLUMN board_key TEXT NOT NULL DEFAULT '${DEFAULT_BOARD_KEY}'`,
          );
        }
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_cards_board_key ON cards(board_key);
        CREATE INDEX IF NOT EXISTS idx_events_board_key_id ON events(board_key, id);
        CREATE INDEX IF NOT EXISTS idx_archive_board_key ON archive(board_key);
      `);
      db.prepare(
        `INSERT OR IGNORE INTO boards
           (key, name, workspace_root, repositories, linear_team_keys, last_used_folder, policy, created_at, archived)
         VALUES (?, 'Local', NULL, '[]', '[]', NULL, ?, ?, 0)`,
      ).run(
        DEFAULT_BOARD_KEY,
        JSON.stringify(defaultBoardPolicy(DEFAULT_BOARD_KEY)),
        new Date().toISOString(),
      );
      for (const table of ["cards", "archive"]) {
        db.prepare(
          `UPDATE ${table} SET data = json_set(data, '$.boardKey', board_key)
           WHERE json_extract(data, '$.boardKey') IS NULL`,
        ).run();
      }
      db.prepare(
        `UPDATE meta SET data = json_set(data, '$.schemaVersion', ?)
         WHERE id = 0 AND coalesce(json_extract(data, '$.schemaVersion'), 0) < ?`,
      ).run(STORE_SCHEMA_VERSION, STORE_SCHEMA_VERSION);
      if (opts.failInTransaction) throw new Error("forced migration failure");
    });
  } catch (err) {
    throw new Error(
      `[store] the boards migration failed and was rolled back (${(err as Error).message}). ` +
        `board.db is unchanged.` +
        (fs.existsSync(copyPath)
          ? ` The pre-migration copy is at ${copyPath}.`
          : ""),
      { cause: err },
    );
  }
  return true;
}

/**
 * Open (creating if absent) the board database at ~/.dispatch/board.db, set the WAL
 * durability pragmas, ensure the two-table schema, and return the typed store surface.
 * The DB is created inside the mode-700 ~/.dispatch dir (SECURITY: same at-rest
 * protection board.json had). Prepared statements are compiled once here and reused for
 * every mutation. Card and meta values cross into SQL ONLY as bound parameters
 * (`@id`/`@data`/`?` + json_each) — never string-concatenated, so card text (incl.
 * Linear-sourced content) cannot inject SQL (STORE tampering mitigation). The open
 * self-heals a corrupt primary from the newest clean snapshot (connect), and
 * `backupTick` folds an hourly WAL-consistent snapshot into the `.bak.N` chain.
 * @remarks On first open any pre-existing WAL (e.g. from the previous native engine) is folded in via
 * `wal_checkpoint(TRUNCATE)` before any rotation, and `busy_timeout` is set explicitly
 * (node:sqlite defaults to 0) so an hourly snapshot read-lock retries instead of throwing.
 * The schema version check runs before any table or index is created, so a refused open leaves
 * the table list unchanged, and the boards migration runs before any statement is prepared.
 * The open throws when that migration cannot write its copy or commit.
 * @see docs/ARCHITECTURE.md#single-writer-store
 */
export function openBoardDb(): BoardDb {
  fs.mkdirSync(DISPATCH_DATA_DIR, { recursive: true, mode: 0o700 });
  const db = connect();
  db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  try {
    db.prepare("SELECT value FROM json_each('[]')").all();
  } catch (err) {
    try {
      db.close();
    } catch {}
    throw new Error(
      `[store] this Node build's SQLite lacks the JSON1 json_each() function the board store ` +
        `requires (${(err as Error).message}). Use a standard Node build with JSON1 enabled.`,
      { cause: err },
    );
  }
  try {
    assertSchemaOpenable(persistedSchemaVersion(db) ?? 0);
  } catch (err) {
    try {
      db.close();
    } catch {}
    throw err;
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS cards (
      id   TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS meta (
      id   INTEGER PRIMARY KEY CHECK (id = 0),
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS events (
      id       INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id  TEXT,
      type     TEXT NOT NULL,
      from_col TEXT,
      to_col   TEXT,
      reason   TEXT,
      source   TEXT,
      ts       TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_events_card_id ON events(card_id);
    CREATE TABLE IF NOT EXISTS archive (
      id          TEXT PRIMARY KEY,
      data        TEXT NOT NULL,
      archived_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_attachments (
      session_id TEXT NOT NULL, owner_id TEXT NOT NULL, id TEXT NOT NULL,
      name TEXT NOT NULL, kind TEXT NOT NULL, mime TEXT NOT NULL,
      size INTEGER NOT NULL, sha256 TEXT NOT NULL, path TEXT NOT NULL,
      PRIMARY KEY(session_id,id), UNIQUE(session_id,path,sha256)
    );
    CREATE TABLE IF NOT EXISTS chat_image_sends (
      seq INTEGER PRIMARY KEY,
      session_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      slot INTEGER NOT NULL,
      attachment_id TEXT NOT NULL,
      UNIQUE(session_id,message_id,slot),
      FOREIGN KEY(session_id,attachment_id) REFERENCES chat_attachments(session_id,id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS chat_image_order ON chat_image_sends(session_id,attachment_id,seq);
    CREATE TABLE IF NOT EXISTS queued_messages (
      id TEXT PRIMARY KEY NOT NULL,
      session_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      text TEXT NOT NULL,
      files TEXT NOT NULL,
      position INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('waiting','held','sending','failed','delivered','removed')),
      system INTEGER NOT NULL CHECK(system IN (0,1)),
      hold_id TEXT,
      reason TEXT,
      rev INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      UNIQUE(session_id, position)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS queued_sending ON queued_messages(session_id) WHERE state='sending';
    CREATE TABLE IF NOT EXISTS chats (
      id   TEXT PRIMARY KEY,
      data TEXT NOT NULL
    );
    CREATE TEMP TRIGGER IF NOT EXISTS clear_image_send AFTER UPDATE OF state ON queued_messages
    WHEN NEW.state='removed' OR (NEW.state='failed' AND NEW.reason IS NOT 'unknown')
      OR (NEW.state='sending' AND OLD.state<>'sending')
    BEGIN
      DELETE FROM chat_image_sends WHERE session_id=NEW.session_id AND message_id=NEW.id;
    END;
    CREATE TEMP TRIGGER IF NOT EXISTS clear_failed_first AFTER UPDATE OF state ON queued_messages
    WHEN NEW.id = NEW.owner_id AND NEW.state IN ('delivered','removed')
    BEGIN
      UPDATE chats SET data=json_remove(data,'$.firstSendFailed') WHERE id=NEW.id;
    END;
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint   TEXT PRIMARY KEY,
      p256dh     TEXT NOT NULL,
      auth       TEXT NOT NULL,
      origin     TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS items (
      id     TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      state  TEXT NOT NULL,
      data   TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_source_state ON items(source, state);
    CREATE TABLE IF NOT EXISTS orchestration_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      board_key  TEXT NOT NULL,
      card_id    TEXT,
      session_id TEXT,
      kind       TEXT NOT NULL,
      data       TEXT NOT NULL,
      ts         TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_orchestration_events_board_id ON orchestration_events(board_key, id);
  `);
  try {
    migrateToBoards(db, `${BOARD_DB_PATH}.pre-boards`);
    purgeSentryItems(db);
    purgeSlackItems(db);
  } catch (err) {
    try {
      db.close();
    } catch {}
    throw err;
  }

  const upsertCard = db.prepare(
    `INSERT INTO cards (id, data, board_key) VALUES (@id, @data, @boardKey)
     ON CONFLICT(id) DO UPDATE SET data = excluded.data, board_key = excluded.board_key`,
  );
  const deleteGone = db.prepare(
    `DELETE FROM cards WHERE id NOT IN (SELECT value FROM json_each(?))`,
  );
  const writeMeta = db.prepare(
    `INSERT INTO meta (id, data) VALUES (0, @data)
     ON CONFLICT(id) DO UPDATE SET data = excluded.data`,
  );
  const selectCards = db.prepare(`SELECT data FROM cards`);
  const selectMeta = db.prepare(`SELECT data FROM meta WHERE id = 0`);
  const countCards = db.prepare(`SELECT COUNT(*) AS n FROM cards`);
  const insertEvent = db.prepare(
    `INSERT INTO events (card_id, type, from_col, to_col, reason, source, ts, board_key)
     VALUES (@cardId, @type, @fromCol, @toCol, @reason, @source, @ts, @boardKey)`,
  );
  const selectEvents = db.prepare(
    `SELECT id, card_id, type, from_col, to_col, reason, source, ts, board_key
       FROM events WHERE board_key = ? ORDER BY id DESC LIMIT ?`,
  );
  const selectEventsByCard = db.prepare(
    `SELECT id, card_id, type, from_col, to_col, reason, source, ts, board_key
       FROM events WHERE board_key = ? AND card_id = ? ORDER BY id DESC LIMIT ?`,
  );
  const selectEventsSince = db.prepare(
    `SELECT id, card_id, type, from_col, to_col, reason, source, ts, board_key
       FROM events WHERE board_key = ? AND (? IS NULL OR card_id = ?) AND id > ? ORDER BY id ASC LIMIT ?`,
  );
  const insertOrchestrationEvent = db.prepare(
    `INSERT INTO orchestration_events (board_key, card_id, session_id, kind, data, ts)
     VALUES (@boardKey, @cardId, @sessionId, @kind, @data, @ts)`,
  );
  const selectOrchestrationEvents = db.prepare(
    `SELECT id, board_key, card_id, session_id, kind, data, ts
       FROM orchestration_events WHERE board_key = ? AND id > ? ORDER BY id ASC LIMIT ?`,
  );
  const selectLatestOrchestrationEvents = db.prepare(
    `SELECT id, board_key, card_id, session_id, kind, data, ts
       FROM orchestration_events WHERE board_key = ? ORDER BY id DESC LIMIT ?`,
  );
  const evictExcessPushSubscriptions = db.prepare(
    `DELETE FROM push_subscriptions
      WHERE NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint = @endpoint)
        AND endpoint IN (
          SELECT endpoint FROM push_subscriptions
           ORDER BY created_at
           LIMIT MAX(0, (SELECT COUNT(*) FROM push_subscriptions) - ${MAX_PUSH_SUBSCRIPTIONS - 1}))`,
  );
  const upsertPushSubscription = db.prepare(
    `INSERT INTO push_subscriptions (endpoint, p256dh, auth, origin, created_at)
     SELECT @endpoint, @p256dh, @auth, @origin, @createdAt
     WHERE (SELECT COUNT(*) FROM push_subscriptions) < ${MAX_PUSH_SUBSCRIPTIONS}
        OR EXISTS (SELECT 1 FROM push_subscriptions WHERE endpoint = @endpoint)
     ON CONFLICT(endpoint) DO UPDATE SET
       p256dh = excluded.p256dh, auth = excluded.auth, origin = excluded.origin,
       created_at = excluded.created_at`,
  );
  const deletePushSubscription = db.prepare(
    `DELETE FROM push_subscriptions WHERE endpoint = ?`,
  );
  const upsertArchive = db.prepare(
    `INSERT INTO archive (id, data, archived_at, board_key) VALUES (@id, @data, @archivedAt, @boardKey)
     ON CONFLICT(id) DO UPDATE SET data = excluded.data, archived_at = excluded.archived_at, board_key = excluded.board_key`,
  );
  const deleteArchive = db.prepare(`DELETE FROM archive WHERE id = ?`);
  const selectArchiveById = db.prepare(`SELECT data FROM archive WHERE id = ?`);
  const selectArchive = db.prepare(
    `SELECT data FROM archive ORDER BY archived_at DESC, id ASC`,
  );
  const upsertChat = db.prepare(
    `INSERT INTO chats (id, data) VALUES (@id, @data)
     ON CONFLICT(id) DO UPDATE SET data = CASE
       WHEN json_type(chats.data,'$.firstSendFailed') IS NULL AND json_type(excluded.data,'$.firstSendFailed') IS NOT NULL
       THEN json_remove(excluded.data,'$.firstSendFailed') ELSE excluded.data END`,
  );
  const selectChatById = db.prepare(`SELECT data FROM chats WHERE id = ?`);
  const selectChats = db.prepare(`SELECT data FROM chats`);
  const deleteChatById = db.prepare(`DELETE FROM chats WHERE id = ?`);
  const selectPushSubscriptions = db.prepare(
    `SELECT endpoint, p256dh, auth, origin, created_at FROM push_subscriptions`,
  );
  const upsertItem = db.prepare(
    `INSERT INTO items (id, source, state, data) VALUES (@id, @source, @state, @data)
     ON CONFLICT(id) DO UPDATE SET source = excluded.source, state = excluded.state, data = excluded.data`,
  );
  const selectItems = db.prepare(`SELECT id, data FROM items`);
  const selectBoards = db.prepare(
    `SELECT * FROM boards ORDER BY created_at, key`,
  );
  const upsertBoard = db.prepare(
    `INSERT INTO boards (key, name, workspace_root, repositories, linear_team_keys, last_used_folder, policy, created_at, archived)
     VALUES (@key, @name, @workspaceRoot, @repositories, @linearTeamKeys, @lastUsedFolder, @policy, @createdAt, @archived)
     ON CONFLICT(key) DO UPDATE SET name = excluded.name, workspace_root = excluded.workspace_root,
       repositories = excluded.repositories, linear_team_keys = excluded.linear_team_keys,
       last_used_folder = excluded.last_used_folder, policy = excluded.policy,
       archived = excluded.archived`,
  );
  const moveCardEvents = db.prepare(
    `UPDATE events SET board_key = ? WHERE card_id = ?`,
  );
  const moveCardOrchestrationEvents = db.prepare(
    `UPDATE orchestration_events SET board_key = ? WHERE card_id = ?`,
  );
  const moveCardArchive = db.prepare(
    `UPDATE archive SET board_key = ?, data = json_set(data, '$.boardKey', ?) WHERE id = ?`,
  );
  const deleteBoardRow = db.prepare(`DELETE FROM boards WHERE key = ?`);
  const deleteBoardEvents = db.prepare(
    `DELETE FROM events WHERE board_key = ?`,
  );
  const deleteBoardOrchestrationEvents = db.prepare(
    `DELETE FROM orchestration_events WHERE board_key = ?`,
  );
  const deleteBoardArchive = db.prepare(
    `DELETE FROM archive WHERE board_key = ? OR json_extract(data, '$.boardKey') = ?`,
  );

  function applyHistoryWrite(write: HistoryWrite): void {
    if (write.kind === "move-card") {
      moveCardEvents.run(write.boardKey, write.cardId);
      moveCardOrchestrationEvents.run(write.boardKey, write.cardId);
      moveCardArchive.run(write.boardKey, write.boardKey, write.cardId);
      return;
    }
    deleteBoardRow.run(write.boardKey);
    deleteBoardEvents.run(write.boardKey);
    deleteBoardOrchestrationEvents.run(write.boardKey);
    deleteBoardArchive.run(write.boardKey, write.boardKey);
  }

  function persistTxn(
    cards: Card[],
    meta: BoardMeta,
    events: Omit<ActivityEvent | AccountActivityEvent, "id">[],
    itemWrites?: ItemWrites,
    boards: Board[] = [],
    historyWrites: HistoryWrite[] = [],
  ): number[] {
    return withTxn(db, () => {
      for (const write of historyWrites) applyHistoryWrite(write);
      for (const board of boards) {
        upsertBoard.run({
          key: board.key,
          name: board.name,
          workspaceRoot: board.workspaceRoot,
          repositories: JSON.stringify(board.repositories),
          linearTeamKeys: JSON.stringify(board.linearTeamKeys),
          lastUsedFolder: board.lastUsedFolder,
          policy: JSON.stringify(board.policy),
          createdAt: board.createdAt,
          archived: board.archived ? 1 : 0,
        });
      }
      const ids: string[] = [];
      for (const card of cards) {
        const boardKey = card.boardKey ?? DEFAULT_BOARD_KEY;
        upsertCard.run({
          id: card.id,
          data: JSON.stringify({ ...card, boardKey }),
          boardKey,
        });
        ids.push(card.id);
      }
      deleteGone.run(JSON.stringify(ids));
      writeMeta.run({ data: JSON.stringify(meta) });
      for (const item of itemWrites?.upserts ?? []) {
        upsertItem.run({
          id: item.id,
          source: item.source,
          state: item.state,
          data: JSON.stringify(item),
        });
      }
      const eventIds: number[] = [];
      for (const e of events) {
        const info = insertEvent.run({
          cardId: e.cardId ?? null,
          type: e.type,
          fromCol: e.fromCol ?? null,
          toCol: e.toCol ?? null,
          reason: e.reason ?? null,
          source: e.source ?? null,
          ts: e.ts,
          boardKey: e.boardKey ?? DEFAULT_BOARD_KEY,
        });
        eventIds.push(Number(info.lastInsertRowid));
      }
      return eventIds;
    });
  }

  let backupFailureLogged = false;

  return {
    cardCount() {
      return (countCards.get() as { n: number }).n;
    },
    readAllItems() {
      const items: Item[] = [];
      for (const row of selectItems.all() as { id: string; data: string }[]) {
        try {
          items.push(JSON.parse(row.data) as Item);
        } catch {
          console.error(`[board-db] skipping unreadable items row ${row.id}`);
        }
      }
      return items;
    },
    readAll() {
      const cards = (selectCards.all() as { data: string }[]).map(
        (row) => JSON.parse(row.data) as Card,
      );
      const metaRow = selectMeta.get() as { data: string } | undefined;
      const meta = metaRow
        ? (JSON.parse(metaRow.data) as Partial<BoardMeta>)
        : {};
      return { cards, meta };
    },
    readBoards() {
      return (selectBoards.all() as unknown as BoardRow[]).map((row) => ({
        key: row.key as BoardKey,
        name: row.name,
        workspaceRoot: row.workspace_root,
        repositories: JSON.parse(row.repositories) as Board["repositories"],
        linearTeamKeys: JSON.parse(row.linear_team_keys) as string[],
        lastUsedFolder: row.last_used_folder,
        policy: mergedPolicy(row),
        createdAt: row.created_at,
        archived: row.archived === 1,
      }));
    },
    persist(cards, meta, events, itemWrites, boards, historyWrites) {
      return persistTxn(cards, meta, events, itemWrites, boards, historyWrites);
    },
    importParsed(parsed) {
      const cards = Array.isArray(parsed.cards) ? parsed.cards : [];
      persistTxn(cards, toMeta(parsed), []);
    },
    listEvents(board, cardId, limit) {
      return (
        cardId == null
          ? selectEvents.all(board, limit)
          : selectEventsByCard.all(board, cardId, limit)
      ).map((r) => toActivityEvent(r as unknown as EventRow));
    },
    listEventsSince(board, cardId, sinceId, limit) {
      return selectEventsSince
        .all(board, cardId, cardId, sinceId, limit)
        .map((r) => toActivityEvent(r as unknown as EventRow));
    },
    queue: messageQueue(db),
    appendOrchestrationEvent(e) {
      const info = insertOrchestrationEvent.run({
        boardKey: e.boardKey,
        cardId: e.cardId,
        sessionId: e.sessionId,
        kind: e.kind,
        data: JSON.stringify(e.data),
        ts: e.ts,
      });
      return Number(info.lastInsertRowid);
    },
    listOrchestrationEvents(board, sinceId, limit) {
      return (
        selectOrchestrationEvents.all(
          board,
          sinceId,
          limit,
        ) as unknown as OrchestrationEventRow[]
      ).map(toOrchestrationEvent);
    },
    listLatestOrchestrationEvents(board, limit) {
      return (
        selectLatestOrchestrationEvents.all(
          board,
          limit,
        ) as unknown as OrchestrationEventRow[]
      ).map(toOrchestrationEvent);
    },
    backupTick(force?: boolean): Promise<void> {
      try {
        let elapsed = true;
        if (!force) {
          try {
            const { mtimeMs } = fs.statSync(bak(1));
            elapsed = Date.now() - mtimeMs >= HOUR_MS;
          } catch {}
        }
        if (elapsed) {
          const tmp = `${BOARD_DB_PATH}.bak.tmp`;
          fs.rmSync(tmp, { force: true });
          db.prepare("VACUUM INTO ?").run(tmp);
          for (let i = BACKUP_SLOTS - 1; i >= 1; i--) {
            try {
              fs.renameSync(bak(i), bak(i + 1));
            } catch {}
          }
          fs.renameSync(tmp, bak(1));
        }
      } catch (err) {
        if (!backupFailureLogged) {
          backupFailureLogged = true;
          console.error(
            "[store] board.db backup failed (primary write unaffected):",
            (err as Error).message,
          );
        }
      }
      return Promise.resolve();
    },
    snapshotPreV3() {
      const target = `${BOARD_DB_PATH}.pre-v3`;
      try {
        if (!fs.existsSync(target)) {
          db.prepare("VACUUM INTO ?").run(target);
        }
      } catch (err) {
        console.error(
          "[store] board.db.pre-v3 snapshot failed (migration proceeds unaffected):",
          (err as Error).message,
        );
      }
    },
    upsertArchive(row) {
      const boardKey = row.boardKey ?? row.card.boardKey ?? DEFAULT_BOARD_KEY;
      upsertArchive.run({
        id: row.id,
        data: JSON.stringify({ ...row, boardKey }),
        archivedAt: row.archivedAt,
        boardKey,
      });
    },
    deleteArchive(id) {
      const info = deleteArchive.run(id);
      return Number(info.changes) > 0;
    },
    getArchive(id) {
      const row = selectArchiveById.get(id) as { data: string } | undefined;
      return row ? (JSON.parse(row.data) as ArchivedGroup) : undefined;
    },
    listArchive() {
      const rows = selectArchive.all() as { data: string }[];
      return rows.map((r) => JSON.parse(r.data) as ArchivedGroup);
    },
    listChats() {
      const rows = selectChats.all() as { data: string }[];
      return rows.map((r) => JSON.parse(r.data) as ChatRow);
    },
    getChat(id) {
      const row = selectChatById.get(id) as { data: string } | undefined;
      return row ? (JSON.parse(row.data) as ChatRow) : undefined;
    },
    putChat(row) {
      upsertChat.run({ id: row.id, data: JSON.stringify(row) });
    },
    deleteChat(id) {
      db.prepare("DELETE FROM chat_attachments WHERE session_id=?").run(
        "chat:" + id,
      );
      deleteChatById.run(id);
    },
    addPushSubscription(sub) {
      evictExcessPushSubscriptions.run({ endpoint: sub.endpoint });
      const info = upsertPushSubscription.run({
        endpoint: sub.endpoint,
        p256dh: sub.p256dh,
        auth: sub.auth,
        origin: sub.origin,
        createdAt: sub.createdAt,
      });
      return Number(info.changes) > 0;
    },
    removePushSubscription(endpoint) {
      const info = deletePushSubscription.run(endpoint);
      return Number(info.changes) > 0;
    },
    listPushSubscriptions() {
      const rows = selectPushSubscriptions.all() as {
        endpoint: string;
        p256dh: string;
        auth: string;
        origin: string;
        created_at: string;
      }[];
      return rows.map((r) => ({
        endpoint: r.endpoint,
        p256dh: r.p256dh,
        auth: r.auth,
        origin: r.origin,
        createdAt: r.created_at,
      }));
    },
  };
}
