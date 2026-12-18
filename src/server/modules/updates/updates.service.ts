import { compareVersions } from "../../../shared/server-version.js";
import { existsSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";
import type { UpdateMode, UpdateOutcome } from "../../../shared/types.js";
import {
  checkForUpdate,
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
import { readMarker, restoreVersion } from "./utils/index.js";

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

export const updateTools = {
  settings,
  status: () => checkForUpdate({ liveCheck: false }),
  install: () => runUpdate({ interactive: false }),
  now: () => new Date().toISOString(),
  spawn: spawnDetachedWorker,
  restore: restoreVersion,
  ...initialActivity,
};

let installing = false;
let checking = false;
let admissions = 0;
let pendingTurns = 0;

/** Report whether a server install currently blocks new turns. */
export function updateInstalling(): boolean {
  return installing;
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
export async function withTurnAdmission<T>(send: () => Promise<T>): Promise<T> {
  admitTurn();
  pendingTurns++;
  try {
    return await send();
  } finally {
    pendingTurns--;
  }
}

/** Require idle sessions and no pending sends, launches or active reviews. */
export async function isIdle(): Promise<boolean> {
  if (pendingTurns || updateTools.active()) return false;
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
  if (installing || checking || readMarker()) return false;
  checking = true;
  const before = admissions;
  try {
    installing =
      (await isIdle()) && before === admissions && !updateTools.active();
    return installing;
  } finally {
    checking = false;
  }
}

/** Apply the same idle check and turn hold to installs requested from the board. */
export async function manualUpdate() {
  if (!(await acquireInstall())) throw new ConflictError("update-busy");
  try {
    return await updateTools.install();
  } finally {
    installing = false;
  }
}

function eligible(): boolean {
  const { updateMode, installMode, hasService } = updateTools.settings();
  return updateMode === "idle" && installMode === "global" && hasService;
}

/** Install an eligible release once and hand restart verification to the detached watcher. */
export async function autoUpdateTick(): Promise<void> {
  if (installing || checking || !eligible()) return;
  const {
    current: from,
    latest,
    updateAvailable,
    installMode,
  } = await updateTools.status();
  if (!updateAvailable || !latest || installMode !== "global") return;
  const last = readOutcome();
  if (last?.ok === false && last.to === latest) return;
  if (!(await acquireInstall())) return;
  let to = latest;
  let replaced = false;
  try {
    if (!eligible()) return;
    const installed = await updateTools.install();
    if (!installed.ok || compareVersions(installed.version, from) <= 0)
      throw new Error("install-failed");
    to = installed.version;
    replaced = true;
    await writeFileAtomic(
      UPDATE_MARKER_PATH,
      JSON.stringify({ from, to, startedAt: updateTools.now() }),
    );
    const file = import.meta.url.endsWith(".ts")
      ? "./utils/restart-watch.ts"
      : "./utils/restart-watch.js";
    await updateTools.spawn(fileURLToPath(new URL(file, import.meta.url)), [
      String(process.pid),
    ]);
    await updateTools.exit();
  } catch {
    rmSync(UPDATE_MARKER_PATH, { force: true });
    const restored = replaced && (await updateTools.restore(from));
    const outcome: UpdateOutcome = {
      ok: false,
      from,
      to,
      error: replaced ? "start-failed" : "install-failed",
      at: updateTools.now(),
      ...(restored ? { rolledBackTo: from } : {}),
    };
    await writeFileAtomic(UPDATE_OUTCOME_PATH, JSON.stringify(outcome));
  } finally {
    installing = false;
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
