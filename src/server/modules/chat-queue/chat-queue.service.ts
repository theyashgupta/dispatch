import { SWITCH_QUEUE_FAILURE } from "../../../shared/chats.js";
import { uploadLocation } from "../chat-attachments/index.js";
import { randomUUID } from "node:crypto";
import {
  showsQueue,
  type Delivery,
  type SteerResult,
} from "../../../shared/chat-queue.js";
import { ConflictError, NotFoundError } from "../../shared/errors/index.js";
import { withTurnAdmission } from "../updates/index.js";
import {
  messageQueue as openQueue,
  type QueueMessage,
  type QueueRow,
} from "./data/index.js";

interface PendingChanges {
  hold: string[];
  remove: string[];
}
const steering = new Map<string, string>();
const pending = new Map<string, PendingChanges>();
const pendingReadHolds = new Map<string, Set<string>>();

let stops = 0;
const lastStop = new Map<string, { count: number; holdId: string | null }>();

export function stopCount() {
  return stops;
}

function stopSince(key: string, arrival: number) {
  const stop = lastStop.get(key);
  return stop && stop.count > arrival ? stop : null;
}

export function recordStop(
  sessionId: string,
  holdId = lastStop.get(sessionId)?.holdId ?? null,
) {
  lastStop.set(sessionId, { count: ++stops, holdId });
}

function clearPending(key: string) {
  for (const [id, session] of steering)
    if (session === key) steering.delete(id);
  lastStop.delete(key);
  pending.delete(key);
  pendingReadHolds.delete(key);
}

/** A failed removal must commit before another claim can send text already returned to the composer. */
function flush(sessionId: string) {
  const ids = pending.get(sessionId);
  if (!ids) return;
  dropMessages(sessionId, ids.remove, false);
  dropMessages(sessionId, ids.hold, true);
  pending.delete(sessionId);
}

export function addMessage(input: QueueMessage) {
  flush(input.sessionId);
  const state = messageQueue().addMessage(input);
  pendingReadHolds.get(input.sessionId)?.add(input.id);
  return state;
}

function dropMessages(
  sessionId: string,
  ids: readonly string[],
  keep: boolean,
) {
  if (ids.length) messageQueue().dropMessages(sessionId, ids, keep);
}

export function unsentText(sessionId: string) {
  try {
    flush(sessionId);
  } catch {
    console.warn("[stream] message queue retry failed");
  }
  try {
    const text = messageQueue().unsentText(sessionId);
    return showsQueue(sessionId) ? null : text;
  } catch {
    console.warn("[stream] message queue read failed");
    return null;
  }
}

let sweepDue = false;

function messageQueue() {
  const queue = openQueue();
  if (sweepDue) {
    queue.sweepQueue();
    sweepDue = false;
    pending.clear();
    pendingReadHolds.clear();
  }
  return queue;
}

export function sweepQueue() {
  sweepDue = true;
  try {
    messageQueue();
  } catch {
    console.warn("[stream] message queue sweep failed");
  }
}

export function endMessage(
  sessionId: string,
  current: string | null,
  next?: string,
): boolean {
  if (current === null && next === undefined) return true;
  try {
    flush(sessionId);
    return messageQueue().finishTurn(sessionId, next);
  } catch {
    console.warn("[stream] message queue write failed");
    return false;
  }
}

export function settleMessages(
  sessionId: string,
  ids: readonly string[],
  keep: boolean,
) {
  if (!ids.length) return;
  try {
    const queue = messageQueue();
    if (queue.records && !queue.records.onDelete)
      queue.records.onDelete = clearPending;
    queue.dropMessages(sessionId, ids, keep);
  } catch {
    console.warn("[stream] message queue write failed");
    const retry: PendingChanges = pending.get(sessionId) ?? {
      hold: [],
      remove: [],
    };
    if (keep) retry.hold.push(...ids);
    else retry.remove.push(...ids);
    pending.set(sessionId, retry);
  }
}

export const HELD_MAX = 10;
export const HELD_BYTES_MAX = 20 * 1024 * 1024;

