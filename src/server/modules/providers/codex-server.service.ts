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
async function matches({ pid, socketPath }: RecordFile) {
  if (!Number.isSafeInteger(pid) || pid <= 1 || !alive(pid)) return false;
  try {
    const command = await commandOf(pid);
    return command.includes(socketPath);
  } catch (error) {
    if (!alive(pid)) return false;
    throw error;
  }
}
/**
 * Stop the group because a helper can outlive the server.
 * @remarks The group ID stays reserved while any member remains.
 */
async function terminate(record: RecordFile) {
  if (!(await matches(record))) return;
  const group = -record.pid;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    if (!alive(group)) return;
    try {
      process.kill(group, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
    const deadline = Date.now() + 1000;
    while (Date.now() < deadline) {
      if (!alive(group)) return;
      await sleep(20);
    }
  }
  if (alive(group)) throw new Error("Cannot stop the Codex process group.");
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
  async find(key: string): Promise<RecordFile | undefined> {
    const { socketPath, file } = this.#paths(key);
    try {
      const record = JSON.parse(await readFile(file, "utf8")) as RecordFile;
      if (record?.socketPath === socketPath && (await matches(record)))
        return { pid: record.pid, socketPath };
    } catch (error) {
      if (error instanceof SyntaxError) return undefined;
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return undefined;
  }
  async start(key: string) {
    const { dir, file, socketPath } = this.#paths(key);
    return serialize(file, async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await chmod(dir, 0o700);
      const existing = await this.find(key);
      if (existing) return existing;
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
      try {
        const deadline = Date.now() + this.timeout;
        while (Date.now() < deadline) {
          if (!alive(pid)) throw new Error("Codex exited before startup.");
          const socket = await stat(socketPath).catch(
            (error: NodeJS.ErrnoException) => {
              if (error.code !== "ENOENT") throw error;
              return undefined;
            },
          );
          if (socket?.isSocket()) {
            await writeFile(file, JSON.stringify(record), {
              mode: 0o600,
              flag: "wx",
            });
            return record;
          }
          await sleep(20);
        }
        throw new Error("Codex startup timeout.");
      } catch (error) {
        await terminate(record);
        await rm(socketPath, { force: true });
        throw error;
      }
    });
  }
  async stop(key: string) {
    const { file, socketPath } = this.#paths(key);
    return serialize(file, async () => {
      const record = await this.find(key);
      if (record) await terminate(record);
      await rm(socketPath, { force: true });
      await rm(file, { force: true });
    });
  }
}
