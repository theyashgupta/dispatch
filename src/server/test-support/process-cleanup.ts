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

function scope(entries: Entry[]) {
  return {
    names: new Set(entries.map((entry) => entry.name)),
    labels: new Set(entries.map((entry) => entry.label)),
    sockets: new Set(entries.flatMap((entry) => entry.sockets)),
  };
}

function matches({ names, labels }: ReturnType<typeof scope>, host: Host) {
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

function sweep(run: ReturnType<typeof scope>, host: Host, check: boolean) {
  let servers = 0;
  let left: number | undefined = 0;
  for (const file of run.sockets) {
    if (!attempt(() => host.socket(file))) continue;
    if (check) {
      const pid = attempt(() =>
        host.tmux(["-S", file, "list-sessions", "-F", "#{pid}"]),
      );
      if (pid === undefined) continue;
      host.report(`Leftover process ${pid}: tmux -S ${file}`);
      left++;
    }
    const result = attempt(() => host.tmux(["-S", file, "kill-server"]));
    if (result !== undefined) servers++;
  }
  function listMatches() {
    const result = attempt(() => matches(run, host));
    if (!result && check) host.report("ps failed to list test processes.");
    return result;
  }
  if (!run.names.size) return { left, processes: 0, servers };
  const targets = listMatches();
  if (!targets) return { left: undefined, processes: 0, servers };
  if (!targets.size) return { left, processes: 0, servers };
  left += targets.size;
  if (check) {
    for (const [pid, command] of targets) {
      host.report(`Leftover process ${pid}: ${command}`);
    }
  }
  const signalled = new Set<number>();
  function send(pid: number, signal: NodeJS.Signals) {
    attempt(() => {
      host.signal(pid, signal);
      signalled.add(pid);
    });
  }
  for (const signal of ["SIGCONT", "SIGTERM"] as const) {
    for (const pid of targets.keys()) send(pid, signal);
  }
  attempt(() => host.wait());
  const survivors = listMatches();
  if (!survivors) left = undefined;
  for (const [pid, command] of targets) {
    if (survivors?.get(pid) === command) send(pid, "SIGKILL");
  }
  return { left, processes: signalled.size, servers };
}

function isEntry(row: object): row is Entry {
  return (
    "name" in row &&
    typeof row.name === "string" &&
    "label" in row &&
    typeof row.label === "string" &&
    "sockets" in row &&
    Array.isArray(row.sockets) &&
    row.sockets.every((file) => typeof file === "string")
  );
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function count(n: number, noun: string, plural = noun + "s") {
  return `${n} ${n === 1 ? noun : plural}`;
}

export function checkLeftovers(rows: unknown[], host = system): boolean {
  const entries: Entry[] = [];
  let processes = 0;
  let servers = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    if (isEntry(row)) entries.push(row);
    else if (
      "processes" in row &&
      validCount(row.processes) &&
      "servers" in row &&
      validCount(row.servers)
    ) {
      processes += row.processes;
      servers += row.servers;
    }
  }
  const run = scope(entries);
  const { left } = sweep(run, host, true);
  host.report(
    `Leftover check: looked for ${count(run.names.size, "test folder")} and ${count(run.labels.size, "tmux label")}, ${left ?? "unknown"} left. ` +
      `Cleanup stopped ${count(processes, "process", "processes")} and ${count(servers, "tmux server")}.`,
  );
  return left !== 0;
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
      attempt(() => {
        const { processes, servers } = sweep(scope([entry]), host, false);
        if (manifest && (processes || servers)) {
          host.append(manifest, JSON.stringify({ processes, servers }) + "\n");
        }
      });
      attempt(() => host.remove(root));
    }
    pending.add(cleanup);
    return cleanup;
  };
}

export const registerCleanup = createRegistry();
