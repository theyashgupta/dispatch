import fsp from "node:fs/promises";
import path from "node:path";
import { CLAUDE_SESSION_ID } from "../../../../shared/claude-session-id.js";
import { isInterruptMarker } from "./claude-transcript-turn.js";

const TAIL_BYTES = 256 * 1024;
const SESSION_ID = /^[\w-]{1,256}$/;

export interface TranscriptTail {
  size: number;
  tailStart: number;
  turnEnd: number;
  lastAssistantText: string | null;
  userTexts: string[];
}

/** Accept a hook-reported transcript path only when it is an absolute, normalized `.jsonl` file two levels under a `projects` folder, the layout Claude Code writes. */
export function isTranscriptPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    path.isAbsolute(value) &&
    path.normalize(value) === value &&
    value.endsWith(".jsonl") &&
    path.basename(path.dirname(path.dirname(value))) === "projects"
  );
}

const isFile = (file: string) =>
  fsp.stat(file).then(
    (s) => s.isFile(),
    () => false,
  );

/**
 * True when the real path of `file` is `root` or under it. False when either is missing.
 *
 * @remarks Both sides are resolved, because a link anywhere in the path can lead out of the root
 * and macOS reports `/tmp` as `/private/tmp`.
 */
export async function isInsideRoot(
  file: string,
  root: string,
): Promise<boolean> {
  try {
    const [real, base] = await Promise.all([
      fsp.realpath(file),
      fsp.realpath(root),
    ]);
    return real === base || real.startsWith(base + path.sep);
  } catch {
    return false;
  }
}

export async function newestJsonl(dir: string): Promise<string | null> {
  const names = await fsp.readdir(dir).catch(() => []);
  let best: { file: string; mtime: number } | null = null;
  for (const name of names) {
    if (!name.endsWith(".jsonl")) continue;
    const file = path.join(dir, name);
    try {
      const stat = await fsp.stat(file);
      if (stat.isFile() && (best === null || stat.mtimeMs > best.mtime))
        best = { file, mtime: stat.mtimeMs };
    } catch {}
  }
  return best?.file ?? null;
}

export function projectsDirOf(configDir: string, cwd: string): string {
  return path.join(configDir, "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
}

/**
 * List the conversations in a project folder.
 *
 * @remarks The birth time stands for the start of a conversation because a resumed conversation
 * keeps its file and only moves its modified time. A file system with no birth time reports 0, and
 * the modified time is used instead. Top level `agent-*.jsonl` files are Claude subagent
 * transcripts and are left out because `resume` refuses them.
 */
export async function listConversations(
  dir: string,
): Promise<{ id: string; bornAtMs: number }[]> {
  const names = await fsp.readdir(dir).catch(() => []);
  const found = await Promise.all(
    names
      .filter(
        (name) =>
          name.endsWith(".jsonl") &&
          !name.startsWith("agent-") &&
          CLAUDE_SESSION_ID.test(name.slice(0, -".jsonl".length)),
      )
      .map(async (name) => {
        try {
          const stat = await fsp.stat(path.join(dir, name));
          return stat.isFile()
            ? {
                id: name.slice(0, -".jsonl".length),
                bornAtMs:
                  stat.birthtimeMs > 0 ? stat.birthtimeMs : stat.mtimeMs,
              }
            : undefined;
        } catch {
          return undefined;
        }
      }),
  );
  return found.filter((entry) => entry !== undefined);
}

/**
 * Synchronous and lexical, so CodeQL reads it as a path sanitizer.
 *
 * @remarks `isInsideRoot` checks real paths but reads the disk, which CodeQL does not accept.
 */
function under(base: string, file: string): string | null {
  const resolved = path.resolve(file);
  return resolved.startsWith(path.resolve(base) + path.sep) ? resolved : null;
}

/**
 * Find the transcript file of one session.
 *
 * @remarks The stored hook path, else the file named by the Claude session id in the project
 * folder of `cwd`, else the newest `.jsonl` in that folder.
 * `exact` skips the newest-file fallback, for an owner whose folder keeps the files of
 * earlier conversations, so a new conversation shows nothing until its own file exists.
 */
export async function resolveTranscriptPath(input: {
  stored?: string;
  configDir: string;
  cwd: string;
  claudeSessionId?: string;
  exact?: boolean;
}): Promise<string | null> {
  if (input.stored !== undefined && (await isFile(input.stored)))
    return input.stored;
  const cwd = await fsp.realpath(input.cwd).catch(() => input.cwd);
  const dir = under(
    path.join(input.configDir, "projects"),
    projectsDirOf(input.configDir, cwd),
  );
  if (dir === null) return null;
  const sid = input.claudeSessionId;
  if (sid !== undefined && SESSION_ID.test(sid)) {
    const named = under(dir, path.join(dir, `${sid}.jsonl`));
    if (named !== null && (await isFile(named))) return named;
  }
  return input.exact ? null : newestJsonl(dir);
}

export interface KeptFile {
  sessionId: string | null;
  file: string;
  lostAt?: number;
}

const KEEP_GAP_MS = 30_000;

/**
 * The file that was found, or for a short gap the file that `key` showed before, each with its own session id.
 *
 * @remarks After a `/clear` the new id arrives before its file. Reporting the earlier id with the
 * earlier file keeps the cache from resetting twice, and the pin ends after `KEEP_GAP_MS` so a
 * file that never appears cannot hold the old one. The new file cannot say yet that it comes from
 * a clear, so the time limit stands in for that check.
 */
export function keepLastFile(
  memory: Map<string, KeptFile>,
  key: string,
  found: string | null,
  sessionId: string | null,
  now: number = Date.now(),
): { path: string | null; sessionId: string | null } {
  if (found !== null) {
    memory.set(key, { sessionId, file: found });
    return { path: found, sessionId };
  }
  const kept = memory.get(key);
  if (kept === undefined || kept.sessionId === sessionId)
    return { path: kept?.file ?? null, sessionId };
  kept.lostAt ??= now;
  if (now - kept.lostAt > KEEP_GAP_MS) {
    memory.delete(key);
    return { path: null, sessionId };
  }
  return { path: kept.file, sessionId: kept.sessionId };
}

export interface ParsedEntry {
  type: "user" | "assistant";
  text: string;
}

function contentText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const texts: string[] = [];
  for (const part of content as { type?: unknown; text?: unknown }[]) {
    if (part?.type === "text" && typeof part.text === "string")
      texts.push(part.text);
  }
  return texts.length > 0 ? texts.join("\n") : null;
}

