export interface TuiLaunchInput {
  claudePath: string;
  claudeArgs: string[];
  leadingArgs?: string[];
  settingsPath: string;
  hooks: { port: number; token: string; cardId: string } | null;
  configDir?: string;
}

export interface TuiLaunch {
  argv: string[];
  env: Record<string, string>;
}

/**
 * The one place a Claude REPL's argv and env are assembled for tmux, shared by the start saga and
 * the resume path. The hooks branch adds the settings layer and the hook variables; an added
 * account adds `CLAUDE_CONFIG_DIR`; Default adds nothing, so the home login is untouched.
 * @remarks Pure so the truth table (hooks on and off, Default and added account, resume args) is
 * asserted without tmux, and so the two launch sites cannot drift apart on which branch carries
 * the account variable.
 * @see docs/ARCHITECTURE.md#claude-accounts
 */
export function buildClaudeLaunch(input: TuiLaunchInput): TuiLaunch {
  const argv = [input.claudePath, ...(input.leadingArgs ?? [])];
  if (input.hooks) {
    argv.push("--settings", input.settingsPath);
  }
  argv.push(...input.claudeArgs);

  const env: Record<string, string> = {};
  if (input.hooks) {
    env.DISPATCH_HOOK_PORT = String(input.hooks.port);
    env.DISPATCH_HOOK_TOKEN = input.hooks.token;
    env.DISPATCH_CARD_ID = input.hooks.cardId;
  }
  if (input.configDir) {
    env.CLAUDE_CONFIG_DIR = input.configDir;
  }
  return { argv, env };
}

/** Require an explicit fallback so a missing id cannot reopen an unrelated session. */
export function claudeResumeArgs(
  nativeId: string | undefined,
  opts?: { continueLast: boolean },
): string[] {
  if (nativeId !== undefined) return ["--resume", nativeId];
  return opts?.continueLast ? ["--continue"] : [];
}

/**
 * Find the native message boundary of a transcript part.
 * @remarks Adapted from T3 Code ClaudeAdapter.
 */
export function messageCursor(id: string) {
  const uuid = /^([^:]+):[0-9]+(?::[0-9]+)?$/.exec(id)?.[1];
  return uuid === "entry" ? undefined : uuid;
}

/**
 * Resume at the last retained assistant message.
 * @remarks Adapted from T3 Code ClaudeAdapter.
 */
export function resumeAt(argv: string[], cursor: string) {
  const at = argv.indexOf("--resume");
  if (at < 0 || !argv[at + 1]) throw new Error("Missing session to resume.");
  return [
    ...argv.slice(0, at + 2),
    "--resume-session-at",
    cursor,
    ...argv.slice(at + 2),
  ];
}
