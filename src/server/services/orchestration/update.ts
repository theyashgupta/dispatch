import { compareVersions } from "../../../shared/server-version.js";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import writeFileAtomic from "write-file-atomic";
import type {
  Config,
  UpdateRunResult,
  UpdateStatus,
} from "../../../shared/types.js";
import { run, runInherit } from "../../shared/exec/index.js";
import {
  DISPATCH_DIR,
  UPDATE_CACHE_PATH,
  readOutcome,
} from "../../shared/config/index.js";

const REGISTRY_URL =
  "https://registry.npmjs.org/@theyashgupta%2fdispatch/latest";

const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface UpdateCache {
  checkedFrom: string;
  lastCheckedAt: string;
  latestSummary: string | null;
  latestSeen: string;
}

/**
 * Read the package version from the nearest ancestor package.json, mirroring cli.ts
 * `readVersion()`'s walk-up so this service resolves in both `dist/` and `src/`.
 */
function readPackageVersion(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = JSON.parse(
        readFileSync(join(dir, "package.json"), "utf8"),
      ) as { name?: string; version?: string };
      if (pkg.name) return pkg.version ?? "0.0.0";
    } catch {}
    dir = dirname(dir);
  }
  return "0.0.0";
}

/**
 * Detect whether this running copy of dispatch was installed globally, via npx, or from a local
 * checkout, from the module's OWN resolved path.
 * @remarks Uses `fileURLToPath(import.meta.url)`, never `process.argv[1]` — the latter reflects the
 * unresolved npm bin symlink, not the real on-disk location. Checks are substring (`.includes()`),
 * never a prefix check: an nvm global root (e.g. `~/.nvm/versions/node/vX/lib/node_modules`) is not
 * filesystem-root-anchored, so a prefix check would misclassify every nvm user as "local".
 */
export function detectInstallMode(): "global" | "npx" | "local" {
  const entry = fileURLToPath(import.meta.url);
  if (entry.includes(`${sep}_npx${sep}`)) return "npx";
  if (entry.includes(`${sep}lib${sep}node_modules${sep}`)) return "global";
  return "local";
}

/**
 * Whether this copy runs from a DURABLE global package root: npm/nvm/volta's `lib/node_modules`,
 * pnpm's global store or yarn's global folder.
 * @remarks The boot plist heal is the only consumer, and it must never point the LaunchAgent at a
 * directory the user can delete without uninstalling dispatch. A bare `node_modules/@theyashgupta/
 * dispatch/` test admitted a project-local devDependency and every `npx`/`dlx` temp copy, so only
 * roots a global prefix has are accepted and the prunable layouts are excluded by name.
 * {@link detectInstallMode}'s `"global"` stays npm-prefix shaped because the updater's `npm i -g`
 * is npm-specific.
 */
export function isPackagedInstall(): boolean {
  const entry = fileURLToPath(import.meta.url);
  if (
    !entry.includes(`${sep}node_modules${sep}@theyashgupta${sep}dispatch${sep}`)
  )
    return false;
  if (entry.startsWith(join(process.cwd(), "node_modules") + sep)) return false;
  const prunable = [`${sep}_npx${sep}`, `${sep}dlx${sep}`, `${sep}dlx-`];
  if (prunable.some((p) => entry.includes(p))) return false;
  const globalRoots = [
    `${sep}lib${sep}node_modules${sep}`,
    `${sep}pnpm${sep}global${sep}`,
    `${sep}yarn${sep}global${sep}`,
  ];
  return globalRoots.some((root) => entry.includes(root));
}

/**
 * Fetch the registry's current `latest` version. Every failure — offline, timeout, non-2xx,
 * non-JSON — degrades identically to `null`; this function never throws.
 */
async function fetchLatestVersion(): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(REGISTRY_URL, { signal: controller.signal });
    if (!res.ok) return null;
    const body = (await res.json()) as { version?: string };
    return typeof body.version === "string" ? body.version : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

const runningVersion = readPackageVersion();

/** Return the version loaded at startup even if an install replaces the package on disk. */
export function readCurrentVersion(): string {
  return runningVersion;
}

async function releaseName(version: string): Promise<string | null> {
  try {
    const response = await fetch(
      `https://api.github.com/repos/theyashgupta/dispatch/releases/tags/v${encodeURIComponent(version)}`,
      { signal: AbortSignal.timeout(4000) },
    );
    if (!response.ok) return null;
    const { name } = (await response.json()) as { name?: unknown };
    return typeof name === "string" ? name.trim() || null : null;
  } catch {
    return null;
  }
}

