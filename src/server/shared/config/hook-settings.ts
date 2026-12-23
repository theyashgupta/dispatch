import fsp from "node:fs/promises";
import path from "node:path";
import { compareVersions } from "../../../shared/server-version.js";
import writeFileAtomic from "write-file-atomic";
import {
  CROSS_SESSION_INBOUND_VALUES,
  type CrossSessionInbound,
} from "../../../shared/types.js";
import {
  CLAUDE_HOME_DIR,
  HOOK_SCRIPT_PATH,
  HOOK_SETTINGS_PATH,
  QUESTION_HOOK_SCRIPT_PATH,
  VAULT_GUARD_PATH,
  VAULT_VALUES_PATH,
  hookSettingsPath,
} from "./paths.js";

export const PAUSE_TOOL_NAMES = new Set(["AskUserQuestion", "ExitPlanMode"]);

const LOOP_SETTINGS = { idleCompaction: false, promptSuggestionEnabled: false };

const QUESTION_WAIT_S = 12 * 60 * 60;
const QUESTION_STATUS =
  "Answer this question in the Dispatch chat, or select Answer in terminal there";

/**
 * Build the vault deny rule and the Bash vault guard that each Claude session of Dispatch gets.
 *
 * @remarks The deny rule covers the Read tool and the guard covers Bash. The rule keeps a double
 * leading slash, because `VAULT_VALUES_PATH` carries one and a single slash is a silent no-op on
 * the installed CLI.
 */
export function vaultGuardSettings() {
  return {
    permissions: { deny: [`Read(/${VAULT_VALUES_PATH})`] },
    bashGuard: {
      matcher: "Bash",
      hooks: [{ type: "command", command: VAULT_GUARD_PATH, timeout: 5 }],
    },
  };
}

/** The vault rules only. See docs/adr/board-secrets.md. */
export function vaultSettingsJson(): string {
  const vault = vaultGuardSettings();
  return JSON.stringify({
    permissions: vault.permissions,
    hooks: { PreToolUse: [vault.bashGuard] },
  });
}

/**
 * Build the `--settings` layer for one inbound value: status hooks, vault deny rule, Bash guard.
 *
 * @remarks The `PreToolUse` pause matcher derives from {@link PAUSE_TOOL_NAMES}, so the enter and
 * flip-back branches in hook-events cannot drift from it. The short observer moves the card while
 * a separate hook waits for an explicit answer to a permission or question. `SubagentStop` tells the card
 * status module that a background subagent ended, because the main session sends no event then.
 * The vault rules come from {@link vaultGuardSettings}. The question entry is separate, because the
 * status entry must answer in 5 s and prints nothing. A loop file sets `idleCompaction` and `promptSuggestionEnabled` to false, because a compaction
 * while idle froze loop sessions and a suggested `/ship` line sat unsent in a loop prompt box.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 * @see docs/ARCHITECTURE.md#security-threat-model
 */
export function hookSettingsJson(
  inbound: CrossSessionInbound,
  version: string | null = null,
): string {
  const hold = (statusMessage: string) => ({
    hooks: [
      {
        type: "command",
        command: QUESTION_HOOK_SCRIPT_PATH,
        timeout: QUESTION_WAIT_S,
        statusMessage,
      },
    ],
  });
  const entry = [
    { hooks: [{ type: "command", command: HOOK_SCRIPT_PATH, timeout: 5 }] },
  ];
  const vault = vaultGuardSettings();
  const settings = {
    permissions: vault.permissions,
    crossSessionInbound: inbound,
    hooks: {
      MessageDisplay:
        version !== null && compareVersions(version, "2.1.356") >= 0
          ? [{ hooks: [{ ...entry[0].hooks[0], async: true }] }]
          : undefined,
      SessionStart: entry,
      Stop: entry,
      StopFailure: entry,
      SubagentStop: entry,
      UserPromptSubmit: entry,
      PostToolUse: entry,
      PostToolUseFailure: entry,
      PermissionRequest: [
        ...entry,
        hold("Answer this request in the Dispatch chat, or in the terminal"),
      ],
      PreToolUse: [
        { matcher: [...PAUSE_TOOL_NAMES].join("|"), hooks: entry[0].hooks },
        {
          matcher: "AskUserQuestion",
          ...hold(QUESTION_STATUS),
        },
        vault.bashGuard,
      ],
    },
    ...LOOP_SETTINGS,
  };
  return JSON.stringify(settings, null, 2) + "\n";
}

/**
 * Write one settings file per inbound value, plus the default file holding the config value.
 *
 * @remarks A launch picks the file of its resolved value, so the default file only serves
 * callers that do not resolve one.
 */
export async function writeHookSettings(
  configValue: CrossSessionInbound,
  version: string | null,
): Promise<void> {
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    await writeFileAtomic(
      hookSettingsPath(value),
      hookSettingsJson(value, version),
      {
        mode: 0o644,
      },
    );
  }
  await writeFileAtomic(
    HOOK_SETTINGS_PATH,
    hookSettingsJson(configValue, version),
    {
      mode: 0o644,
    },
  );
}

/**
 * Merge the loop settings into the `settings.json` of a Claude config dir and keep its other keys.
 *
 * @remarks A session start calls it for the account dir it launches on, because a new account dir
 * did not get the boot write. An account dir links `settings.json` to the home file and
 * `write-file-atomic` follows the link, so the link stays. A file that does not parse as an object
 * stays as it is, and the function never throws, so a launch never fails on it.
 * @see docs/ARCHITECTURE.md#hooks-status-channel
 */
export async function writeLoopSettings(
  configDir = CLAUDE_HOME_DIR,
): Promise<void> {
  const file = path.join(configDir, "settings.json");
  let current: unknown = {};
  try {
    current = JSON.parse(await fsp.readFile(file, "utf8"));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") return;
  }
  if (typeof current !== "object" || current === null || Array.isArray(current))
    return;
  const settings = current as Record<string, unknown>;
  if (Object.entries(LOOP_SETTINGS).every(([k, v]) => settings[k] === v))
    return;
  await writeFileAtomic(
    file,
    JSON.stringify({ ...settings, ...LOOP_SETTINGS }, null, 2) + "\n",
  ).catch(() => undefined);
}
