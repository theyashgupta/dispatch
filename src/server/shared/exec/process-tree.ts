import { run } from "./exec.js";

export function parseProcessTable(text: string): Map<number, number[]> {
  const childrenOf = new Map<number, number[]>();
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(\d+)\s+(\d+)$/);
    if (!m) continue;
    const pid = Number(m[1]);
    const ppid = Number(m[2]);
    const list = childrenOf.get(ppid) ?? [];
    list.push(pid);
    childrenOf.set(ppid, list);
  }
  return childrenOf;
}

export function treeOf(
  childrenOf: Map<number, number[]>,
  roots: number[],
): number[] {
  const visited = new Set<number>();
  const order: number[] = [];
  const queue = [...roots];
  while (queue.length > 0) {
    const pid = queue.shift() as number;
    if (visited.has(pid)) continue;
    visited.add(pid);
    order.push(pid);
    queue.push(...(childrenOf.get(pid) ?? []));
  }
  return order;
}

export async function readProcessTable(): Promise<Map<
  number,
  number[]
> | null> {
  try {
    const { stdout } = await run("ps", ["-axo", "pid=,ppid="], {
      timeout: 5000,
    });
    return parseProcessTable(stdout);
  } catch {
    return null;
  }
}

export function parseEtime(text: string): number | null {
  const m = text.trim().match(/^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/);
  if (!m) return null;
  const [days, hours, minutes, seconds] = m.slice(1).map(Number);
  return (
    (Number.isNaN(days) ? 0 : days) * 86400 +
    (Number.isNaN(hours) ? 0 : hours) * 3600 +
    minutes * 60 +
    seconds
  );
}

/** `ps` exits 1 when none of the pids exist, which is an empty map and not a failure. */
export async function readElapsed(
  pids: number[],
): Promise<Map<number, number> | null> {
  let stdout: string;
  try {
    ({ stdout } = await run("ps", ["-o", "pid=,etime=", "-p", pids.join(",")], {
      timeout: 5000,
    }));
  } catch (err) {
    if ((err as { code?: unknown }).code !== 1) return null;
    stdout = "";
  }
  const elapsed = new Map<number, number>();
  for (const line of stdout.split("\n")) {
    const m = line.trim().match(/^(\d+)\s+(\S+)$/);
    const seconds = m ? parseEtime(m[2]) : null;
    if (m && seconds !== null) elapsed.set(Number(m[1]), seconds);
  }
  return elapsed;
}

export type TreeSignal = "SIGSTOP" | "SIGCONT";

export interface SignalTreeDeps {
  kill: (pid: number, signal: TreeSignal) => void;
  readTable: () => Promise<Map<number, number[]> | null>;
}

/**
 * Whether a pid may be signalled.
 *
 * @remarks Never pid 0 or 1, the server, or its parent.
 */
export function signalSafe(pid: number): boolean {
  return pid > 1 && pid !== process.pid && pid !== process.ppid;
}

const DEFAULT_DEPS: SignalTreeDeps = {
  kill: (pid, signal) => process.kill(pid, signal),
  readTable: readProcessTable,
};

/**
 * Send a stop or continue signal to every process under the roots, roots first.
 *
 * @remarks A stop reads the table a second time and signals a process that forked during the
 * first pass. A pid whose signal fails (gone, or not ours) is skipped.
 */
export function signalTree(
  roots: number[],
  signal: TreeSignal,
  deps: SignalTreeDeps = DEFAULT_DEPS,
): Promise<number[] | null> {
  return signalFrom(roots, 0, signal, deps);
}

/**
 * Stop every process two levels or more below the roots.
 *
 * @remarks The pane shell and its job (the pty shim, or claude in an unwrapped pane) keep
 * running, so the shell never sees a stopped job, never takes the terminal and never leaves the
 * pane tty cooked. Under the shim this stops claude and its tool processes.
 */
export function stopBelowJob(
  roots: number[],
  deps: SignalTreeDeps = DEFAULT_DEPS,
): Promise<number[] | null> {
  return signalFrom(roots, 2, "SIGSTOP", deps);
}

function levelAt(
  childrenOf: Map<number, number[]>,
  roots: number[],
  depth: number,
): number[] {
  let level = roots;
  for (let i = 0; i < depth; i++)
    level = level.flatMap((pid) => childrenOf.get(pid) ?? []);
  return level;
}

async function signalFrom(
  roots: number[],
  depth: number,
  signal: TreeSignal,
  deps: SignalTreeDeps,
): Promise<number[] | null> {
  const first = await deps.readTable();
  if (!first) return null;
  const signalled: number[] = [];
  const tried = new Set<number>();
  const send = (pids: number[]): void => {
    for (const pid of pids) {
      if (tried.has(pid) || !signalSafe(pid)) continue;
      tried.add(pid);
      try {
        deps.kill(pid, signal);
        signalled.push(pid);
      } catch {
        continue;
      }
    }
  };
  send(treeOf(first, levelAt(first, roots, depth)));
  if (signal === "SIGSTOP") {
    const second = await deps.readTable();
    if (second) send(treeOf(second, levelAt(second, roots, depth)));
  }
  return signalled;
}

/**
 * Read ancestry and process identity together.
 *
 * @remarks A later pid reuse cannot change the snapshot.
 */
export function parseProcessSnapshot(text: string) {
  const children = new Map<number, number[]>();
  const starts = new Map<number, string>();
  const foreground = new Map<number, number>();
  for (const line of text.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+(.+)$/.exec(line);
    if (!match) continue;
    const pid = Number(match[1]);
    const parent = Number(match[2]);
    const group = Number(match[3]);
    const job = Number(match[4]);
    const list = children.get(parent) ?? [];
    list.push(pid);
    children.set(parent, list);
    if (job > 1 && job !== group) foreground.set(pid, job);
    starts.set(pid, match[5].trim());
  }
  return { children, starts, foreground };
}

/**
 * An elapsed duration changes while the agent exits.
 *
 * @remarks The start timestamp stays fixed.
 */
export async function readProcessSnapshot() {
  try {
    const { stdout } = await run(
      "ps",
      ["-axo", "pid=,ppid=,pgid=,tpgid=,lstart="],
      { timeout: 5000 },
    );
    const table = parseProcessSnapshot(stdout);
    return table.starts.size ? table : null;
  } catch {
    return null;
  }
}

export function parseTreeCommands(text: string, root: number) {
  const commands = new Map<number, string>();
  const edges: string[] = [];
  for (const line of text.split("\n")) {
    const row = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line);
    if (!row) continue;
    commands.set(Number(row[1]), row[3]);
    edges.push(row[1] + " " + row[2]);
  }
  return treeOf(parseProcessTable(edges.join("\n")), [root]).flatMap(
    (pid) => commands.get(pid) ?? [],
  );
}

export async function readTreeCommands(root: number) {
  const { stdout } = await run("ps", ["-axo", "pid=,ppid=,command="], {
    timeout: 2000,
    maxBuffer: 16 * 1024 * 1024,
  });
  const commands = parseTreeCommands(stdout, root);
  return commands.length ? commands : null;
}
