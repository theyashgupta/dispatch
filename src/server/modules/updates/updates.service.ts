import { compareVersions } from "../../../shared/server-version.js";
import { existsSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";
import type { UpdateMode, UpdateOutcome } from "../../../shared/types.js";
import {
  checkForUpdate,
  clearUpdateCache,
  detectInstallMode,
  readCurrentVersion,
  runUpdate,
} from "../../services/orchestration/update.js";
import {
  getUpdateMode,
  patchConfig,
  readOutcome,
  SERVICE_PLIST_PATH,
  UPDATE_MARKER_PATH,
  UPDATE_OUTCOME_PATH,
} from "../../shared/config/index.js";
import { ConflictError } from "../../shared/errors/index.js";
import { spawnDetachedWorker } from "../../shared/exec/index.js";
import { MARKER_EXPIRY_MS, readMarker, restoreVersion } from "./utils/index.js";

export { readOutcome };

/** Return the update preference and the installation details used to enable idle updates. */
export function settings() {
  return {
    updateMode: getUpdateMode(),
    installMode: detectInstallMode(),
    hasService: existsSync(SERVICE_PLIST_PATH),
  };
}

/** Persist a validated preference and return the live settings. */
export function saveSettings(updateMode: UpdateMode) {
  patchConfig({ updateMode });
  return settings();
}

interface Activity {
  sessions(): Promise<{ turn: string }[]>;
  reviews(): Promise<{ runs: { status: string }[] }[]>;
  active(): boolean;
  exit(): Promise<void>;
}

const unavailable = (): never => {
  throw new Error("update-not-ready");
};

const initialActivity: Activity = {
  sessions: unavailable,
  reviews: unavailable,
  active: unavailable,
  exit: unavailable,
};

/**
 * Refresh the idle install target hourly.
 * @remarks Sharing an hour of registry results keeps five-minute ticks from polling npm
 * on every pass while discovering new releases sooner than the daily banner check.
 */
function idleUpdateStatus() {
  return checkForUpdate({ liveCheck: false, maxAgeMs: 60 * 60 * 1000 });
}

export const updateTools = {
  settings,
  status: idleUpdateStatus,
  install: () => runUpdate({ interactive: false }),
  now: () => new Date().toISOString(),
  spawn: spawnDetachedWorker,
  restore: restoreVersion,
  ...initialActivity,
};

let installState: "checking" | "manual" | "automatic" | undefined;
let admissions = 0;
let pendingTurns = 0;
let staged: { from: string; to: string; requested: string } | undefined;
const waiting = new Set<() => void>();

/** A queued operation invalidates both idle samples and must run before a restart. */
export function backgroundTurn(): Promise<void> | undefined {
  admissions++;
  if (!updateInstalling()) return;
  return new Promise((resolve) => waiting.add(resolve));
}

function releaseInstall() {
  installState = undefined;
  for (const resume of waiting) resume();
  waiting.clear();
}

function markerActive() {
  const marker = readMarker();
  if (!marker) return false;
  const heartbeatAt = statSync(UPDATE_MARKER_PATH, {
    throwIfNoEntry: false,
  })?.mtimeMs;
  if (heartbeatAt === undefined) return false;
  const lastActivity = Math.max(Date.parse(marker.startedAt) || 0, heartbeatAt);
  if (Date.parse(updateTools.now()) - lastActivity <= MARKER_EXPIRY_MS)
    return true;
  rmSync(UPDATE_MARKER_PATH, { force: true });
  return false;
}

/** Report whether a server install currently blocks new turns. */
export function updateInstalling(): boolean {
  return installState === "automatic";
}

/**
 * Invalidate an idle sample if a new turn arrives while panes are being read.
 */
export function admitTurn(): void {
  if (updateInstalling())
    throw new ConflictError("update-installing", {
      message: "Dispatch is installing an update. Send again in a minute.",
    });
  admissions++;
}

/**
 * Reserve a send while its record and attachments are prepared.
 * @remarks A new chat stores a failed first message, so the hold must come before creating the row.
 */
export async function withTurnAdmission<T>(
  send: () => Promise<T>,
  background = false,
): Promise<T> {
  if (background) {
    const wait = backgroundTurn();
    if (wait) await wait;
  } else admitTurn();
  pendingTurns++;
  try {
    return await send();
  } finally {
    pendingTurns--;
  }
}

/** Require idle sessions and no pending sends, launches or active reviews. */
export async function isIdle(): Promise<boolean> {
  if (waiting.size || pendingTurns || updateTools.active()) return false;
  const [sessions, reviews] = await Promise.all([
    updateTools.sessions(),
    updateTools.reviews(),
  ]);
  return (
    sessions.every((s) => s.turn === "idle") &&
    reviews.every((r) =>
      r.runs.every(
        (run) => run.status !== "starting" && run.status !== "running",
      ),
    )
  );
}

async function acquireInstall(): Promise<boolean> {
  if (installState || markerActive()) return false;
  installState = "checking";
  const before = admissions;
  try {
    if (!(await isIdle()) || before !== admissions || updateTools.active())
      return false;
    installState = "automatic";
    return true;
  } finally {
    if (installState === "checking") installState = undefined;
  }
}

async function installLatest() {
  const result = await updateTools.install();
  if (result.ok) clearUpdateCache();
  return result;
}

/** Manual installs replace files without stopping any running sessions. */
export async function manualUpdate() {
  if (installState || markerActive()) throw new ConflictError("update-busy");
  installState = "manual";
  try {
    const result = await installLatest();
    if (result.ok) staged = undefined;
    return result;
  } finally {
    installState = undefined;
  }
}

function eligible(): boolean {
  const { updateMode, installMode, hasService } = updateTools.settings();
  return updateMode === "idle" && installMode === "global" && hasService;
}

/** Install an eligible release once and hand restart verification to the detached watcher. */
export async function autoUpdateTick(): Promise<void> {
  if (installState || !eligible()) return;
  const {
    current: from,
    latest,
    updateAvailable,
    installMode,
  } = await updateTools.status();
  if (!updateAvailable || !latest || installMode !== "global") return;
  const last = readOutcome();
  if (last?.ok === false && (last.to === latest || last.requested === latest))
    return;
  if (!(await acquireInstall())) return;
  let to = latest;
  let replaced = false;
  try {
    if (!eligible()) return;
    const installed =
      staged?.from === from &&
      (staged.requested === latest || staged.to === latest)
        ? { ok: true as const, version: staged.to }
        : await installLatest();
    if (!installed.ok || compareVersions(installed.version, from) <= 0)
      throw new Error("install-failed");
    to = installed.version;
    replaced = true;
    staged = { from, to, requested: latest };
    if (waiting.size) return;
    await writeFileAtomic(
      UPDATE_MARKER_PATH,
      JSON.stringify({ ...staged, startedAt: updateTools.now() }),
    );
    const file = import.meta.url.endsWith(".ts")
      ? "./utils/restart-watch.ts"
      : "./utils/restart-watch.js";
    await updateTools.spawn(fileURLToPath(new URL(file, import.meta.url)), [
      String(process.pid),
    ]);
    if (
      !(await isIdle().catch(() => false)) ||
      waiting.size ||
      pendingTurns ||
      updateTools.active() ||
      !eligible()
    ) {
      rmSync(UPDATE_MARKER_PATH, { force: true });
      return;
    }
    staged = undefined;
    await updateTools.exit();
  } catch {
    rmSync(UPDATE_MARKER_PATH, { force: true });
    staged = undefined;
    const restored = replaced && (await updateTools.restore(from));
    const outcome: UpdateOutcome = {
      ok: false,
      from,
      to,
      requested: latest,
      error: replaced ? "start-failed" : "install-failed",
      at: updateTools.now(),
      ...(restored ? { rolledBackTo: from } : {}),
    };
    await writeFileAtomic(UPDATE_OUTCOME_PATH, JSON.stringify(outcome));
  } finally {
    releaseInstall();
  }
}

/** Publish the replacement pid before preflight can hang. */
export function markStarting(): void {
  const marker = readMarker();
  if (
    marker &&
    marker.pid !== process.pid &&
    !marker.bootedAt &&
    marker.to === readCurrentVersion()
  ) {
    writeFileAtomic.sync(
      UPDATE_MARKER_PATH,
      JSON.stringify({ ...marker, pid: process.pid }),
    );
  }
}

/** Confirm startup only when the listening server runs the expected release. */
export function markBooted(): void {
  const marker = readMarker();
  if (marker && marker.to === readCurrentVersion() && !marker.bootedAt) {
    writeFileAtomic.sync(
      UPDATE_MARKER_PATH,
      JSON.stringify({ ...marker, bootedAt: updateTools.now() }),
    );
  }
}

/** Connect the activity checks and schedule updates without keeping the server alive. */
export function startAutoUpdate(activity: Activity): void {
  Object.assign(updateTools, activity);
  setInterval(() => {
    void autoUpdateTick().catch(() =>
      console.warn("[update] Update check failed."),
    );
  }, 300000).unref();
}
