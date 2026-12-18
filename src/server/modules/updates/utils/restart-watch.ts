import { readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";
import type { UpdateOutcome } from "../../../../shared/types.js";
import {
  UPDATE_MARKER_PATH,
  UPDATE_OUTCOME_PATH,
} from "../../../shared/config/index.js";
import { run, sleep } from "../../../shared/exec/index.js";

export const BOOT_WINDOW_MS = 120_000;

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
      timeout: 300000,
    });
    return true;
  } catch {
    return false;
  }
}

/** Wait for the old server to exit before starting the deadline for a confirmed boot. */
export async function watchRestart(ports: {
  from: string;
  to: string;
  requested?: string;
  replacementPid(): number | undefined;
  terminate(pid: number): void;
  alive(): boolean;
  booted(): boolean;
  sleep(ms: number): Promise<void>;
  now(): number;
  install(version: string): Promise<boolean>;
}): Promise<UpdateOutcome> {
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
          pid !== process.pid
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
