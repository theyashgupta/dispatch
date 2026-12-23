import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

export interface ExecResult {
  stdout: string;
  stderr: string;
}

/**
 * Keep paths and tokens out of measurements (NEW-11, T-98-05). See docs/adr/exec-results.md.
 * @see docs/ARCHITECTURE.md#exec-chokepoint
 */
const perfExec = process.env.DISPATCH_PERF_EXEC === "1";
const perfCalls: { cmd: string; shape: string; ms: number }[] = [];
const shuttingDown = new AbortController();
const owned = new Set<ChildProcess>();
const OWNED_KILL_GRACE_MS = 5_000;

/**
 * Send SIGKILL after the grace period if a child ignores SIGTERM.
 *
 * @remarks A pending `execFile` call can block the next request until the server restarts.
 * Disarm the timers on exit so they cannot signal a reused process ID.
 */
function armKillEscalation(
  child: ChildProcess,
  opts: { timeout?: number; signal?: AbortSignal },
  graceMs: number,
): () => void {
  const timers: NodeJS.Timeout[] = [];
  const onAbort = (): void => {
    timers.push(setTimeout(() => child.kill("SIGKILL"), graceMs));
  };
  if (opts.signal?.aborted === true) onAbort();
  else opts.signal?.addEventListener("abort", onAbort, { once: true });
  if (opts.timeout !== undefined) {
    timers.push(
      setTimeout(() => child.kill("SIGKILL"), opts.timeout + graceMs),
    );
  }
  return () => {
    opts.signal?.removeEventListener("abort", onAbort);
    for (const t of timers) clearTimeout(t);
  };
}

/**
 * Preserve output on failure for card errors (NEW-11, ORCH-02/04). See docs/adr/exec-results.md.
 * @see docs/ARCHITECTURE.md#exec-chokepoint
 */
export async function run(
  cmd: string,
  args: string[],
  opts: {
    cwd?: string;
    timeout?: number;
    maxBuffer?: number;
    signal?: AbortSignal;
    killEscalationMs?: number;
    env?: NodeJS.ProcessEnv;
    input?: string;
    onStdout?: (chunk: string) => void;
    onStderr?: (chunk: string) => void;
    stopAtShutdown?: boolean;
  } = {},
): Promise<ExecResult> {
  const t0 = perfExec ? performance.now() : 0;
  const shape = perfExec ? [cmd, ...args.slice(0, 2)].join(" ") : "";
  const {
    killEscalationMs,
    env,
    input,
    onStdout,
    onStderr,
    stopAtShutdown,
    ...execOpts
  } = opts;
  if (stopAtShutdown === true) refuseAtShutdown(cmd);
  const pending = execFileP(cmd, args, {
    ...execOpts,
    ...(env ? { env: { ...process.env, ...env } } : {}),
    encoding: "utf8",
  });
  if (stopAtShutdown === true) own(pending.child);
  if (onStdout !== undefined) pending.child.stdout?.on("data", onStdout);
  if (onStderr !== undefined) pending.child.stderr?.on("data", onStderr);
  if (input !== undefined) {
    pending.child.stdin?.on("error", () => {});
    pending.child.stdin?.end(input);
  }
  const disarm =
    killEscalationMs === undefined
      ? null
      : armKillEscalation(pending.child, execOpts, killEscalationMs);
  try {
    const { stdout, stderr } = await pending;
    if (perfExec) perfCalls.push({ cmd, shape, ms: performance.now() - t0 });
    return { stdout, stderr };
  } catch (err) {
    if (perfExec) perfCalls.push({ cmd, shape, ms: performance.now() - t0 });
    const e = err as Error & {
      stderr?: string;
      stdout?: string;
      code?: number | string;
      killed?: boolean;
    };
    if (disarm !== null && opts.signal?.aborted === true) {
      await childExit(pending.child);
    }
    throw Object.assign(new Error(e.message), {
      stderr: e.stderr ?? "",
      stdout: e.stdout ?? "",
      code: e.code,
      killed: e.killed === true,
    });
  } finally {
    if (disarm !== null) void childExit(pending.child).then(disarm);
  }
}

/**
 * Resolves once the child has exited, at once for one that already exited or never spawned.
 *
 * @remarks An abort rejects the exec promise before the child is gone, so escalation timers are
 * released on exit instead, which is what lets the SIGKILL reach a child that ignores SIGTERM.
 */
function childExit(child: ChildProcess): Promise<void> {
  if (
    child.pid === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return Promise.resolve();
  }
  return new Promise((resolve) => child.once("exit", () => resolve()));
}

