import fsp from "node:fs/promises";
import {
  run,
  sleep,
  readProcessTable,
  signalSafe,
  treeOf,
} from "../shared/exec/index.js";
import { panePidsBySession } from "../shared/tmux/index.js";

const PROTECTED_PORT = 4710;
const TERM_GRACE_MS = 3000;
const POLL_MS = 100;

/**
 * Parse `lsof -a -d cwd -Fpn` output into the pids whose working directory is a root or inside one.
 *
 * @remarks A match needs the trailing slash, so `/ws/LOCAL-24` never matches `/ws/LOCAL-248`. A root
 * that is not absolute, or is `/`, matches nothing, so a bad path can never select every process.
 */
export function pidsWithCwdUnder(text: string, roots: string[]): number[] {
  const prefixes = roots
    .map((root) => root.replace(/\/+$/, ""))
    .filter((root) => root.startsWith("/") && root !== "");
  const pids = new Set<number>();
  let current: number | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("p")) {
      const pid = Number(line.slice(1));
      current = Number.isInteger(pid) ? pid : null;
    } else if (line.startsWith("n") && current !== null) {
      const cwd = line.slice(1);
      if (prefixes.some((p) => cwd === p || cwd.startsWith(p + "/"))) {
        pids.add(current);
      }
    }
  }
  return [...pids];
}

/** Parse `lsof -Fp` output into the listed pids. */
export function parseListenerPids(text: string): number[] {
  return text
    .split("\n")
    .filter((line) => line.startsWith("p"))
    .map((line) => Number(line.slice(1)))
    .filter((pid) => Number.isInteger(pid));
}

export interface WorktreeProcessDeps {
  panePids: () => Promise<Map<string, number[]> | null>;
  readTable: () => Promise<Map<number, number[]> | null>;
  lsof: (args: string[]) => Promise<string>;
  realpath: (p: string) => Promise<string>;
}

/**
 * Run lsof and return its stdout, an empty string when it fails.
 *
 * @remarks lsof exits 1 when it matches nothing or skips an unreadable process, and still prints the
 * rest, so a failed run keeps whatever stdout it produced.
 */
async function runLsof(args: string[]): Promise<string> {
  try {
    return (await run("lsof", args, { timeout: 10_000 })).stdout;
  } catch (err) {
    const stdout = (err as { stdout?: unknown }).stdout;
    return typeof stdout === "string" ? stdout : "";
  }
}

const DEFAULT_DEPS: WorktreeProcessDeps = {
  panePids: panePidsBySession,
  readTable: readProcessTable,
  lsof: runLsof,
  realpath: (p) => fsp.realpath(p),
};

/**
 * The pids a stop of one session may signal: the pane process trees plus each detached server tree
 * rooted in the workspace, minus unsafe pids and everything under Dispatch and the protected port.
 *
 * @remarks A detached server is a process with parent pid 1, its cwd in the workspace and a TCP
 * listener, so a tmux server, a user shell or an editor in the folder is never one. lsof reports
 * resolved paths, so the workspace is matched by its path and by its realpath.
 */
export async function findWorktreeProcesses(
  workspacePath: string,
  tmuxSession: string,
  deps: WorktreeProcessDeps = DEFAULT_DEPS,
): Promise<number[]> {
  const [panes, table, cwdText, protectedText, serverText, real] =
    await Promise.all([
      deps.panePids(),
      deps.readTable(),
      deps.lsof(["-a", "-d", "cwd", "-Fpn"]),
      deps.lsof(["-nP", `-iTCP:${PROTECTED_PORT}`, "-sTCP:LISTEN", "-Fp"]),
      deps.lsof(["-nP", "-iTCP", "-sTCP:LISTEN", "-Fp"]),
      deps.realpath(workspacePath).catch(() => workspacePath),
    ]);
  const roots = panes?.get(tmuxSession) ?? [];
  if (!table) return roots.filter((pid) => signalSafe(pid));
  const orphans = new Set(table.get(1) ?? []);
  const servers = new Set(parseListenerPids(serverText));
  const detached = treeOf(
    table,
    pidsWithCwdUnder(cwdText, [workspacePath, real]).filter(
      (pid) => orphans.has(pid) && servers.has(pid),
    ),
  );
  const shielded = new Set(
    treeOf(table, [process.pid, ...parseListenerPids(protectedText)]),
  );
  return [...new Set([...treeOf(table, roots), ...detached])].filter(
    (pid) => signalSafe(pid) && !shielded.has(pid),
  );
}

export interface TerminateDeps {
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL" | 0) => void;
  sleep: (ms: number) => Promise<void>;
  graceMs: number;
}

const DEFAULT_TERMINATE_DEPS: TerminateDeps = {
  signal: (pid, signal) => process.kill(pid, signal),
  sleep,
  graceMs: TERM_GRACE_MS,
};

function isAlive(pid: number, deps: TerminateDeps): boolean {
  try {
    deps.signal(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === "EPERM";
  }
}

/**
 * Send SIGTERM to each pid, wait up to the grace period for them to exit, then SIGKILL the survivors.
 *
 * @remarks Every pid passes `signalSafe` first. A pid that is gone or not ours is skipped, so the
 * call never throws.
 */
export async function terminatePids(
  pids: number[],
  deps: TerminateDeps = DEFAULT_TERMINATE_DEPS,
  recheck?: (pids: number[]) => Promise<number[]>,
): Promise<void> {
  const send = (list: number[], signal: "SIGTERM" | "SIGKILL"): void => {
    for (const pid of list) {
      try {
        deps.signal(pid, signal);
      } catch {
        continue;
      }
    }
  };
  let alive = pids.filter((pid) => signalSafe(pid) && isAlive(pid, deps));
  send(alive, "SIGTERM");
  for (let waited = 0; waited < deps.graceMs && alive.length > 0;) {
    await deps.sleep(POLL_MS);
    waited += POLL_MS;
    alive = alive.filter((pid) => isAlive(pid, deps));
  }
  if (alive.length && recheck) alive = await recheck(alive);
  send(alive, "SIGKILL");
}