interface QueuePort {
  steer?(
    input: QueueMessage,
  ): ((finish: (result: SteerResult) => void) => void) | undefined;
  running(sessionId: string): boolean;
  check(
    owner: string,
    session: string,
    retry: boolean,
    selected?: QueueRow,
  ): void;
  pump(owner: string, session: string): void;
  prepare(owner: string, key: string): Promise<void>;
}
let port: QueuePort;
let validateEdit: ((row: QueueRow, text: string) => Promise<void>) | undefined;
export function setQueueValidator(validate: NonNullable<typeof validateEdit>) {
  validateEdit = validate;
}
export function setQueuePort(value: QueuePort) {
  port = value;
}

function records() {
  const db = messageQueue().records;
  if (!db) throw new Error("Queue storage unavailable");
  return db;
}
export function deleteQueue(sessionId: string) {
  try {
    records().delete(sessionId);
    return true;
  } catch {
    console.warn("[stream] message queue delete failed");
    return false;
  } finally {
    clearPending(sessionId);
  }
}

/** Cached sends keep their original delivery path even if a stored queue cannot be read. */
export function holdUnreadQueue(key: string, cachedIds: string[]) {
  const excluded = pendingReadHolds.get(key) ?? new Set<string>();
  for (const id of cachedIds) excluded.add(id);
  pendingReadHolds.set(key, excluded);
  try {
    retryReadHold(key);
  } catch {
    console.warn("[stream] queue hold deferred");
  }
}

function retryReadHold(key: string) {
  const excluded = pendingReadHolds.get(key);
  if (!excluded) return;
  const db = records();
  db.onDelete = clearPending;
  db.transaction(() => {
    const rows = db.list(key);
    const unread = (row: QueueRow) =>
      row.state === "waiting" && !row.system && !excluded.has(row.id);
    if (!rows.some(unread)) return;
    const holdId = randomUUID();
    for (const row of rows) {
      if (unread(row) || (row.state === "held" && !row.system))
        change(row, { state: "held", reason: "queue-read-failed", holdId });
    }
  });
  pendingReadHolds.delete(key);
}

export function waitingRows(key: string) {
  try {
    flush(key);
    retryReadHold(key);
    return messageQueue().records?.waiting(key);
  } catch {
    console.warn("[stream] message queue read failed");
    return null;
  }
}
/** A fallback can hide messages meant for the previous provider. */
function readForSwitch<T>(read: (db: ReturnType<typeof records>) => T): T {
  try {
    return read(records());
  } catch {
    const reason = SWITCH_QUEUE_FAILURE;
    throw new ConflictError("queue-read-failed", { reason, message: reason });
  }
}

export function queuedCount(key: string, fallback: number, mode?: "switch") {
  if (mode === "switch") return readForSwitch((db) => db.queued(key));
  try {
    return messageQueue().records?.queued(key) ?? fallback;
  } catch {
    console.warn("[stream] queue count failed");
    return sweepDue ? 0 : fallback;
  }
}
function readRows(key: string, byOwner = false) {
  try {
    if (byOwner) return records().list(key, true);
    return messageQueue().records?.list(key) ?? [];
  } catch (error) {
    if (sweepDue) return [];
    throw error;
  }
}
export function sessionRows(key: string, mode?: "switch") {
  if (mode === "switch") return readForSwitch((db) => db.list(key));
  return readRows(key);
}
export function listQueue(owner: string) {
  return readRows(owner, true)
    .filter(
      (r) =>
        !steering.has(r.id) &&
        !r.system &&
        r.state !== "removed" &&
        r.state !== "delivered",
    )
    .map((r) => ({
      ...r,
      reason: r.state === "sending" ? null : r.reason,
      files: r.files.map(({ name, kind, id, mime, size }) => ({
        name,
        kind,
        ...(id && { id, mime, size }),
      })),
    }));
}
export function storeFailedFirst(id: string, sessionId: string, text: string) {
  if (knownMessage(id, sessionId)) return;
  records().save({
    id,
    sessionId,
    ownerId: id,
    text,
    files: [],
    system: false,
    state: "failed",
    reason: "not-sent",
    holdId: null,
    rev: 1,
    position: last(records().list(sessionId)),
  });
}
export function failedFirstText(id: string) {
  const row = records().find(id);
  return row?.ownerId === id && row.state === "failed" ? row.text : undefined;
}
export const storing = new Set<string>();
export function messageState(id: string) {
  const row = records().find(id);
  if (!row && storing.has(id)) throw new ConflictError("still-storing");
  if (!row || row.system) throw new NotFoundError("row-gone");
  return steering.has(id) ? "sending" : row.state;
}
export function knownMessage(id: string, key: string, mode?: "switch") {
  const row =
    mode === "switch" ? readForSwitch((db) => db.find(id)) : records().find(id);
  if (row && (row.sessionId !== key || row.system))
    throw new ConflictError("id-conflict");
  return steering.has(id) ? "sending" : row?.state;
}
function change(row: QueueRow, patch: Partial<QueueRow>) {
  const next = { ...row, ...patch };
  if (
    next.state !== row.state ||
    next.text !== row.text ||
    next.holdId !== row.holdId
  )
    next.rev++;
  if (next.state === "removed" || next.state === "delivered") {
    next.text = "";
    next.files = [];
  }
  records().save(next);
  return next.state;
}
function target(id: string) {
  if (steering.has(id)) throw new ConflictError("row-sent");
  const row = records().find(id);
  if (!row || row.system)
    throw new ConflictError("row-gone", { state: "removed" });
  return row;
}
function gone(row: QueueRow): never {
  throw new ConflictError("row-gone", { state: row.state });
}
function checkRev(row: QueueRow, rev: number) {
  if (row.rev !== rev) throw new ConflictError("row-changed");
}
function size(row: QueueMessage | QueueRow) {
  return (
    row.text.length +
    row.files.reduce((n, file) => {
      if (!file.id) return n + (file.size ?? 0);
      if (file.kind === "image") return n + Math.ceil((file.size ?? 0) / 3) * 4;
      return n + (uploadLocation(row.sessionId, file.id)?.path.length ?? 0);
    }, 0)
  );
}
export function queueFull(
  rows: QueueRow[],
  incomingSize: number,
  except?: string,
) {
  const other = rows.filter(
    (r) =>
      r.id !== except &&
      !r.system &&
      (r.state === "waiting" || r.state === "held"),
  );
  return (
    other.length >= HELD_MAX ||
    other.reduce((n, r) => n + size(r), incomingSize) > HELD_BYTES_MAX
  );
}

