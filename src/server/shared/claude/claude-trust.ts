import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";

/** Bounded retries when a concurrent writer overwrites our entry between our write and re-read. */
const MAX_SEED_ATTEMPTS = 5;

/**
 * In-process serialization lock: chains every preSeedTrust body so two starts in this process
 * cannot read-modify-write `~/.claude.json` concurrently. Errors are swallowed into the chain so
 * one failed seed can never wedge the next (mirrors boardStore's mutation queue discipline).
 */
let seedQueue: Promise<unknown> = Promise.resolve();
function withSeedLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = seedQueue.then(fn, fn);
  seedQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** The probe-verified seed for a brand-new project entry (02-RESEARCH § seed shape). */
function freshSeed(): Record<string, unknown> {
  return {
    allowedTools: [],
    mcpContextUris: [],
    mcpServers: {},
    enabledMcpjsonServers: [],
    disabledMcpjsonServers: [],
    hasTrustDialogAccepted: true,
    projectOnboardingSeenCount: 1,
    hasClaudeMdExternalIncludesApproved: false,
    hasClaudeMdExternalIncludesWarningShown: false,
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The `.claude.json` that Claude Code reads for an account config dir, else the home file. */
function claudeJsonOf(configDir?: string): string {
  return configDir
    ? path.join(configDir, ".claude.json")
    : path.join(os.homedir(), ".claude.json");
}

/**
 * True when `.claude.json` already has `hasTrustDialogAccepted: true` for `workspacePath`, the
 * same exact key that {@link preSeedTrust} writes. Never throws.
 *
 * @remarks A parent folder that is trusted does not count, so a miss asks the person one time
 * more than Claude Code would, and never trusts a folder silently.
 */
export async function hasAcceptedTrust(
  workspacePath: string,
  configDir?: string,
): Promise<boolean> {
  try {
    const parsed: unknown = JSON.parse(
      await fs.readFile(claudeJsonOf(configDir), "utf8"),
    );
    if (!isPlainObject(parsed) || !isPlainObject(parsed.projects)) return false;
    const entry = parsed.projects[workspacePath];
    return isPlainObject(entry) && entry.hasTrustDialogAccepted === true;
  } catch {
    return false;
  }
}

/**
 * Pre-seed `hasTrustDialogAccepted: true` for `workspacePath` (exact absolute path, no
 * trailing slash) in the `.claude.json` Claude Code will read: the one inside `configDir` for an
 * added account, else the home file. Returns true only if the write is verified by re-read;
 * returns false (without writing) on any read/parse failure. Never throws.
 */
export function preSeedTrust(
  workspacePath: string,
  configDir?: string,
): Promise<boolean> {
  const claudeJsonPath = claudeJsonOf(configDir);

  return withSeedLock(async () => {
    for (let attempt = 1; attempt <= MAX_SEED_ATTEMPTS; attempt++) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await fs.readFile(claudeJsonPath, "utf8"));
      } catch {
        return false;
      }
      if (!isPlainObject(parsed)) {
        return false;
      }

      const projects = isPlainObject(parsed.projects) ? parsed.projects : {};
      const existing = projects[workspacePath];
      const entry = isPlainObject(existing)
        ? { ...existing, hasTrustDialogAccepted: true }
        : freshSeed();
      const next = {
        ...parsed,
        projects: { ...projects, [workspacePath]: entry },
      };

      try {
        await writeFileAtomic(claudeJsonPath, JSON.stringify(next, null, 2), {
          mode: 0o600,
        });
      } catch {
        return false;
      }

      let verifyParsed: unknown;
      try {
        verifyParsed = JSON.parse(await fs.readFile(claudeJsonPath, "utf8"));
      } catch {
        return false;
      }
      if (isPlainObject(verifyParsed) && isPlainObject(verifyParsed.projects)) {
        const landed = verifyParsed.projects[workspacePath];
        if (isPlainObject(landed) && landed.hasTrustDialogAccepted === true) {
          return true;
        }
      }
    }
    return false;
  });
}
