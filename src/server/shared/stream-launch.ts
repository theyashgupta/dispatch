import { preSeedTrust } from "../adapters/claude-trust.js";
import { writeLoopSettings } from "../services/infra/hook-settings.js";
import type { LaunchAccount } from "../services/orchestration/claude-accounts.js";

export const STREAM_ARGS = [
  "-p",
  "--input-format",
  "stream-json",
  "--output-format",
  "stream-json",
  "--verbose",
  "--include-partial-messages",
  "--permission-prompt-tool",
  "stdio",
];

const SERVER_ONLY_ENV =
  /^(NODE_ENV|TMUX|TMUX_PANE|CLAUDECODE|CLAUDE_CODE_ENTRYPOINT|CLAUDE_CONFIG_DIR|DISPATCH_.*)$/;

/**
 * The whole env of a stream child: the server env minus its own variables, plus the launch env.
 *
 * @remarks `PATH` stays the server's, which the service install captured from the user's shell.
 */
export function streamChildEnv(
  launchEnv: Record<string, string>,
): Record<string, string> {
  const base = Object.fromEntries(
    Object.entries(process.env).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined && !SERVER_ONLY_ENV.test(entry[0]),
    ),
  );
  return { ...base, ...launchEnv };
}

/** Seed trust and the loop settings into a Dispatch-owned account dir, as the tmux launch does. */
export async function prepareAccountDir(
  account: LaunchAccount,
  cwd: string,
): Promise<void> {
  if (account.external === true) return;
  await preSeedTrust(cwd, account.configDir);
  await writeLoopSettings(account.configDir);
}
