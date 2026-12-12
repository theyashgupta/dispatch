import readline from "node:readline";
import { spawnPiped } from "../shared/exec/index.js";

export interface StreamExit {
  code: number | null;
  signal: string | null;
  error?: string;
}

export interface ClaudeStreamProcess {
  write(line: string): void;
  stop(graceMs?: number): Promise<StreamExit>;
  exited: Promise<StreamExit>;
}

const EOF_GRACE_MS = 500;
const KILL_GRACE_MS = 3_000;

/**
 * Spawn a long-lived `claude -p` stream-json child with `opts.env` as its whole environment, and
 * hand each stdout line to `onLine`.
 *
 * @remarks `stop` ends stdin and sends SIGTERM only after a short wait, so the child can still read
 * the answers written just before. Stderr is drained and dropped, because an unread pipe stalls the
 * child and its text can carry paths. Stdin errors are swallowed, because EPIPE after the child died
 * would otherwise take the server down.
 */
export function spawnClaudeStream(
  argv: string[],
  opts: { cwd: string; env: Record<string, string> },
  onLine: (line: string) => void,
): ClaudeStreamProcess {
  const [cmd = "claude", ...args] = argv;
  const child = spawnPiped(cmd, args, { ...opts, replaceEnv: true });
  child.stdin?.on("error", () => {});
  child.stderr?.resume();
  if (child.stdout) {
    readline.createInterface({ input: child.stdout }).on("line", onLine);
  }
  const exited = new Promise<StreamExit>((resolve) => {
    child.once("error", (err) =>
      resolve({ code: null, signal: null, error: err.message }),
    );
    child.once("exit", (code, signal) => resolve({ code, signal }));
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
