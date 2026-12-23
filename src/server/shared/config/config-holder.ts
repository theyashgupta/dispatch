import fs from "node:fs";
import writeFileAtomic from "write-file-atomic";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  DEFAULT_CLAUDE_ACCOUNTS_SETTINGS,
  DEFAULT_CROSS_SESSION_INBOUND,
  type ClaudeAccountsSettings,
  type Config,
  type UpdateMode,
  type UpdateOutcome,
  type CrossSessionInbound,
  type ItemSourceId,
  type LinearStateMap,
  type SourceConfig,
  type SourceFilters,
  type StatusChannel,
  type TerminalAppearance,
  type UserProfile,
} from "../../../shared/types.js";
import {
  DEFAULT_USAGE_THRESHOLDS,
  type UsageThresholds,
} from "../../../shared/usage-thresholds.js";
import { writeHookSettings } from "./hook-settings.js";
import { CONFIG_PATH, UPDATE_OUTCOME_PATH } from "./paths.js";

let orchestrationConfig: Config | null = null;

/**
 * index.ts calls this with the loaded config.
 *
 * @remarks Right after loadConfig(), before listen().
 */
export function setOrchestrationConfig(config: Config): void {
  orchestrationConfig = config;
}

export function getOrchestrationConfig(): Config | null {
  return orchestrationConfig;
}

export function getCrossSessionInbound(): CrossSessionInbound {
  return (
    orchestrationConfig?.crossSessionInbound ?? DEFAULT_CROSS_SESSION_INBOUND
  );
}

export interface HooksRuntime {
  version?: string | null;
  capable: boolean;
  port: number;
  statusChannel: StatusChannel;
}

let hooksRuntime: HooksRuntime | null = null;

/**
 * Bootstrap calls this after the capability check, before any session can launch.
 *
 * @remarks The RESOLVED listen port that session env must carry so hook POSTs reach a non-default-port backend.
 */
export function setHooksRuntime(rt: HooksRuntime): void {
  hooksRuntime = rt;
}

export function getHooksRuntime(): HooksRuntime | null {
  return hooksRuntime;
}

/**
 * Rewrite one `sources.linear` field in config.json and mirror it onto the held config.
 *
 * @remarks The write is atomic at mode 0600 because the file holds the Linear key at rest. A
 * parse failure reports the byte position only. The parser message quotes the file, key included.
 */
function writeLinearField<K extends keyof SourceConfig>(
  field: K,
  value: SourceConfig[K],
): void {
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  let parsed: Record<string, unknown>;
  try {
    const p = JSON.parse(raw) as unknown;
    if (typeof p !== "object" || p === null || Array.isArray(p)) {
      throw new Error("not an object");
    }
    parsed = p as Record<string, unknown>;
  } catch (err) {
    const pos = /position (\d+)/.exec((err as Error).message)?.[1];
    throw new Error(
      `config at ${CONFIG_PATH} is not valid JSON${pos ? ` (near position ${pos})` : ""}`,
      { cause: err },
    );
  }

  const priorSources =
    typeof parsed.sources === "object" &&
    parsed.sources !== null &&
    !Array.isArray(parsed.sources)
      ? (parsed.sources as Record<string, unknown>)
      : {};
  const priorLinear =
    typeof priorSources.linear === "object" &&
    priorSources.linear !== null &&
    !Array.isArray(priorSources.linear)
      ? (priorSources.linear as Record<string, unknown>)
      : {};

  const next = {
    ...parsed,
    sources: { ...priorSources, linear: { ...priorLinear, [field]: value } },
  };

  writeFileAtomic.sync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(CONFIG_PATH, 0o600);

  const held = orchestrationConfig?.sources?.linear;
  if (held) held[field] = value;
}

export function updateSourceFilters(
  sourceId: string,
  filters: SourceFilters,
): void {
  if (sourceId !== "linear") {
    throw new Error(`unknown source: ${sourceId}`);
  }
  writeLinearField("filters", filters);
}

export function updateLinearStateMap(stateMap: LinearStateMap): void {
  writeLinearField("stateMap", stateMap);
}

