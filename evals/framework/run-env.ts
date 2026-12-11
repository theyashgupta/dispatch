import fs from "node:fs";

const MODEL_ID_RE = /^claude-[a-z0-9-]+$/;
const PARENT_SESSION_VARS = [
  "CLAUDE_PROJECT_DIR",
  "CLAUDECODE",
  "CLAUDE_CODE_CHILD_SESSION",
  "CLAUDE_CODE_CHILD_NOTES_DIR",
  "CLAUDE_CODE_ENTRYPOINT",
  "CLAUDE_CODE_SESSION_ID",
  "CLAUDE_CODE_MESSAGING_SOCKET",
  "CLAUDE_CODE_MESSAGING_TOKEN",
  "CLAUDE_PID",
  "CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS",
  "CLAUDE_CODE_SESSION_ATTENDED",
];

/**
 * Prepare the env of a model run in place, or return the reason the run must not start.
 *
 * @remarks Outside the server the managed account env is empty, so the run needs an explicit
 * choice of config: `CLAUDE_CONFIG_DIR`, or `defaultConfig` for the default account. The default
 * account removes `CLAUDE_CONFIG_DIR`, because the card sessions run on it with that variable
 * not set.
 */
export function prepareRunEnv(
  env: NodeJS.ProcessEnv,
  options: { model: string; defaultConfig: boolean },
): string | undefined {
  if (!MODEL_ID_RE.test(options.model)) {
    return "--model must be a full claude model id";
  }
  if (options.defaultConfig) {
    delete env.CLAUDE_CONFIG_DIR;
  } else {
    const dir = env.CLAUDE_CONFIG_DIR ?? "";
    if (dir === "" || !fs.existsSync(dir)) {
      return "set CLAUDE_CONFIG_DIR to an existing config folder, or give --default-config";
    }
  }
  for (const name of PARENT_SESSION_VARS) delete env[name];
  env.ANTHROPIC_MODEL = options.model;
  return undefined;
}
