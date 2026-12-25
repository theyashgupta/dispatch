import { lstat, opendir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative } from "node:path";
import { setImmediate } from "node:timers/promises";
import {
  FILE_QUERY_MAX,
  type FileMention,
} from "../../../shared/file-mentions.js";
import { run } from "../../shared/exec/index.js";
import { InternalError, ValidationError } from "../../shared/errors/index.js";
import { allowedPath, scorePath } from "./utils/index.js";

const END_OF_OPTIONS = "-".repeat(2);
const MAX_LIST = 25000;
const MAX_RESULTS = 20;
const TIMEOUT = 5000;
const CACHE_MS = 4000;

function broad(root: string, home: string) {
  const fromRoot = relative(root, home);
  return (
    !fromRoot ||
    (!fromRoot.startsWith("../") && fromRoot !== ".." && !isAbsolute(fromRoot))
  );
}

async function repository(dir: string, ancestors: boolean) {
  for (let current = dir; ; current = dirname(current)) {
    const marker = await lstat(join(current, ".git")).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return null;
        throw error;
      },
    );
    if (marker) {
      if (marker.isSymbolicLink())
        throw new InternalError("file-search-failed");
      return true;
    }
    if (!ancestors || dirname(current) === current) return false;
  }
}

async function scan(root: string, git: typeof run, signal: AbortSignal) {
  const entries = new Map<string, FileMention>();
  const folders = [""];
  let remaining = MAX_LIST;
  function add(path: string, kind: FileMention["kind"]) {
    if (entries.size < MAX_LIST) entries.set(path, { path, kind });
  }
  async function inspect(path: string): Promise<FileMention["kind"] | null> {
    const absolute = join(root, path);
    if ((await realpath(absolute).catch(() => null)) !== absolute) return null;
    const info = await lstat(absolute).catch(() => null);
    if (info?.isDirectory()) return "directory";
    return info?.isFile() ? "file" : null;
  }
  async function listGit(cwd: string, prefix: string) {
    const { stdout } = await git(
      "git",
      [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        END_OF_OPTIONS,
      ],
      {
        cwd,
        signal,
        timeout: TIMEOUT,
        maxBuffer: 8 * 1024 * 1024,
        env: {
          GIT_CONFIG_COUNT: "1",
          GIT_CONFIG_KEY_0: "core.fsmonitor",
          GIT_CONFIG_VALUE_0: "false",
        },
      },
    );
    const paths = stdout.split("\0", remaining);
    for (
      let start = 0;
      start < paths.length && entries.size < MAX_LIST;
      start += 32
    ) {
      signal.throwIfAborted();
      const batch = paths.slice(start, start + 32).filter(Boolean);
      remaining -= batch.length;
      const checked = await Promise.all(
        batch.map(async (name) => {
          if (!allowedPath(name)) return null;
          const path = prefix + name;
          const kind = await inspect(path);
          return kind ? { path, kind } : null;
        }),
      );
      for (const item of checked) {
        if (!item) continue;
        for (
          let i = item.path.indexOf("/");
          i >= 0 && entries.size < MAX_LIST;
          i = item.path.indexOf("/", i + 1)
        ) {
          add(item.path.slice(0, i), "directory");
        }
        add(item.path, item.kind);
      }
      await setImmediate();
    }
  }
  for (
    let i = 0;
    i < folders.length && remaining > 0 && entries.size < MAX_LIST;
    i++
  ) {
    signal.throwIfAborted();
    const folder = folders[i];
    const cwd = join(root, folder);
    if (folder && (await realpath(cwd).catch(() => null)) !== cwd) continue;
    const prefix = folder ? folder + "/" : "";
    if (await repository(cwd, !folder)) {
      await listGit(cwd, prefix);
      continue;
    }
    for await (const entry of await opendir(cwd)) {
      signal.throwIfAborted();
      if (remaining-- <= 0) break;
      if (entry.isSymbolicLink() || !allowedPath(entry.name)) continue;
      const path = prefix + entry.name;
      const kind = await inspect(path);
      if (!kind) continue;
      add(path, kind);
      if (kind === "directory") folders.push(path);
    }
  }
  return [...entries.values()];
}

async function rank(
  entries: FileMention[],
  query: string,
  signal: AbortSignal,
) {
  const best: { item: FileMention; score: number }[] = [];
  const needle = query.toLowerCase();
  for (let i = 0; i < entries.length; i++) {
    if (i % 128 === 0) {
      await setImmediate();
      signal.throwIfAborted();
    }
    const item = entries[i];
    const score = scorePath(item.path.toLowerCase(), needle);
    if (score === null) continue;
    const index = best.findIndex(
      (other) =>
        score < other.score ||
        (score === other.score && item.path < other.item.path),
    );
    if (index < 0 && best.length === MAX_RESULTS) continue;
    best.splice(index < 0 ? best.length : index, 0, { item, score });
    if (best.length > MAX_RESULTS) best.pop();
  }
  return best.map((row) => row.item);
}

export function createFileSearch(git: typeof run) {
  const cache = new Map<
    string,
    { expires: number; pending: Promise<FileMention[]> }
  >();
  async function lookup(folder: string, query: string, signal: AbortSignal) {
    if (!isAbsolute(folder) || broad(folder, homedir())) return [];
    const root = await realpath(folder);
    const home = await realpath(homedir()).catch(() => homedir());
    if (broad(root, home) || !allowedPath(root.slice(1))) return [];
    signal.throwIfAborted();
    for (const [key, row] of cache)
      if (row.expires <= Date.now()) cache.delete(key);
    let row = cache.get(root);
    if (!row) {
      if (cache.size >= 8) {
        const oldest = [...cache].find(([, entry]) =>
          Number.isFinite(entry.expires),
        );
        if (!oldest) throw new InternalError("file-search-failed");
        cache.delete(oldest[0]);
      }
      const pending = scan(root, git, signal);
      row = { pending, expires: Infinity };
      cache.set(root, row);
      try {
        await pending;
        row.expires = Date.now() + CACHE_MS;
      } catch (error) {
        cache.delete(root);
        throw error;
      }
    }
    return rank(await row.pending, query, signal);
  }
  return async (folder: string, query: string): Promise<FileMention[]> => {
    if (query.length > FILE_QUERY_MAX)
      throw new ValidationError("invalid-file-query");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);
    try {
      return await Promise.race([
        lookup(folder, query, controller.signal),
        new Promise<never>((_, reject) =>
          controller.signal.addEventListener("abort", () =>
            reject(new InternalError("file-search-failed")),
          ),
        ),
      ]);
    } catch {
      throw new InternalError("file-search-failed");
    } finally {
      clearTimeout(timer);
    }
  };
}
export const searchFiles = createFileSearch(run);