function capacity(rows: QueueRow[], input: QueueRow | QueueMessage) {
  if (queueFull(rows, size(input), input.id))
    throw new ConflictError("queue-full");
}
function heldRows(rows: QueueRow[], except?: string) {
  return rows.filter((r) => r.state === "held" && !r.system && r.id !== except);
}
function releaseHeld(held: QueueRow[]) {
  for (const r of held)
    change(r, { state: "waiting", reason: null, holdId: null });
}
function first(rows: QueueRow[]) {
  return (rows[0]?.position ?? 1) - 1;
}
function last(rows: QueueRow[]) {
  return (rows.at(-1)?.position ?? 0) + 1;
}

export function steerNotice(key: string) {
  if (showsQueue(key)) return null;
  try {
    const texts = sessionRows(key)
      .filter(
        (r) =>
          r.state === "failed" &&
          r.reason === "steer-unknown" &&
          !steering.has(r.id),
      )
      .map((r) => [r.text, ...r.files.map((f) => f.name)].join("\n"));
    return texts.length
      ? "This message may not have been delivered.\n" + texts.join("\n\n")
      : null;
  } catch {
    return null;
  }
}

/** Persist uncertainty before writing so a crash cannot replay a steer or claim the turn slot. */
function storeSteer(
  input: QueueMessage,
  send: (finish: (result: SteerResult) => void) => void,
  arrival: number,
) {
  const { id, sessionId: key, ownerId } = input;
  const db = records();
  const row: QueueRow = {
    ...input,
    state: "failed",
    reason: "steer-unknown",
    holdId: null,
    position: last(db.list(key)),
    rev: 1,
  };
  db.onDelete = clearPending;
  db.save(row);
  steering.set(id, key);
  function finish(result: SteerResult) {
    steering.delete(id);
    if (result === "unknown") return;
    try {
      const saved = db.find(id);
      if (
        saved?.sessionId !== key ||
        saved.rev !== row.rev ||
        saved.reason !== "steer-unknown" ||
        saved.state !== "failed"
      )
        return;
      if (result === "delivered") {
        change(saved, { state: "delivered", reason: null });
        return;
      }
      if (stopSince(key, arrival)) return;
      try {
        port.check(ownerId, key, true, saved);
      } catch (error) {
        if (error instanceof ConflictError) return;
        throw error;
      }
      change(saved, {
        state: "waiting",
        reason: null,
        position: last(db.list(key)),
      });
      port.pump(ownerId, key);
    } catch {
      console.warn("[stream] steer result write failed");
    }
  }
  try {
    send(finish);
  } catch (error) {
    steering.delete(id);
    change(row, { state: "removed", reason: null });
    throw error;
  }
  return messageState(id);
}