/**
 * Persist the Linear API key so the next poll uses it.
 *
 * @remarks The setup route calls this only after a live Linear check passed, so a rejected key
 * never reaches disk.
 */
export function updateLinearApiKey(apiKey: string): void {
  writeLinearField("apiKey", apiKey);
  if (orchestrationConfig) orchestrationConfig.linearApiKey = apiKey;
}

/**
 * Remove the stored Linear key from `~/.dispatch/config.json` and from the held config.
 *
 * @remarks Deletes only `sources.linear.apiKey` and a legacy flat `linearApiKey`, carrying every
 * other key (the Linear filters included) forward verbatim at mode 0600. A file with no stored
 * key is left byte-identical, so a repeated disconnect writes nothing. The held config keeps its
 * typed empty state (`""`), which the registry reads as keyless on the next rebuild.
 */
export function clearLinearApiKey(): void {
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  let parsed: Record<string, unknown>;
  try {
    const p = JSON.parse(raw) as unknown;
    if (typeof p !== "object" || p === null || Array.isArray(p)) {
      throw new Error("not an object");
    }
    parsed = p as Record<string, unknown>;
  } catch (err) {
    const pos = /position (\d+)/.exec((err as Error).message)?.[1];
    throw new Error(
      `config at ${CONFIG_PATH} is not valid JSON${pos ? ` (near position ${pos})` : ""}`,
      { cause: err },
    );
  }

  const sources =
    typeof parsed.sources === "object" &&
    parsed.sources !== null &&
    !Array.isArray(parsed.sources)
      ? (parsed.sources as Record<string, unknown>)
      : {};
  const linear =
    typeof sources.linear === "object" &&
    sources.linear !== null &&
    !Array.isArray(sources.linear)
      ? (sources.linear as Record<string, unknown>)
      : null;

  if ((linear && "apiKey" in linear) || "linearApiKey" in parsed) {
    const next: Record<string, unknown> = { ...parsed };
    delete next.linearApiKey;
    if (linear) {
      const nextLinear = { ...linear };
      delete nextLinear.apiKey;
      next.sources = { ...sources, linear: nextLinear };
    }
    writeFileAtomic.sync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", {
      mode: 0o600,
    });
    fs.chmodSync(CONFIG_PATH, 0o600);
  }

  if (orchestrationConfig) {
    orchestrationConfig.linearApiKey = "";
    if (orchestrationConfig.sources?.linear) {
      orchestrationConfig.sources.linear.apiKey = "";
    }
  }
}

type SourceBlocks = NonNullable<Config["sources"]>;

/**
 * Patch one `sources.<id>` block in `~/.dispatch/config.json` and in the held config.
 *
 * @remarks Every other top-level key and every other source block, including the Linear key, is
 * carried forward verbatim. The write is atomic at mode 0600 like the other writers here.
 */
export function patchSourceConfig<K extends keyof SourceBlocks>(
  id: K,
  patch: Partial<NonNullable<SourceBlocks[K]>>,
): void {
  const parsed = readConfigObject();
  const priorSources =
    typeof parsed.sources === "object" &&
    parsed.sources !== null &&
    !Array.isArray(parsed.sources)
      ? (parsed.sources as Record<string, unknown>)
      : {};
  const prior = priorSources[id];
  const priorBlock =
    typeof prior === "object" && prior !== null && !Array.isArray(prior)
      ? (prior as Record<string, unknown>)
      : {};
  const next = {
    ...parsed,
    sources: { ...priorSources, [id]: { ...priorBlock, ...patch } },
  };
  writeFileAtomic.sync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(CONFIG_PATH, 0o600);
  if (orchestrationConfig) {
    const sources: SourceBlocks = orchestrationConfig.sources ?? {};
    sources[id] = { ...sources[id], ...patch };
    orchestrationConfig.sources = sources;
  }
}

/**
 * Read `~/.dispatch/config.json` as a JSON object.
 *
 * @remarks A parse failure reports the byte position only, never the parser message, which embeds a snippet of the file and so can carry the API key.
 */
