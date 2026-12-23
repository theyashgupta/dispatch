import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { run } from "../exec/index.js";

/**
 * Return the absolute path or null without rejecting the promise.
 *
 * @remarks Pass the absolute Claude path to tmux because its server can have a different PATH.
 */
export async function resolveBinaryPath(bin: string): Promise<string | null> {
  try {
    const { stdout } = await run("which", [bin]);
    const resolved = stdout.trim();
    return resolved.length > 0 ? resolved : null;
  } catch {
    return null;
  }
}

const KNOWN_PREFIXES = [
  dirname(process.execPath),
  join(homedir(), ".local/bin"),
  ...(process.platform === "darwin"
    ? ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]
    : ["/usr/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"]),
];

/**
 * Find an executable on PATH, then in known install folders.
 *
 * @remarks A service can inherit a PATH that omits the CLI installed alongside Node.
 */
export async function resolveWithPrefixes(
  name: string,
  prefixes: readonly string[] = KNOWN_PREFIXES,
): Promise<string | null> {
  const onPath = await resolveBinaryPath(name);
  if (onPath != null) return resolve(onPath);
  for (const prefix of prefixes) {
    const candidate = resolve(prefix, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {}
  }
  return null;
}
