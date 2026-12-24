import { createHash } from "node:crypto";
import type { EventEmitter } from "node:events";
import { appendFileSync, lstatSync, rmSync } from "node:fs";
import { constants } from "node:os";
import { basename, join, resolve } from "node:path";

interface Entry {
  name: string;
  label: string;
  sockets: string[];
}

interface Host {
  events: EventEmitter;
  pid: number;
  ppid: number;
  append(file: string, line: string): void;
  exit(code: number): void;
  remove(root: string): void;
  socket(file: string): boolean;
  list(): string;
  signal(pid: number, name: NodeJS.Signals): void;
  wait(): void;
  tmux(args: string[]): string | undefined;
  report(line: string): void;
}

const { spawnSync } = process.getBuiltinModule("child_process");
const options = {
  encoding: "utf8",
  timeout: 1000,
  killSignal: "SIGKILL",
  maxBuffer: 16 * 1024 * 1024,
  env: { ...process.env },
} as const;

const system: Host = {
  events: process,
  pid: process.pid,
  ppid: process.ppid,
  append: appendFileSync,
  exit: (code) => process.exit(code),
  remove: (root) =>
    rmSync(root, { recursive: true, force: true, maxRetries: 5 }),
  socket: (file) =>
    lstatSync(file, { throwIfNoEntry: false })?.isSocket() ?? false,
  list() {
    const result = spawnSync(
      "ps",
      ["-A", "-ww", "-o", "pid=,ppid=,command="],
      options,
    );
    if (result.status !== 0) throw result.error ?? new Error("ps failed");
    return result.stdout;
  },
  signal: process.kill.bind(process),
  wait: () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150),
  tmux(args) {
    const result = spawnSync("tmux", args, options);
    if (result.status !== 0) return undefined;
    return result.stdout.trim().split("\n")[0];
  },
  report: (line) => console.error(line),
};

export function realCleanupEnabled(env: NodeJS.ProcessEnv): boolean {
  return Boolean(env.CI);
}

function attempt<T>(action: () => T): T | undefined {
  try {
    return action();
  } catch {
    return undefined;
  }
}

function matches(entries: Entry[], host: Host) {
  const names = new Set(entries.map((entry) => entry.name));
  const labels = new Set(entries.map((entry) => entry.label));
  const rows = new Map<number, { parent: number; command: string }>();
  for (const line of host.list().split("\n")) {
    const row = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!row) continue;
    rows.set(Number(row[1]), { parent: Number(row[2]), command: row[3] });
  }
  const excluded = new Set([0, 1, host.pid]);
  let pid = host.ppid;
  while (!excluded.has(pid)) {
    excluded.add(pid);
    pid = rows.get(pid)?.parent ?? 0;
  }
  const found = new Map<number, string>();
  for (const [id, { command }] of rows) {
    if (excluded.has(id)) continue;
    const folders = command.matchAll(
      /(?:^|[\s/="'(])(dispatch-test-[a-zA-Z0-9]{6})(?=$|[\s/"')])/g,
    );
    const servers = command.matchAll(
      /(?:^|\s)-L\s+(dsp-[a-f0-9]{12})(?=$|\s)/g,
    );
    if (
      Array.from(folders).some((match) => names.has(match[1])) ||
      Array.from(servers).some((match) => labels.has(match[1]))
    ) {
      found.set(id, command);
    }
  }
  return found;
}

function sweep(entries: Entry[], host: Host, check: boolean): boolean {
  let leaked = false;
  for (const { sockets } of entries) {
    for (const file of sockets) {
      if (!attempt(() => host.socket(file))) continue;
      if (check) {
        const pid = attempt(() =>
          host.tmux(["-S", file, "list-sessions", "-F", "#{pid}"]),
        );
        if (pid === undefined) continue;
        host.report(`Leftover process ${pid}: tmux -S ${file}`);
        leaked = true;
      }
      attempt(() => host.tmux(["-S", file, "kill-server"]));
    }
  }
  function listMatches() {
    const result = attempt(() => matches(entries, host));
    if (!result && check) host.report("ps failed to list test processes.");
    return result;
  }
  const targets = listMatches();
  if (!targets) return check;
  if (!targets.size) return leaked;
  if (check) {
    for (const [pid, command] of targets) {
      host.report(`Leftover process ${pid}: ${command}`);
    }
  }
  for (const signal of ["SIGCONT", "SIGTERM"] as const) {
    for (const pid of targets.keys()) attempt(() => host.signal(pid, signal));
  }
  attempt(() => host.wait());
  const survivors = listMatches();
  for (const [pid, command] of targets) {
    if (survivors?.get(pid) === command) {
      attempt(() => host.signal(pid, "SIGKILL"));
    }
  }
  return true;
}

export function checkLeftovers(entries: Entry[], host = system): boolean {
  return entries.length > 0 && sweep(entries, host, true);
}

export function createRegistry(host = system) {
  const pending = new Set<() => void>();
  let installed = false;
  let draining = false;
  function drain() {
    if (draining) return;
    draining = true;
    for (const cleanup of pending) cleanup();
  }
  return (root: string, dispatchDir: string, env: NodeJS.ProcessEnv) => {
    if (!realCleanupEnabled(env)) return undefined;
    if (!installed) {
      installed = true;
      host.events.once("exit", drain);
      for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
        const onSignal = () => {
          if (draining || host.events.listenerCount(signal) > 1) return;
          drain();
          host.events.removeListener(signal, onSignal);
          host.exit(128 + constants.signals[signal]);
        };
        host.events.prependListener(signal, onSignal);
      }
    }
    const hash = createHash("sha256")
      .update(resolve(dispatchDir))
      .digest("hex");
    const label = "dsp-" + hash.slice(0, 12);
    const dirs = new Set([env.TMUX_TMPDIR || "/tmp", root]);
    const sockets = Array.from(dirs, (dir) =>
      join(dir, `tmux-${process.getuid!()}`, label),
    );
    const entry = { name: basename(root), label, sockets };
    const manifest = env.DISPATCH_TEST_MANIFEST;
    if (manifest) {
      attempt(() => host.append(manifest, JSON.stringify(entry) + "\n"));
    }
    function cleanup() {
      if (!pending.delete(cleanup)) return;
      attempt(() => sweep([entry], host, false));
      attempt(() => host.remove(root));
    }
    pending.add(cleanup);
    return cleanup;
  };
}

export const registerCleanup = createRegistry();