interface TranscriptRecord {
  type?: unknown;
  subtype?: unknown;
  isMeta?: unknown;
  isCompactSummary?: unknown;
  message?: { content?: unknown; model?: unknown };
}

function parseRecord(line: string): TranscriptRecord | null {
  try {
    const entry: unknown = JSON.parse(line);
    return entry !== null && typeof entry === "object" && !Array.isArray(entry)
      ? (entry as TranscriptRecord)
      : null;
  } catch {
    return null;
  }
}

function isTurn(entry: TranscriptRecord | null, text: string | null): boolean {
  if (entry === null) return true;
  if (entry.type === "system") return entry.subtype === "scheduled_task_fire";
  if (entry.isMeta === true || entry.isCompactSummary === true) return false;
  if (entry.type === "assistant") return entry.message?.model !== "<synthetic>";
  return (
    entry.type === "user" &&
    !isInterruptMarker(text ?? "") &&
    !/^(?:<command-name>|<command-message>|<local-command-)/.test(text ?? "")
  );
}

export function parseTranscriptEntry(line: string): ParsedEntry | null {
  return textEntry(parseRecord(line));
}

function textEntry(entry: TranscriptRecord | null): ParsedEntry | null {
  const type = entry?.type;
  if (type !== "assistant" && type !== "user") return null;
  const text = contentText(entry?.message?.content);
  if (text === null) return null;
  return { type, text };
}