export function enqueueMessage(
  input: QueueMessage,
  arrival = stopCount(),
  delivery?: Delivery,
) {
  const { sessionId: key, id, ownerId } = input;
  const known = knownMessage(id, key);
  if (known) return known;
  const stop = stopSince(key, arrival);
  if (stop && delivery === "steer") throw new ConflictError("steer-refused");
  const steer = delivery === "steer" ? port.steer?.(input) : undefined;
  const db = records();
  flush(key);
  const holdId = stop?.holdId ?? null;
  if (steer) {
    port.check(ownerId, key, false);
    return storeSteer(input, steer, arrival);
  }
  db.transaction(() => {
    const rows = db.list(key);
    const releasing =
      holdId === null && input.text.trim() !== "/clear" ? heldRows(rows) : [];
    port.check(ownerId, key, false);
    capacity(rows, input);
    db.save({
      ...input,
      rev: 1,
      state: holdId ? "held" : input.state,
      holdId,
      reason: holdId ? "stopped" : null,
      position:
        port.running(key) || !releasing.length ? last(rows) : first(rows),
    });
    releaseHeld(releasing);
    if (holdId && showsQueue(key))
      for (const row of rows)
        if (row.state === "held" && row.holdId !== holdId)
          change(row, { holdId });
  });
  pendingReadHolds.get(key)?.add(input.id);
  if (holdId) return "held" as const;
  port.pump(ownerId, key);
  return input.state;
}

export function holdMessages(
  ownerId: string,
  sessionId: string,
  id: string,
  stopped: boolean,
) {
  try {
    const receipt = writeStopReceipt(ownerId, sessionId, id, stopped);
    if (!receipt.repeat) recordStop(sessionId, id);
    return receipt;
  } catch (error) {
    if (!(error instanceof ConflictError)) recordStop(sessionId, id);
    throw error;
  }
}

function writeStopReceipt(
  ownerId: string,
  sessionId: string,
  id: string,
  stopped: boolean,
) {
  const db = records();
  db.onDelete = clearPending;
  const old = db.find(id);
  if (old) {
    if (
      old.sessionId !== sessionId ||
      !old.system ||
      old.state !== "removed" ||
      !["true", "false"].includes(old.reason ?? "")
    )
      throw new ConflictError("id-conflict");
    return { repeat: true, stopped: old.reason === "true" };
  }
  db.transaction(() => {
    const rows = db.list(sessionId);
    for (const r of rows)
      if (r.state === "waiting" || (!r.system && r.state === "held"))
        change(r, { state: "held", holdId: id, reason: "stopped" });
    db.save({
      ownerId,
      sessionId,
      id,
      position: last(rows),
      system: true,
      text: "",
      files: [],
      rev: 1,
      state: "removed",
      reason: String(stopped),
      holdId: null,
    });
  });
  return { repeat: false, stopped };
}

export async function editMessage(id: string, text: string, rev: number) {
  const original = target(id);
  if (
    original.state === "delivered" ||
    original.state === "removed" ||
    original.state === "sending"
  )
    gone(original);
  if (original.text === text) return original.state;
  if (original.files.some((file) => !file.id && !file.path))
    throw new ConflictError("files-unavailable");
  checkRev(original, rev);
  await validateEdit?.(original, text);
  const row = target(id);
  if (row.state !== "waiting" && row.state !== "held" && row.state !== "failed")
    gone(row);
  if (row.text === text) return row.state;
  checkRev(row, rev);
  if (row.state !== "failed")
    capacity(sessionRows(row.sessionId), { ...row, text });
  return change(row, { text });
}
export function removeMessage(id: string) {
  const row = target(id);
  if (row.state === "sending" || row.state === "delivered")
    throw new ConflictError("row-sent");
  return row.state === "removed"
    ? row.state
    : change(row, { state: "removed" });
}

