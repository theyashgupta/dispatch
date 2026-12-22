import { createHash } from "node:crypto";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { DISPATCH_DIR } from "../../shared/config/index.js";
import { run, sleep, spawnDetached } from "../../shared/exec/index.js";

interface RecordFile {
  pid: number;
  socketPath: string;
}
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
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}
async function commandOf(pid: number) {
  const { stdout } = await run("ps", ["-p", String(pid), "-o", "command="], {
    timeout: 2000,
  });
  return stdout;
}
async function groupMatches({ pid, socketPath }: RecordFile) {
  if (!alive(-pid)) return false;
  const { stdout } = await run("ps", ["-axww", "-o", "pgid=,command="], {
    timeout: 2000,
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const line of stdout.split("\n")) {
    const row = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (row && Number(row[1]) === pid && row[2].includes(socketPath))
      return true;
  }
  if (alive(-pid)) throw new Error("Cannot verify the Codex process group.");
  return false;
}
async function matches(record: RecordFile) {
  const { pid, socketPath } = record;
  if (!Number.isSafeInteger(pid) || pid <= 1) return false;
  try {
    if (alive(pid)) {
      const command = await commandOf(pid);
      if (alive(pid)) return command.includes(socketPath);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") return false;
    if (alive(pid)) throw error;
  }
  return groupMatches(record);
}
async function socketReady(path: string) {
  try {
    return (await stat(path)).isSocket();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
async function waitForSocket(record: RecordFile, timeout: number) {
  const deadline = Date.now() + timeout;
  do {
    const ready = await socketReady(record.socketPath);
    if (ready || !alive(record.pid)) {
      if (!(await matches(record)))
        throw new Error("Codex exited before startup.");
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
  if (!(await matches(record))) return false;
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
  constructor(
    private readonly root = DISPATCH_DIR,
    private readonly command: readonly [string, ...string[]] = ["codex"],
    private readonly timeout = 10000,
  ) {}
  #paths(key: string) {
    const dir = resolve(this.root, "codex");
    const hash = createHash("sha256").update(key).digest("hex").slice(0, 16);
    const socketPath = resolve(dir, hash + ".sock");
    if (Buffer.byteLength(socketPath) > 103)
      throw new Error("Socket path exceeds 103 bytes.");
    return { dir, socketPath, file: resolve(dir, hash + ".json") };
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
      (await matches(record)) &&
      (await socketReady(record.socketPath))
    )
      return record;
    return undefined;
  }
  async start(key: string) {
    const { dir, file, socketPath } = this.#paths(key);
    return serialize(file, async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await chmod(dir, 0o700);
      const existing = await this.#record(key);
      if (existing && (await matches(existing)))
        return waitForSocket(existing, this.timeout);
      await commandOf(process.pid);
      await rm(socketPath, { force: true });
      await rm(file, { force: true });
      const [program, ...args] = this.command;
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
        return await waitForSocket(record, this.timeout);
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