function readConfigObject(): Record<string, unknown> {
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  let parsed: Record<string, unknown>;
  try {
    const p = JSON.parse(raw) as unknown;
    if (typeof p !== "object" || p === null || Array.isArray(p)) {
      throw new Error("not an object");
    }
    parsed = p as Record<string, unknown>;
  } catch (err) {
    const pos = /position (\d+)/.exec((err as Error).message)?.[1];
    throw new Error(
      `config at ${CONFIG_PATH} is not valid JSON${pos ? ` (near position ${pos})` : ""}`,
      { cause: err },
    );
  }
  return parsed;
}

export function patchConfig(patch: Partial<Config>): void {
  const next = { ...readConfigObject(), ...patch };

  writeFileAtomic.sync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(CONFIG_PATH, 0o600);

  if (orchestrationConfig) {
    Object.assign(orchestrationConfig, patch);
  }
}

/**
 * Persist the remembered kickoff-picker default and make it live immediately.
 *
 * @remarks Called only from `start-session.ts` after a start saga succeeds with an explicitly
 * chosen, already-validated playbook name, never from the route layer, so an unvalidated client
 * string can never reach disk.
 */
export function updateLastUsedPlaybook(name: string): void {
  patchConfig({ lastUsedPlaybook: name });
}

/**
 * Persist the sessions folder of the default board.
 *
 * @remarks The `PATCH /api/boards/LOCAL` service calls this only after it checked that the folder
 * exists. The next session start reads the held config, so no restart is needed.
 */
export function updateWorkspaceRoot(workspaceRoot: string): void {
  patchConfig({ workspaceRoot });
}

export function updateCleanupDelayDays(days: number): void {
  patchConfig({ cleanupDelayDays: days });
}

export function updateArchiveRetentionDays(days: number): void {
  patchConfig({ archiveRetentionDays: days });
}

export function updateClaudeArgs(args: string): void {
  patchConfig({ claudeArgs: args });
}

/**
 * Persist the default cross-session inbound value and rewrite the hook settings files.
 *
 * @remarks The next launch reads the in-memory config value that the patch updates, so no restart
 * is needed. The file rewrite keeps the default `hook-settings.json` in step with the config.
 */
export async function updateCrossSessionInbound(
  value: CrossSessionInbound,
): Promise<void> {
  patchConfig({ crossSessionInbound: value });
  await writeHookSettings(value, hooksRuntime?.version ?? null);
}

/**
 * Persist the terminal appearance.
 *
 * @remarks Called only from the validated `PUT /config/terminal` route. The whole object is
 * replaced, never merged, so a stale field can never survive a save.
 */
export function updateTerminalAppearance(appearance: TerminalAppearance): void {
  patchConfig({ terminal: appearance });
}

export function markOnboardingDone(): void {
  patchConfig({ onboardingDone: true });
}

/**
 * Persist the About you profile and make it live.
 *
 * @remarks Called only from the validated `PUT /config/profile` route. An empty profile is stored
 * as an absent key, because JSON serialization drops the undefined value.
 */
export function updateProfile(profile: UserProfile): void {
  patchConfig({
    profile: Object.keys(profile).length > 0 ? profile : undefined,
  });
}

export function getClaudeAccountsSettings(): ClaudeAccountsSettings {
  return {
    ...DEFAULT_CLAUDE_ACCOUNTS_SETTINGS,
    ...orchestrationConfig?.claudeAccounts,
  };
}

export function getUsageThresholds(): UsageThresholds {
  return orchestrationConfig?.usageThresholds ?? DEFAULT_USAGE_THRESHOLDS;
}

/**
 * Persist the usage thresholds under the `usageThresholds` key and make them live immediately.
 *
 * @remarks The caller validates the numbers with `validateUsageThresholds`.
 */
export function updateUsageThresholds(thresholds: UsageThresholds): void {
  patchConfig({ usageThresholds: thresholds });
}

/**
 * Persist chain settings under the `claudeAccounts` key and make them live immediately.
 *
 * @remarks The merge starts from the loaded block, which `loadConfig` already type filtered, so a
 * wrong-typed key on disk never becomes live. The caller validates the ranges.
 */
