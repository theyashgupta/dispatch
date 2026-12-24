import {
  appendFileSync,
  chmodSync,
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { dirname } from "node:path";
import type { Provider, TurnDetails } from "./types/index.js";
import {
  codexLogPath,
  createCodexEvents,
  type CodexLogLine,
} from "./utils/index.js";

const maxBytes = 64 * 1024 * 1024;
const writers = new Set<string>();

function location(threadId: string) {
  const path = codexLogPath(threadId);
  if (!path) throw new Error("Invalid Codex thread id.");
  if (writers.has(path)) throw new Error("The Codex log is open.");
  const dir = dirname(path);
  const folder = lstatSync(dir, { throwIfNoEntry: false });
  if (folder && !folder.isDirectory())
    throw new Error("Invalid Codex log folder.");
  return path;
}

export const codexRecord: NonNullable<Provider["record"]> = {
  delete(threadId) {
    rmSync(location(threadId), { force: true });
  },
  open(threadId, emit) {
    const path = location(threadId);
    const dir = dirname(path);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const fd = openSync(
      path,
      constants.O_CREAT |
        constants.O_APPEND |
        constants.O_RDWR |
        constants.O_NOFOLLOW,
      0o600,
    );
    const mapper = createCodexEvents(threadId);
    let n = 0;
    let size = 0;
    let closed = false;
    let warned = false;
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.nlink !== 1)
        throw new Error("Invalid Codex log file.");
      fchmodSync(fd, 0o600);
      const data = readFileSync(fd);
      size = data.lastIndexOf(10) + 1;
      if (size !== data.length) ftruncateSync(fd, size);
      for (let start = 0; start < size;) {
        const end = data.indexOf(10, start);
        const line = JSON.parse(
          data.toString("utf8", start, end),
        ) as CodexLogLine;
        mapper.restore(line);
        n = line.n;
        if (line.chat?.op === "new" && line.chat.type === "notice")
          warned = true;
        start = end + 1;
      }
      writers.add(path);
    } catch (error) {
      closeSync(fd);
      throw error;
    }
    function close() {
      if (closed) return;
      closed = true;
      writers.delete(path);
      closeSync(fd);
    }
    function write(data: Omit<CodexLogLine, "n" | "at">) {
      const line = { ...data, n: n + 1, at: new Date().toISOString() };
      const raw = JSON.stringify(line) + "\n";
      try {
        appendFileSync(fd, raw);
      } catch (error) {
        close();
        throw error;
      }
      size += Buffer.byteLength(raw);
      n = line.n;
      mapper.restore(line);
    }
    function consume(
      rows: Iterable<
        Omit<CodexLogLine, "n" | "at" | "event"> & { event?: TurnDetails }
      >,
    ) {
      for (const row of rows) {
        if (closed) return;
        if (size >= maxBytes && row.chat?.op === "append") {
          if (!warned) {
            write({
              turnId: row.turnId,
              chat: {
                op: "new",
                id: "log:limit",
                type: "notice",
                text: "The Codex log reached its size limit. Only final text is saved.",
              },
            });
            warned = true;
          }
        } else write(row);
        if (row.event) emit?.(row.event);
      }
    }
    return {
      close,
      cancel: mapper.cancel,
      onReply: (...args) => consume(mapper.reply(...args)),
      onNotification: (message) => consume(mapper.push(message)),
      onRequest: (message) => consume(mapper.push(message)),
      onFailure: (error) => consume(mapper.onFailure(error)),
      async fill(client) {
        let cursor: string | undefined;
        const seen = new Set<string>();
        do {
          const page = await client.listTurns(threadId, cursor);
          if (closed) return;
          for (const turn of page.data) consume(mapper.gap(turn));
          cursor = page.nextCursor ?? undefined;
          if (cursor && seen.has(cursor))
            throw new Error("Repeated Codex turn cursor.");
          if (cursor) seen.add(cursor);
        } while (cursor);
      },
    };
  },
};
