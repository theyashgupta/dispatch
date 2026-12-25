import { failure, splitLines } from "./utils/index.js";
import { createHash } from "node:crypto";
import {
  chmod,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { resolve } from "node:path";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { run, sleep, spawnDetached } from "../../shared/exec/index.js";

/** Only an unowned group permits a replacement server without a successful stop. */
export class CodexOrphanGroupError extends Error {
  constructor() {
    super("Cannot verify the Codex process group.");
  }
}

interface RecordFile {
  pid: number;
  socketPath: string;
}
type StartedServer = RecordFile & { orphanGroup?: number };
type Ownership = "owned" | "orphan" | "absent";
const pending = new Map<string, Promise<unknown>>();
async function serialize<T>(path: string, task: () => Promise<T>) {
  const previous = pending.get(path) ?? Promise.resolve();
  const current = previous.then(task, task);
  pending.set(path, current);
  try {
    return await current;
  } finally {
    if (pending.get(path) === current) pending.delete(path);
  }
}
function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH" || (pid < 0 && code === "EPERM")) return false;
    throw error;
  }
}
async function commandOf(pid: number) {
  const { stdout } = await run("ps", ["-p", String(pid), "-o", "command="], {
    timeout: 2000,
  });
  return stdout;
}
async function groupOwnership({
  pid,
  socketPath,
}: RecordFile): Promise<Ownership> {
  if (!alive(-pid)) return "absent";
  const { stdout } = await run("ps", ["-axww", "-o", "pgid=,command="], {
    timeout: 2000,
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const line of splitLines(stdout + "\n").lines) {
    const row = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (row && Number(row[1]) === pid && row[2].includes(socketPath))
      return "owned";
  }
  return alive(-pid) ? "orphan" : "absent";
}
async function ownership(record: RecordFile): Promise<Ownership> {
  const { pid, socketPath } = record;
  if (!Number.isSafeInteger(pid) || pid <= 1) return "absent";
  try {
    if (alive(pid)) {
      const command = await commandOf(pid);
      if (alive(pid)) return command.includes(socketPath) ? "owned" : "absent";
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return "absent";
    if (alive(pid)) throw error;
  }
  return groupOwnership(record);
}
async function socketReady(path: string) {
  try {
    return (await stat(path)).isSocket();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
async function waitForSocket(
  record: RecordFile,
  timeout: number,
  signal?: AbortSignal,
) {
  const deadline = Date.now() + timeout;
  do {
    signal?.throwIfAborted();
    const ready = await socketReady(record.socketPath);
    if (ready || !alive(record.pid)) {
      if ((await ownership(record)) !== "owned") {
        if (!alive(record.pid))
          throw failure(
            "transport",
            "early-exit",
            "Codex exited before startup.",
          );
        throw new Error("Cannot verify the Codex server.");
      }
      if (ready) return record;
    }
    await sleep(20);
  } while (Date.now() < deadline);
  throw new Error("Codex startup timeout.");
}
/**
 * Stop the group because a helper can outlive the server.
 * @remarks The group ID stays reserved while any member remains.
 */
async function terminate(record: RecordFile) {
  const state = await ownership(record);
  if (state === "orphan") throw new CodexOrphanGroupError();
  if (state === "absent") return false;
  const group = -record.pid;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (!alive(group)) return true;
    try {
      process.kill(group, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      if (!alive(group)) return true;
      await sleep(20);
    }
  }
  if (alive(group)) throw new Error("Cannot stop the Codex process group.");
  return true;
}
export class CodexServer {
  static readonly probeKey = "provider-status-" + process.pid;
  constructor(
    private readonly root = DISPATCH_DIR,
    private readonly command: readonly [string, ...string[]] = ["codex"],
    private readonly timeout = 10000,
  ) {}
  #paths(key: string) {
    const dir = resolve(this.root, "codex");
    const name = /^provider-status-\d+$/.test(key)
      ? key
      : createHash("sha256").update(key).digest("hex").slice(0, 16);
    const socketPath = resolve(dir, name + ".sock");
    if (Buffer.byteLength(socketPath) > 103)
      throw new Error("Socket path exceeds 103 bytes.");
    return { dir, socketPath, file: resolve(dir, name + ".json") };
  }
  async #record(key: string): Promise<RecordFile | undefined> {
    const { socketPath, file } = this.#paths(key);
    try {
      const record = JSON.parse(await readFile(file, "utf8")) as RecordFile;
      if (
        record?.socketPath === socketPath &&
        Number.isSafeInteger(record.pid) &&
        record.pid > 1
      )
        return { pid: record.pid, socketPath };
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return undefined;
  }
  async find(key: string) {
    const record = await this.#record(key);
    if (
      record &&
      (await ownership(record)) === "owned" &&
      (await socketReady(record.socketPath))
    )
      return record;
    return undefined;
  }
  async version(signal: AbortSignal) {
    const [program, ...args] = this.command;
    try {
      signal.throwIfAborted();
      const { stdout } = await run(program, [...args, "--version"], {
        timeout: 2000,
        killEscalationMs: 200,
        signal,
        maxBuffer: 4096,
      });
      return (
        /^(?:codex(?:-cli)?\s+)?(\d+\.\d+\.\d+(?:-[\w.-]+)?)(?:\s|$)/.exec(
          stdout.trim(),
        )?.[1] ?? null
      );
    } catch {
      return null;
    }
  }

  /** Check the owner before using the normal socket and process group checks. */
  async stopAbandonedProbes(signal?: AbortSignal) {
    const files = await readdir(resolve(this.root, "codex"));
    for (const file of files) {
      signal?.throwIfAborted();
      const match = /^(provider-status-(\d+))\.json$/.exec(file);
      if (!match || match[1] === CodexServer.probeKey) continue;
      const owner = Number(match[2]);
      if (!Number.isSafeInteger(owner) || owner <= 1 || owner > 2147483647)
        continue;
      try {
        if (!alive(owner)) await this.stop(match[1]);
      } catch {
        console.warn("Cannot check Codex probe owner", owner);
      }
    }
  }

  async start(key: string, signal?: AbortSignal): Promise<StartedServer> {
    const { dir, file, socketPath } = this.#paths(key);
    let orphanGroup: number | undefined;
    return serialize(file, async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await chmod(dir, 0o700);
      if (key === CodexServer.probeKey) await this.stopAbandonedProbes(signal);
      signal?.throwIfAborted();
      const existing = await this.#record(key);

      if (existing) {
        const state = await ownership(existing);
        if (state === "owned")
          return waitForSocket(existing, this.timeout, signal);
        if (state === "orphan") orphanGroup = existing.pid;
      }
      await commandOf(process.pid);
      await rm(socketPath, { force: true });
      await rm(file, { force: true });
      const [program, ...args] = this.command;
      signal?.throwIfAborted();
      const pid = await spawnDetached(program, [
        ...args,
        "app-server",
        "--listen",
        "unix://" + socketPath,
      ]);
      const record = { pid, socketPath };
      let recorded = false;
      try {
        await writeFile(file, JSON.stringify(record), {
          mode: 0o600,
          flag: "wx",
        });
        recorded = true;
        await waitForSocket(record, this.timeout, signal);
        return orphanGroup === undefined ? record : { ...record, orphanGroup };
      } catch (error) {
        const stopped = await terminate(record);
        if (!stopped && alive(-pid))
          throw new Error("Cannot verify the Codex process group.", {
            cause: error,
          });
        if (recorded) {
          await rm(socketPath, { force: true });
          await rm(file, { force: true });
        }
        throw error;
      }
    }).catch((error: unknown) => {
      if (orphanGroup !== undefined && error instanceof Error)
        Object.assign(error, { orphanGroup });
      throw error;
    });
  }
  async stop(key: string) {
    const { file, socketPath } = this.#paths(key);
    return serialize(file, async () => {
      const record = await this.#record(key);
      if (record) await terminate(record);
      await rm(socketPath, { force: true });
      await rm(file, { force: true });
    });
  }
}