export function updateClaudeAccountsSettings(
  patch: Partial<ClaudeAccountsSettings>,
): void {
  if (Object.keys(patch).length === 0) return;
  patchConfig({
    claudeAccounts: { ...orchestrationConfig?.claudeAccounts, ...patch },
  });
}

/**
 * Persist the active Claude account id and make it live for the next session start.
 *
 * @remarks `default` is stored as an absent key so an un-migrated config and a reset-to-default
 * config are byte-identical. The caller has already checked the id exists in the registry. This
 * function never validates it.
 */
export function updateActiveClaudeAccountId(id: string): void {
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  let parsed: Record<string, unknown>;
  try {
    const p = JSON.parse(raw) as unknown;
    if (typeof p !== "object" || p === null || Array.isArray(p)) {
      throw new Error("not an object");
    }
    parsed = p as Record<string, unknown>;
  } catch (err) {
    const pos = /position (\d+)/.exec((err as Error).message)?.[1];
    throw new Error(
      `config at ${CONFIG_PATH} is not valid JSON${pos ? ` (near position ${pos})` : ""}`,
      { cause: err },
    );
  }

  const next = { ...parsed };
  delete next.activeClaudeAccountId;
  if (id !== DEFAULT_CLAUDE_ACCOUNT_ID) {
    next.activeClaudeAccountId = id;
  }

  writeFileAtomic.sync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(CONFIG_PATH, 0o600);

  if (orchestrationConfig) {
    if (id === DEFAULT_CLAUDE_ACCOUNT_ID) {
      delete orchestrationConfig.activeClaudeAccountId;
    } else {
      orchestrationConfig.activeClaudeAccountId = id;
    }
  }
}

export function setSourceEnabled(
  sourceId: ItemSourceId,
  enabled: boolean,
): void {
  patchSourceBlock(sourceId, { enabled });
}

function patchSourceBlock(
  sourceId: ItemSourceId,
  patch: { enabled?: boolean },
): void {
  const raw = fs.readFileSync(CONFIG_PATH, "utf8");
  let parsed: Record<string, unknown>;
  try {
    const p = JSON.parse(raw) as unknown;
    if (typeof p !== "object" || p === null || Array.isArray(p)) {
      throw new Error("not an object");
    }
    parsed = p as Record<string, unknown>;
  } catch (err) {
    const pos = /position (\d+)/.exec((err as Error).message)?.[1];
    throw new Error(
      `config at ${CONFIG_PATH} is not valid JSON${pos ? ` (near position ${pos})` : ""}`,
      { cause: err },
    );
  }

  const sources =
    typeof parsed.sources === "object" &&
    parsed.sources !== null &&
    !Array.isArray(parsed.sources)
      ? (parsed.sources as Record<string, unknown>)
      : {};
  const prior =
    typeof sources[sourceId] === "object" &&
    sources[sourceId] !== null &&
    !Array.isArray(sources[sourceId])
      ? (sources[sourceId] as Record<string, unknown>)
      : {};

  const next = {
    ...parsed,
    sources: { ...sources, [sourceId]: { ...prior, ...patch } },
  };
  writeFileAtomic.sync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(CONFIG_PATH, 0o600);

  if (orchestrationConfig) {
    orchestrationConfig.sources = {
      ...orchestrationConfig.sources,
      [sourceId]: { ...orchestrationConfig.sources?.[sourceId], ...patch },
    };
  }
}

export function getUpdateMode(): UpdateMode {
  return orchestrationConfig?.updateMode ?? "tell";
}

export function readOutcome(): UpdateOutcome | null {
  try {
    const value = JSON.parse(
      fs.readFileSync(UPDATE_OUTCOME_PATH, "utf8"),
    ) as UpdateOutcome;
    if (
      typeof value.from !== "string" ||
      typeof value.to !== "string" ||
      typeof value.at !== "string"
    )
      return null;
    if (
      value.ok === true ||
      (value.ok === false &&
        ["install-failed", "start-failed"].includes(value.error))
    )
      return value;
  } catch {}
  return null;
}
