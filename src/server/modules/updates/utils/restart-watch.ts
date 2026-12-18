import { readFileSync, rmSync, utimesSync } from "node:fs";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";
import type { UpdateOutcome } from "../../../../shared/types.js";
import {
  UPDATE_MARKER_PATH,
  UPDATE_OUTCOME_PATH,
} from "../../../shared/config/index.js";
import { run, sleep } from "../../../shared/exec/index.js";

const BOOT_WINDOW_MS = 120_000;
const RESTORE_TIMEOUT_MS = 300_000;
const HEARTBEAT_MS = 30_000;
export const MARKER_EXPIRY_MS =
  BOOT_WINDOW_MS + RESTORE_TIMEOUT_MS + 2 * HEARTBEAT_MS;

interface RestartMarker {
  requested?: string;
  pid?: number;
  from: string;
  to: string;
  startedAt: string;
  bootedAt?: string;
}

/** Read the restart target shared by the old server, the new server and the watcher. */
export function readMarker(): RestartMarker | null {
  try {
    const marker = JSON.parse(
      readFileSync(UPDATE_MARKER_PATH, "utf8"),
    ) as RestartMarker;
    if (
      typeof marker.from !== "string" ||
      typeof marker.to !== "string" ||
      typeof marker.startedAt !== "string"
    )
      return null;
    return marker;
  } catch {
    return null;
  }
}

const releaseVersion = /^\d+\.\d+\.\d+$/;

/** Reinstall a validated release and report whether npm succeeded. */
export async function restoreVersion(version: string): Promise<boolean> {
  if (!releaseVersion.test(version)) return false;
  try {
    await run("npm", ["i", "-g", `@theyashgupta/dispatch@${version}`], {
      timeout: RESTORE_TIMEOUT_MS,
      killEscalationMs: 5000,
    });
    return true;
  } catch {
    return false;
  }
}

interface WatchPorts {
  from: string;
  to: string;
  requested?: string;
  heartbeat(): void;
  command(pid: number): Promise<string>;
  replacementPid(): number | undefined;
  terminate(pid: number): void;
  alive(): boolean;
  booted(): boolean;
  sleep(ms: number): Promise<void>;
  now(): number;
  install(version: string): Promise<boolean>;
}

/** Wait for the old server to exit before starting the deadline for a confirmed boot. */
export async function watchRestart(ports: WatchPorts): Promise<UpdateOutcome> {
  const timer = setInterval(() => ports.heartbeat(), HEARTBEAT_MS);
  try {
    return await verifyRestart(ports);
  } finally {
    clearInterval(timer);
  }
}

async function verifyRestart(ports: WatchPorts): Promise<UpdateOutcome> {
  const { from, to, requested } = ports;
  while (ports.alive()) await ports.sleep(2000);
  const deadline = ports.now() + BOOT_WINDOW_MS;
  while (!ports.booted()) {
    if (ports.now() >= deadline) {
      const restored =
        releaseVersion.test(from) &&
        (await ports.install(from).catch(() => false));
      if (restored) {
        const pid = ports.replacementPid();
        if (
          pid !== undefined &&
          Number.isSafeInteger(pid) &&
          pid > 1 &&
          pid !== process.pid &&
          isDispatch(await ports.command(pid).catch(() => "")) &&
          ports.replacementPid() === pid
        )
          ports.terminate(pid);
      }
      return {
        requested,
        from,
        to,
        ok: false,
        error: "start-failed",
        at: new Date(ports.now()).toISOString(),
        ...(restored ? { rolledBackTo: from } : {}),
      };
    }
    await ports.sleep(2000);
  }
  return { from, to, ok: true, at: new Date(ports.now()).toISOString() };
}

/** launchd passes the absolute CLI entry directly after the Node executable. */
function isDispatch(command: string) {
  const [node, entry] = command.trim().split(/\s+/);
  return (
    (node === "node" || node?.endsWith("/node")) &&
    entry?.endsWith("/@theyashgupta/dispatch/dist/server/bootstrap/cli.js")
  );
}

/**
 * Watch the restart attempt that spawned this process.
 *
 * @remarks The heartbeat touches only the marker timestamp so a concurrent PID or boot
 * confirmation survives.
 */
async function main(): Promise<void> {
  const pid = Number(process.argv[2]);
  const marker = readMarker();
  if (!marker || !process.send || !Number.isSafeInteger(pid) || pid <= 0)
    return;
  const currentAttempt = () => {
    const current = readMarker();
    return current?.startedAt === marker.startedAt && current.to === marker.to
      ? current
      : null;
  };
  process.send("ready");
  const outcome = await watchRestart({
    ...marker,
    heartbeat: () => {
      if (!currentAttempt()) return;
      const now = new Date();
      try {
        utimesSync(UPDATE_MARKER_PATH, now, now);
      } catch {}
    },
    command: async (target) =>
      (
        await run("ps", ["-ww", "-p", String(target), "-o", "command="], {
          timeout: 5000,
        })
      ).stdout,
    replacementPid: () => currentAttempt()?.pid,
    terminate: (target) => {
      if (target === pid) return;
      try {
        process.kill(target, "SIGKILL");
      } catch {}
    },
    alive: () => {
      if (!currentAttempt()) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    },
    booted: () => {
      const current = currentAttempt();
      return current === null || typeof current.bootedAt === "string";
    },
    now: Date.now,
    sleep,
    install: async (version) => {
      if (!currentAttempt()) return false;
      return restoreVersion(version);
    },
  });
  if (!currentAttempt()) return;
  await writeFileAtomic(UPDATE_OUTCOME_PATH, JSON.stringify(outcome));
  rmSync(UPDATE_MARKER_PATH, { force: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) void main();