export async function sendNow(id: string, rev: number) {
  const arrival = stopCount();
  let original = target(id);
  if (pendingReadHolds.has(original.sessionId)) {
    retryReadHold(original.sessionId);
    original = target(id);
  }
  if (original.state === "sending" || original.state === "delivered")
    return original.state;
  if (original.state === "removed") gone(original);
  checkRev(original, rev);
  return withTurnAdmission(async () => {
    const { ownerId, sessionId: key } = original;
    await port.prepare(ownerId, key);
    retryReadHold(key);
    const latest = target(id);
    if (latest.state === "sending" || latest.state === "delivered")
      return latest.state;
    if (latest.state === "removed") gone(latest);
    if (stopSince(key, arrival) !== null)
      throw new ConflictError("hold-changed");
    checkRev(latest, rev);
    const db = records();
    db.transaction(() => {
      const rows = db.list(key);
      const running = port.running(key);
      const releasing = running ? [] : heldRows(rows, id);
      port.check(ownerId, key, true, latest);
      if (latest.state === "failed") capacity(rows, latest);
      releaseHeld(releasing);
      if (
        latest.state !== "waiting" ||
        rows.find(
          (r) => r.state === "waiting" || (!running && r.state === "held"),
        )?.id !== id
      )
        change(latest, {
          position: first(rows),
          state: "waiting",
          reason: null,
          holdId: null,
        });
    });
    port.pump(ownerId, key);
    return "waiting" as const;
  });
}

export async function release(key: string, holdId: string) {
  const arrival = stopCount();
  retryReadHold(key);
  const held = heldRows(records().list(key));
  const head = held[0];
  if (!head) return;
  if (held.some((r) => r.holdId !== holdId))
    throw new ConflictError("hold-changed");
  await withTurnAdmission(async () => {
    await port.prepare(head.ownerId, key);
    if (stopSince(key, arrival) !== null)
      throw new ConflictError("hold-changed");
    retryReadHold(key);
    const current = heldRows(records().list(key));
    if (!current.length) return;
    if (current.some((r) => r.holdId !== holdId))
      throw new ConflictError("hold-changed");
    port.check(head.ownerId, key, true);
    records().transaction(() => releaseHeld(current));
    port.pump(head.ownerId, key);
  });
}

export function failQueue(key: string, id: string | undefined, reason: string) {
  const db = records();
  db.transaction(() => {
    const holdId = randomUUID();
    const rows = db.list(key);
    const holding = rows.some((r) => r.state === "waiting" && r.id !== id);
    for (const r of rows) {
      if (r.id === id && (r.state === "waiting" || r.state === "sending"))
        change(r, {
          state: "failed",
          reason: r.reason === "steer-unknown" ? r.reason : reason,
        });
      else if (
        holding &&
        (r.state === "waiting" || (!r.system && r.state === "held"))
      )
        change(r, { state: "held", reason, holdId });
    }
  });
}
export function removeReturned(id: string, sessionId: string) {
  const row = records().find(id);
  if (
    row?.sessionId === sessionId &&
    !row.system &&
    (row.state === "delivered" ||
      (row.state === "failed" && row.reason === "unknown") ||
      (row.state === "sending" && row.reason === "tracked"))
  )
    change(row, { state: "removed", reason: null });
}

export function finishTracked(
  id: string,
  delivered: boolean,
  cancelled = false,
) {
  const row = records().find(id);
  if (row?.state !== "sending") return;
  if (cancelled && !row.system && !showsQueue(row.sessionId)) {
    change(row, { state: "held", reason: "stopped" });
    return;
  }
  change(
    row,
    delivered
      ? { state: "delivered", reason: null }
      : {
          state: "failed",
          reason: row.reason === "steer-unknown" ? row.reason : "unknown",
        },
  );
}
/** The marker prevents a later legacy add from treating a lost result as delivery. */
export function claimMessage(id: string, completed?: string, tracked = true) {
  const db = records();
  const candidate = db.find(id);
  if (!candidate) return false;
  flush(candidate.sessionId);
  retryReadHold(candidate.sessionId);
  return db.transaction(() => {
    const row = db.find(id);
    if (row?.state !== "waiting") return false;
    const rows = db.list(row.sessionId);
    if (rows.find((r) => r.state === "waiting")?.id !== id) return false;
    const stale = rows.find((r) => r.state === "sending");
    if (stale) finishTracked(stale.id, stale.id === completed);
    change(row, {
      state: "sending",
      reason:
        row.reason === "steer-unknown"
          ? row.reason
          : tracked
            ? "tracked"
            : null,
    });
    return true;
  });
}
