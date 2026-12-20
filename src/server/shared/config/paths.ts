import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CrossSessionInbound } from "../../../shared/types.js";
import { DISPATCH_DATA_DIR } from "../../store/data-dir.js";

export const DISPATCH_DIR = DISPATCH_DATA_DIR;

export const CLAUDE_HOME_DIR = path.join(os.homedir(), ".claude");

export const CLAUDE_HOME_JSON_PATH = path.join(os.homedir(), ".claude.json");

export const CLAUDE_ACCOUNTS_DIR = path.join(DISPATCH_DIR, "claude-accounts");

export const CLAUDE_ACCOUNTS_REGISTRY_PATH = path.join(
  CLAUDE_ACCOUNTS_DIR,
  "accounts.json",
);

export const CONFIG_PATH = path.join(DISPATCH_DIR, "config.json");

/** The VAPID keypair file. See docs/adr/instance-paths.md. */
export const VAPID_KEYS_PATH = path.join(DISPATCH_DIR, "push-vapid.json");

/** The dispatch-owned hook script claude invokes on Stop/UserPromptSubmit. See docs/adr/instance-paths.md. */
export const HOOK_SCRIPT_PATH = path.join(DISPATCH_DIR, "hook.sh");

export const QUESTION_HOOK_SCRIPT_PATH = path.join(
  DISPATCH_DIR,
  "question-hook.sh",
);

/** The static per-session settings layer. See docs/adr/instance-paths.md. */
export const HOOK_SETTINGS_PATH = path.join(DISPATCH_DIR, "hook-settings.json");

export function hookSettingsPath(value: CrossSessionInbound): string {
  return path.join(DISPATCH_DIR, `hook-settings-${value}.json`);
}

export const PTY_SHIM_PATH = path.join(DISPATCH_DIR, "pty-shim.py");

export const VAULT_RUN_PATH = path.join(DISPATCH_DIR, "vault-run");

export const VAULT_GUARD_PATH = path.join(DISPATCH_DIR, "vault-guard.mjs");
export const REPO_HOOK_PATH = path.join(DISPATCH_DIR, "repo-hook.mjs");

export const VAULT_DIR = path.join(DISPATCH_DIR, "vault");

export const VAULT_METADATA_PATH = path.join(VAULT_DIR, "vault.json");

export const VAULT_VALUES_PATH = path.join(VAULT_DIR, "values.env");

export const VAULT_PREVIOUS_PATH = path.join(VAULT_DIR, "previous.env");

export const VAULT_SCHEMA_PATH = path.join(VAULT_DIR, "schema.keys");

export const UPDATE_CACHE_PATH = path.join(DISPATCH_DIR, "update-check.json");

export const ENV_VAULT_SCHEMA_PATH = path.join(
  os.homedir(),
  ".claude",
  "env-vault",
  "schema.keys",
);

export const ENV_VAULT_VALUES_PATH = path.join(
  os.homedir(),
  ".claude",
  "env-vault",
  "values.env",
);

/**
 * The BUILT frontend bundle root, resolving to `<project-root>/dist/web` in BOTH dev and prod
 * (this module sits 4 directory levels below the project root in each layout: `src/server/services/
 * infra/` and `dist/server/services/infra/`). Deliberately distinct from `bootstrap/index.ts`'s
 * `webRoot` (`../../web`, 2 levels), which resolves to the SOURCE `src/web` in dev — usable for
 * Vite HMR passthrough of the board SPA, but not for serving the terminal client's built output,
 * which only exists post-`vite build`. Homed in `services/infra` (not `bootstrap`) so the terminal
 * route (`routes/`) can import it without crossing the routes→bootstrap boundary.
 * @see docs/ARCHITECTURE.md#terminal-ttyd
 */
export const WEB_DIST_DIR = fileURLToPath(
  new URL("../../../../dist/web", import.meta.url),
);

export const SERVICE_LABEL = "com.dispatch.app";

/** The per-user LaunchAgent plist path. See docs/adr/instance-paths.md. */
export const SERVICE_PLIST_PATH = path.join(
  os.homedir(),
  "Library",
  "LaunchAgents",
  `${SERVICE_LABEL}.plist`,
);

/** The logs are diagnostic history. See docs/adr/instance-paths.md. */
export const SERVICE_LOG_PATH = path.join(DISPATCH_DIR, "service.log");
export const SERVICE_ERR_LOG_PATH = path.join(DISPATCH_DIR, "service.err.log");

export const ATTACHMENTS_DIR = path.join(DISPATCH_DIR, "attachments");

export const MEETINGS_DIR = path.join(DISPATCH_DIR, "meetings");

export function attachmentsDir(cardId: string): string {
  return path.join(ATTACHMENTS_DIR, cardId);
}

export const UPDATE_OUTCOME_PATH = path.join(
  DISPATCH_DIR,
  "update-outcome.json",
);
export const UPDATE_MARKER_PATH = path.join(DISPATCH_DIR, "update-marker.json");
