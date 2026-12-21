import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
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

const KNOWN_PREFIXES: Record<"darwin" | "linux", string[]> = {
  darwin: ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"],
  linux: [
    "/usr/bin",
    "/usr/local/bin",
    "/home/linuxbrew/.linuxbrew/bin",
    join(homedir(), ".local/bin"),
  ],
};

/**
 * Resolve `name` first on the live PATH, then against known absolute install prefixes.
 *
 * @remarks The process inherits PATH at startup, so `which` can miss a new Homebrew install.
 * Check known folders only after installation to keep {@link resolveBinaryPath} limited
 * to PATH when a session starts.
 */
export async function resolveWithPrefixes(
  name: string,
): Promise<string | null> {
  const onPath = await resolveBinaryPath(name);
  if (onPath != null) return onPath;
  const platform = process.platform === "darwin" ? "darwin" : "linux";
  for (const prefix of KNOWN_PREFIXES[platform]) {
    const candidate = join(prefix, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}