async function readTailLines(
  file: string,
  offset = 0,
  imageBytes = 0,
): Promise<{
  size: number;
  tailStart: number;
  mtimeMs: number;
  lines: string[];
} | null> {
  let handle: fsp.FileHandle;
  try {
    handle = await fsp.open(file, "r");
  } catch {
    return null;
  }
  try {
    const { size, mtimeMs } = await handle.stat();
    if (offset > size) return { size, tailStart: size, mtimeMs, lines: [] };
    const from = Math.max(0, offset, size - TAIL_BYTES - imageBytes);
    const buffer = Buffer.alloc(size - from);
    await handle.read(buffer, 0, buffer.length, from);
    const skip = from > offset ? buffer.indexOf(10) + 1 : 0;
    const lines = buffer.subarray(skip).toString("utf8").split("\n");
    return { size, tailStart: from + skip, mtimeMs, lines };
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

/**
 * The offset excludes earlier turns.
 *
 * @remarks Inline images can exceed the usual tail, so a stop can add the encoded size of the
 * images it sent.
 */
export async function readTranscriptLines(
  file: string,
  offset = 0,
  imageBytes = 0,
): Promise<{ mtimeMs: number; lines: string[] } | null> {
  const tail = await readTailLines(file, offset, imageBytes);
  return tail === null ? null : { mtimeMs: tail.mtimeMs, lines: tail.lines };
}

/** Reads the last 256 KiB only, so a long transcript costs one bounded read per sample. */
export async function readTranscriptTail(
  file: string,
): Promise<TranscriptTail | null> {
  const tail = await readTailLines(file);
  if (tail === null) return null;
  let lastAssistantText: string | null = null;
  const userTexts: string[] = [];
  const { size, tailStart, lines } = tail;
  let turnEnd = 0;
  let offset = tailStart;
  for (const [i, line] of lines.entries()) {
    offset += Buffer.byteLength(line) + 1;
    if (!line.trim()) continue;
    const record = parseRecord(line);
    const entry = textEntry(record);
    if (i < lines.length - 1 && isTurn(record, entry?.text ?? null))
      turnEnd = offset;
    if (entry?.type === "assistant") lastAssistantText = entry.text;
    else if (entry?.type === "user") userTexts.push(entry.text);
  }
  return { size, tailStart, turnEnd, lastAssistantText, userTexts };
}

export interface TranscriptChunk {
  lines: string[];
  starts: number[];
  nextOffset: number;
  size: number;
  ino: number;
}

const LINE_MAX = 32 * 1024 * 1024;
const SCAN_BYTES = 1024 * 1024;
const META_MAX = 64 * 1024;
const AGENT_ID = /^[\w-]{1,64}$/;

async function nextNewline(
  handle: fsp.FileHandle,
  from: number,
  size: number,
): Promise<number | null> {
  const buffer = Buffer.alloc(SCAN_BYTES);
  for (let at = from; at < size;) {
    const { bytesRead } = await handle.read(buffer, 0, SCAN_BYTES, at);
    if (bytesRead === 0) return null;
    const newline = buffer.subarray(0, bytesRead).indexOf(10);
    if (newline >= 0) return at + newline;
    at += bytesRead;
  }
  return null;
}

/**
 * Read the complete lines of a file from a byte offset.
 *
 * @remarks The read stops after the last newline byte, so a line still being written stays for the
 * next read. A line longer than `maxBytes` makes the read grow until it ends, up to `lineMax`.
 * A longer complete line is skipped with the offset moved past it, so the reader always makes progress.
 */
export async function readTranscriptFrom(
  file: string,
  offset: number,
  maxBytes: number,
  lineMax = LINE_MAX,
): Promise<TranscriptChunk | null> {
  let handle: fsp.FileHandle;
  try {
    handle = await fsp.open(file, "r");
  } catch {
    return null;
  }
  try {
    const { size, ino } = await handle.stat();
    const none = { lines: [], starts: [], nextOffset: offset, size, ino };
    let length = Math.min(maxBytes, size - offset);
    while (length > 0) {
      const buffer = Buffer.alloc(length);
      const { bytesRead } = await handle.read(buffer, 0, length, offset);
      const end = buffer.subarray(0, bytesRead).lastIndexOf(10);
      if (end >= 0) {
        const lines: string[] = [];
        const starts: number[] = [];
        for (let from = 0; from <= end;) {
          const newline = buffer.indexOf(10, from);
          lines.push(buffer.toString("utf8", from, newline));
          starts.push(offset + from);
          from = newline + 1;
        }
        return { lines, starts, nextOffset: offset + end + 1, size, ino };
      }
      if (offset + bytesRead >= size || bytesRead < length) break;
      if (length >= lineMax) {
        const newline = await nextNewline(handle, offset + length, size);
        return newline === null ? none : { ...none, nextOffset: newline + 1 };
      }
      length = Math.min(length * 2, lineMax, size - offset);
    }
    return none;
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

export interface SubagentFile {
  agentId: string;
  toolUseId: string;
  agentType?: string;
  description?: string;
  finished: boolean;
  path: string;
}

/**
 * List the subagents of a transcript from the `agent-<id>.meta.json` files next to their step files.
 *
 * @remarks Claude Code keeps them in `<transcript without .jsonl>/subagents/`. A meta file with a
 * bad agent id, over 64 KiB, with bad JSON, without a `toolUseId` or, with `root`, outside it is
 * skipped.
 */
export async function listSubagents(
  transcriptPath: string,
  root?: string,
): Promise<SubagentFile[]> {
  const dir = path.join(transcriptPath.replace(/\.jsonl$/, ""), "subagents");
  const names = await fsp.readdir(dir).catch(() => [] as string[]);
  const found = await Promise.all(
    names.map(async (name): Promise<SubagentFile | undefined> => {
      const agentId = /^agent-(.+)\.meta\.json$/.exec(name)?.[1];
      if (agentId === undefined || !AGENT_ID.test(agentId)) return undefined;
      try {
        const file = path.join(dir, name);
        if (root !== undefined && !(await isInsideRoot(file, root)))
          return undefined;
        if ((await fsp.stat(file)).size > META_MAX) return undefined;
        const meta: unknown = JSON.parse(await fsp.readFile(file, "utf8"));
        if (typeof meta !== "object" || meta === null) return undefined;
        const { toolUseId, agentType, description, finished } = meta as Record<
          string,
          unknown
        >;
        if (typeof toolUseId !== "string" || toolUseId === "") return undefined;
        return {
          agentId,
          toolUseId,
          ...(typeof agentType === "string" ? { agentType } : {}),
          ...(typeof description === "string" ? { description } : {}),
          finished: finished === true,
          path: path.join(dir, `agent-${agentId}.jsonl`),
        };
      } catch {
        return undefined;
      }
    }),
  );
  return found.filter((entry) => entry !== undefined);
}