/**
 * Dump every {@link run} call recorded since boot to stderr, then exit.
 *
 * @remarks Exits inside the write callback. The harness pipes stderr, pipe writes are
 * asynchronous on macOS/Linux, and a synchronous `process.exit(0)` can discard the pending dump
 * line. The harness would then misread a delivery race as dead instrumentation.
 */
function registerPerfExecDump(): void {
  process.on("SIGTERM", () => {
    const byCmd: Record<string, { count: number; ms: number }> = {};
    for (const c of perfCalls) {
      const entry = byCmd[c.shape] ?? { count: 0, ms: 0 };
      entry.count += 1;
      entry.ms += c.ms;
      byCmd[c.shape] = entry;
    }
    const total = perfCalls.reduce((sum, c) => sum + c.ms, 0);
    process.stderr.write(
      `DISPATCH_PERF_EXEC_DUMP ${JSON.stringify({ calls: perfCalls.length, total, byCmd })}\n`,
      () => process.exit(0),
    );
  });
}

if (perfExec) registerPerfExecDump();

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Show live output during interactive installs and updates.
 *
 * @remarks Return the exit code or -1 if the child fails to start or has no exit code.
 * The promise never rejects.
 * @see docs/ARCHITECTURE.md#exec-chokepoint
 */
export function runInherit(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: "inherit" });
    child.on("error", () => resolve(-1));
    child.on("exit", (code) => resolve(code ?? -1));
  });
}

export function runDetached(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  onStart?: (pid: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      env,
      detached: true,
      stdio: "ignore",
    });
    child.once("error", reject);
    child.once("exit", () => resolve());
    child.unref();
    if (child.pid !== undefined) onStart?.(child.pid);
  });
}

/**
 * Use pipes so Claude login can read a pasted code from standard input.
 *
 * @remarks Pass arguments without a shell as in {@link run}. The caller owns the child.
 * Use `replaceEnv` to exclude server variables because the default merges both environments.
 */
export function spawnPiped(
  cmd: string,
  args: string[],
  opts: {
    cwd?: string;
    env?: Record<string, string>;
    replaceEnv?: boolean;
    stopAtShutdown?: boolean;
  } = {},
): ChildProcess {
  if (opts.stopAtShutdown === true) refuseAtShutdown(cmd);
  const child = spawn(cmd, args, {
    ...(opts.cwd ? { cwd: opts.cwd } : {}),
    env: opts.env
      ? opts.replaceEnv
        ? opts.env
        : { ...process.env, ...opts.env }
      : process.env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (opts.stopAtShutdown === true) own(child);
  return child;
}

/** A service restart would terminate any child in this set. */
export function ownedChildrenBusy() {
  return owned.size > 0;
}

/** Refuse new managed children once {@link stopOwnedChildren} starts. */
function refuseAtShutdown(cmd: string): void {
  if (shuttingDown.signal.aborted) {
    throw Object.assign(
      new Error(`${cmd} not started: the server is stopping`),
      {
        stderr: "",
        stdout: "",
        code: "ESHUTDOWN",
        killed: false,
      },
    );
  }
}

function own(child: ChildProcess): void {
  owned.add(child);
  void childExit(child).then(() => owned.delete(child));
}

/**
 * End each child started with `stopAtShutdown` and resolve when all have exited. A later start with the flag throws.
 *
 * @remarks SIGTERM first, then SIGKILL after 5 s, because a claude child can ignore SIGTERM.
 */
export async function stopOwnedChildren(): Promise<void> {
  shuttingDown.abort();
  const children = [...owned];
  for (const child of children) child.kill("SIGTERM");
  const timer = setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
  }, OWNED_KILL_GRACE_MS);
  try {
    await Promise.all(children.map(childExit));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wait for a detached worker to load before its parent can exit.
 * @remarks The worker must survive shutdown so it cannot belong to the owned child set.
 */
export function spawnDetachedWorker(
  file: string,
  args: string[],
): Promise<void> {
  return new Promise((resolve, reject) => {
    const loader = file.endsWith(".ts")
      ? ["-".repeat(2) + "import", "tsx"]
      : [];
    const child = spawn(process.execPath, [...loader, file, ...args], {
      detached: true,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("worker-timeout"));
    }, 10000);
    child.once("error", fail);
    child.once("exit", fail);
    function fail() {
      clearTimeout(timer);
      reject(new Error("worker-start-failed"));
    }
    child.on("message", (message) => {
      if (message !== "ready") return;
      clearTimeout(timer);
      child.off("exit", fail);
      child.disconnect();
      child.unref();
      resolve();
    });
  });
}

/**
 * Keep detached processes outside the owned set.
 * @remarks These processes must stay active when Dispatch stops.
 */
export function spawnDetached(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      if (child.pid === undefined) reject(new Error("Missing process ID"));
      else resolve(child.pid);
    });
  });
}
