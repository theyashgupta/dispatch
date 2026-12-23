import { run, runDetached } from "../exec/index.js";
import { resolveWithPrefixes } from "../binary/index.js";

export interface ClaudeIdentity {
  loggedIn: boolean | null;
  email: string;
  orgId: string;
  orgName: string;
  subscriptionType: string;
}

const CLI_TIMEOUT_MS = 20_000;

export async function renewClaudeLogin(
  configDir?: string,
  onStart?: (pid: number) => void,
): Promise<void> {
  try {
    const env = { ...process.env };
    if (configDir === undefined) delete env.CLAUDE_CONFIG_DIR;
    else env.CLAUDE_CONFIG_DIR = configDir;
    await runDetached(
      await claudeBinaryPath(),
      [
        "-p",
        "/usage",
        "--output-format",
        "json",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--settings",
        '{"disableAllHooks":true}',
      ],
      "/",
      env,
      onStart,
    );
  } catch {}
}

/**
 * Return the absolute path to Claude or the bare name `claude` if missing.
 *
 * @remarks The bare name lets the spawn error identify the missing CLI.
 */
export async function claudeBinaryPath(
  prefixes?: readonly string[],
): Promise<string> {
  return (await resolveWithPrefixes("claude", prefixes)) ?? "claude";
}

/**
 * Ask the Claude CLI who is signed in for a config dir (the home login when `configDir` is omitted).
 *
 * @remarks Only an explicit false confirms logout. A missing CLI cannot establish login state.
 */
export async function readClaudeIdentity(
  configDir?: string,
  prefixes?: readonly string[],
): Promise<ClaudeIdentity> {
  const unknownIdentity: ClaudeIdentity = {
    loggedIn: null,
    email: "",
    orgId: "",
    orgName: "",
    subscriptionType: "",
  };
  try {
    const { stdout } = await run(
      await claudeBinaryPath(prefixes),
      ["auth", "status", "--json"],
      {
        timeout: 90_000,
        env: { CLAUDE_CONFIG_DIR: configDir },
      },
    );
    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    const str = (key: string): string => {
      const value = parsed[key];
      return typeof value === "string" ? value : "";
    };
    return {
      loggedIn: typeof parsed.loggedIn === "boolean" ? parsed.loggedIn : null,
      email: str("email"),
      orgId: str("orgId"),
      orgName: str("orgName"),
      subscriptionType: str("subscriptionType"),
    };
  } catch (error) {
    const failure = error as { stdout?: string; killed?: boolean };
    if (!failure?.killed && failure?.stdout) {
      try {
        const status = JSON.parse(failure.stdout) as { loggedIn?: unknown };
        if (status.loggedIn === false)
          return { ...unknownIdentity, loggedIn: false };
      } catch {}
    }
    return unknownIdentity;
  }
}

/**
 * Sign a config dir out so Claude Code deletes its own keychain item.
 *
 * @remarks A missing CLI or an already signed-out dir must never block the caller.
 */
export async function logoutClaudeConfigDir(
  configDir: string,
  current: () => boolean = () => true,
): Promise<void> {
  const binary = await claudeBinaryPath();
  if (!current()) return;
  await run(binary, ["auth", "logout"], {
    timeout: CLI_TIMEOUT_MS,
    env: { CLAUDE_CONFIG_DIR: configDir },
  }).catch(() => undefined);
}