/** Read the update-check cache. A corrupt or missing file is not an error — just re-check. */
function readCache(): UpdateCache | null {
  try {
    const raw = readFileSync(UPDATE_CACHE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<UpdateCache>;
    if (
      typeof parsed.checkedFrom !== "string" ||
      typeof parsed.lastCheckedAt !== "string" ||
      typeof parsed.latestSeen !== "string" ||
      !parsed.latestSeen
    )
      return null;
    return {
      checkedFrom: parsed.checkedFrom,
      lastCheckedAt: parsed.lastCheckedAt,
      latestSummary:
        typeof parsed.latestSummary === "string" ? parsed.latestSummary : null,
      latestSeen: parsed.latestSeen,
    };
  } catch {
    return null;
  }
}

let cacheGeneration = 0;

/**
 * Discard the old registry result after a confirmed install.
 * @remarks Checks already waiting on the registry or release notes must not recreate the old entry.
 */
export function clearUpdateCache(): void {
  cacheGeneration++;
  try {
    rmSync(UPDATE_CACHE_PATH, { force: true });
  } catch {}
}

/** Commit a single small snapshot without yielding between the generation check and rename. */
function writeCache(cache: UpdateCache): void {
  try {
    mkdirSync(DISPATCH_DIR, { recursive: true });
    writeFileAtomic.sync(UPDATE_CACHE_PATH, JSON.stringify(cache));
  } catch {}
}

function isCacheFresh(cache: UpdateCache, maxAgeMs: number): boolean {
  const age = Date.now() - Date.parse(cache.lastCheckedAt);
  const current = readCurrentVersion();
  return (
    age >= 0 &&
    age < maxAgeMs &&
    cache.checkedFrom === current &&
    compareVersions(cache.latestSeen, current) >= 0
  );
}

/**
 * Read the registry version and matching release details for the running build.
 * @remarks The banner and boot loop reuse a result for up to a day. A live request
 * bypasses the cache but can fall back to it if it remains fresh after a failed fetch.
 */
export async function checkForUpdate(opts: {
  liveCheck: boolean;
  maxAgeMs?: number;
}): Promise<UpdateStatus> {
  const current = readCurrentVersion();
  const installMode = detectInstallMode();
  const maxAgeMs = Math.min(
    opts.maxAgeMs ?? CHECK_INTERVAL_MS,
    CHECK_INTERVAL_MS,
  );
  const generation = cacheGeneration;
  let cache = readCache();
  if (cache && !isCacheFresh(cache, maxAgeMs)) cache = null;
  if (opts.liveCheck || !cache) {
    const fetched = await fetchLatestVersion();
    const summary = fetched ? await releaseName(fetched) : null;
    if (generation !== cacheGeneration) {
      cache = null;
    } else if (fetched) {
      cache = {
        checkedFrom: current,
        latestSummary: summary,
        lastCheckedAt: new Date().toISOString(),
        latestSeen: fetched,
      };
      writeCache(cache);
    } else if (cache && !isCacheFresh(cache, maxAgeMs)) {
      cache = null;
    }
  }

  const latest = cache?.latestSeen ?? null;
  const updateAvailable =
    latest != null && compareVersions(current, latest) < 0;
  return {
    updateAvailable,
    current,
    latest,
    installMode,
    summary: cache?.latestSummary ?? null,
    notesUrl: latest
      ? `https://github.com/theyashgupta/dispatch/releases/tag/v${encodeURIComponent(latest)}`
      : null,
    lastAuto: readOutcome(),
  };
}

/**
 * Confirm the post-update version by asking npm directly (`npm root -g`), never by re-reading the
 * running process's own resolved path.
 * @remarks The running process's module graph is fixed at start — re-deriving a path from
 * `import.meta.url` after `npm i -g` mutates files on disk would still resolve relative to the OLD
 * install location. Asking npm for its CURRENT global root and reading that package.json directly
 * sidesteps the entire stale-resolution class of bug.
 */
async function confirmInstalledVersion(): Promise<string | null> {
  try {
    const { stdout } = await run("npm", ["root", "-g"]);
    const root = stdout.trim();
    const pkgPath = join(root, "@theyashgupta", "dispatch", "package.json");
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
      version?: string;
    };
    return pkg.version ?? null;
  } catch {
    return null;
  }
}

let inFlight: Promise<UpdateRunResult> | null = null;

/**
 * Run the global-mode update. The argv is a 100% constant literal — never built from any input,
 * never `sudo`, never a shell string. `interactive` callers (a real TTY) stream via `spawn`
 * `stdio:"inherit"`; non-interactive callers (the web route) capture via `shared/exec/exec.ts` `run()`.
 * @remarks Serializes on a module-level in-flight promise so two concurrent callers (a second
 * browser tab, a reload mid-update, a direct loopback `curl`) never launch parallel `npm i -g`
 * installs of the same package — the second caller just awaits the first's result.
 */
export function runUpdate(opts: {
  interactive: boolean;
}): Promise<UpdateRunResult> {
  if (inFlight) return inFlight;
  inFlight = doRunUpdate(opts).finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Perform the actual global-mode update; wrapped by {@link runUpdate}'s in-flight guard. */
async function doRunUpdate(opts: {
  interactive: boolean;
}): Promise<UpdateRunResult> {
  const cmd = "npm";
  const args = ["i", "-g", "@theyashgupta/dispatch@latest"];
  let ok: boolean;
  if (opts.interactive) {
    ok = (await runInherit(cmd, args)) === 0;
  } else {
    try {
      await run(cmd, args, {
        timeout: 5 * 60_000,
        maxBuffer: 32 * 1024 * 1024,
      });
      ok = true;
    } catch {
      ok = false;
    }
  }
  if (!ok) {
    return { ok: false, command: "npm i -g @theyashgupta/dispatch@latest" };
  }
  const version = await confirmInstalledVersion();
  if (version == null) {
    return { ok: false, command: "npm i -g @theyashgupta/dispatch@latest" };
  }
  return { ok: true, version };
}

/**
 * Start the 24h self-rescheduling update-check loop. Runs one non-live check immediately (reusing
 * the cache when fresh), logs a single line when an update is available, then re-arms in 24h
 * regardless of success or failure. Fire-and-forget and non-blocking — never delays boot, never
 * holds the process open (`.unref()`).
 */
export function startUpdateCheckLoop(config: Config): void {
  void checkForUpdate({ liveCheck: false }).then((status) => {
    if (status.updateAvailable) {
      const command =
        status.installMode === "global"
          ? "npm i -g @theyashgupta/dispatch@latest"
          : status.installMode === "npx"
            ? "npx @theyashgupta/dispatch@latest"
            : "pull the latest changes (dev checkout)";
      console.log(
        `[update] dispatch ${status.latest} is available (current: ${status.current}), ${command}`,
      );
    }
  });
  const timer = setTimeout(
    () => startUpdateCheckLoop(config),
    CHECK_INTERVAL_MS,
  );
  timer.unref?.();
}
