import fsp from "node:fs/promises";
import path from "node:path";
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
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import type { ProviderHistory, Provider, TurnDetails } from "./types/index.js";
import {
  codexLogPath,
  codexTurnEnded,
  createCodexLogMapper,
  readCodexUsage,
  isInsideRoot,
  readTranscriptFrom,
  readTranscriptLines,
  readTranscriptTail,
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

export function writeCodexChatNotice(id: string, text: string): void {
  const file = location(id);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const line: CodexLogLine = {
    n: 1,
    at: new Date().toISOString(),
    chat: { op: "new", id: "chat:notice", type: "notice", text },
  };
  writeFileSync(file, JSON.stringify(line) + "\n", { flag: "wx", mode: 0o600 });
}

export const codexRecord: NonNullable<Provider["record"]> = {
  delete(threadId) {
    rmSync(location(threadId), { force: true });
  },
  open(threadId, emit, card = false) {
    let answer: { turnId: string; id: string; text: string } | undefined;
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
    let failed = false;
    type Apply = (finalText?: ReadonlySet<string>) => void;
    let held: Apply[] | undefined;
    let failedDuringFill = false;
    function live(apply: Apply) {
      if (closed) return;
      if (held) held.push(apply);
      else apply();
    }
    function drain(finalText?: ReadonlySet<string>) {
      const queue = held;
      held = undefined;
      if (!queue) return;
      let first: { error: unknown } | undefined;
      for (const apply of queue) {
        try {
          apply(finalText);
        } catch (error) {
          first ??= { error };
        }
      }
      if (first) throw first.error;
    }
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
      try {
        drain();
      } finally {
        closed = true;
        writers.delete(path);
        closeSync(fd);
      }
    }
    function write(data: Omit<CodexLogLine, "n" | "at">) {
      const line = { ...data, n: n + 1, at: new Date().toISOString() };
      if (!failed) {
        try {
          const raw = JSON.stringify(line) + "\n";
          appendFileSync(fd, raw);
          size += Buffer.byteLength(raw);
          n = line.n;
        } catch {
          failed = true;
          console.warn("Codex log write failed.");
        }
      }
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
        if (card) {
          const { chat, event, turnId } = row;
          if (event?.type === "turn.started") answer = undefined;
          if (chat && turnId) {
            if (chat.op === "append") {
              if (answer?.turnId === turnId && answer.id === chat.id)
                answer.text += chat.text;
            } else if (chat.type === "assistant")
              answer = { turnId, id: chat.id, text: chat.text };
          }
          if (event?.type === "turn.ended" && answer?.turnId === event.turnId) {
            emit?.({ ...event, lastAnswer: answer.text });
            answer = undefined;
            continue;
          }
        }
        if (row.event) emit?.(row.event);
      }
    }
    return {
      close,
      cancel: () => live(() => mapper.cancel()),
      onReply: (...args) => live(() => consume(mapper.reply(...args))),
      onNotification: (message) =>
        live((finalText) => consume(mapper.push(message, finalText))),
      onRequest: (message) =>
        live((finalText) => consume(mapper.push(message, finalText))),
      onFailure: (error) => {
        if (held) failedDuringFill = true;
        live(() => consume(mapper.onFailure(error)));
      },
      async fill(client) {
        if (closed || held)
          throw new Error("The Codex recorder is unavailable.");
        held = [];
        failedDuringFill = false;
        const finalText = new Set<string>();
        const turns: Record<string, unknown>[] = [];
        let cursor: string | undefined;
        const seen = new Set<string>();
        try {
          do {
            const page = await client.listTurns(threadId, cursor);
            if (closed) return;
            for (const turn of page.data) turns.push(turn);
            cursor = page.nextCursor ?? undefined;
            if (cursor && seen.has(cursor))
              throw new Error("Repeated Codex turn cursor.");
            if (cursor) seen.add(cursor);
          } while (cursor);
          for (const turn of turns)
            consume(mapper.gap(turn, finalText, !failedDuringFill));
        } finally {
          drain(finalText);
        }
      },
    };
  },
};

export const codexHistory: ProviderHistory = {
  isPath(value): value is string {
    return (
      typeof value === "string" &&
      codexLogPath(path.basename(value, ".jsonl")) === value
    );
  },
  isInsideRoot,
  async resolvePath({ claudeSessionId }) {
    const file = codexLogPath(claudeSessionId ?? "");
    if (!file) return null;
    const stat = await fsp.lstat(file).catch(() => null);
    return stat?.isFile() ? file : null;
  },
  readFrom: readTranscriptFrom,
  readLines: readTranscriptLines,
  readTail: readTranscriptTail,
  subagents: () => Promise.resolve([]),
  mapper: createCodexLogMapper,
  usage: readCodexUsage,
  turnEnded: codexTurnEnded,
};
