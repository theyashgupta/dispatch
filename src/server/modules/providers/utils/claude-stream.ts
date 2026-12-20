import { homedir } from "node:os";
import readline from "node:readline";
import { spawnPiped } from "../../../shared/exec/index.js";
import { redactStderr } from "../../../shared/utils/index.js";

export interface StreamExit {
  code: number | null;
  signal: string | null;
  error?: string;
  stderr?: string;
}

export interface ClaudeStreamProcess {
  write(line: string): void;
  stop(graceMs?: number): Promise<StreamExit>;
  exited: Promise<StreamExit>;
}

const EOF_GRACE_MS = 500;
const KILL_GRACE_MS = 3_000;

const STDERR_BYTES = 2048;
const STDERR_GRACE_MS = 250;

/**
 * Spawn a long-lived `claude -p` stream-json child with `opts.env` as its whole environment, and
 * hand each stdout line to `onLine`.
 *
 * @remarks `stop` ends stdin and sends SIGTERM only after a short wait, so the child can still read
 * the answers written just before. Stderr is drained and only a redacted 2 KB tail is kept, because
 * an unread pipe stalls the child and its text can carry paths. Stdin errors are swallowed, because
 * EPIPE after the child died would otherwise take the server down.
 */
export function spawnClaudeStream(
  argv: string[],
  opts: { cwd: string; env: Record<string, string> },
  onLine: (line: string) => void,
): ClaudeStreamProcess {
  const [cmd = "claude", ...args] = argv;
  const child = spawnPiped(cmd, args, { ...opts, replaceEnv: true });
  child.stdin?.on("error", () => {});
  const tail = Buffer.alloc(STDERR_BYTES);
  let cursor = 0;
  let size = 0;
  child.stderr?.on("data", (chunk: Buffer) => {
    const bytes = chunk.subarray(-STDERR_BYTES);
    const written = bytes.copy(tail, cursor);
    if (written < bytes.length) bytes.copy(tail, 0, written);
    cursor = (cursor + bytes.length) % STDERR_BYTES;
    size = Math.min(STDERR_BYTES, size + bytes.length);
  });
  if (child.stdout) {
    readline.createInterface({ input: child.stdout }).on("line", onLine);
  }
  const exited = new Promise<StreamExit>((resolve) => {
    child.once("error", (err) =>
      resolve({ code: null, signal: null, error: err.message }),
    );
    child.once("exit", (code, signal) => {
      const finish = () => {
        clearTimeout(timer);
        child.off("close", finish);
        const exit: StreamExit = { code, signal };
        if (size > 0) {
          const bytes = Buffer.concat([
            tail.subarray(cursor, size),
            tail.subarray(0, cursor),
          ]);
          exit.stderr = redactStderr(bytes.toString(), homedir());
        }
        resolve(exit);
      };
      const timer = setTimeout(finish, STDERR_GRACE_MS);
      child.once("close", finish);
    });
  });
  return {
    write(line) {
      if (child.stdin?.writable) child.stdin.write(line);
    },
    async stop(graceMs = KILL_GRACE_MS) {
      child.stdin?.end();
      const timers = [
        setTimeout(
          () => child.kill("SIGTERM"),
          Math.min(EOF_GRACE_MS, graceMs),
        ),
        setTimeout(() => child.kill("SIGKILL"), graceMs),
      ];
      try {
        return await exited;
      } finally {
        for (const t of timers) clearTimeout(t);
      }
    },
    exited,
  };
}
