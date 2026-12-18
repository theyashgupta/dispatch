import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import writeFileAtomic from "write-file-atomic";
import {
  DEFAULT_CLAUDE_ACCOUNT_ID,
  type ClaudeAccountIdentity,
  type ClaudeAccountSummary,
} from "../../../shared/types.js";
import { accountDisplayNames } from "../../../shared/account-name.js";
import { isValidChainOrder } from "../domain/account-order.js";
import type { ClaudeIdentity } from "../../shared/claude/index.js";
import {
  CLAUDE_ACCOUNTS_DIR,
  CLAUDE_ACCOUNTS_REGISTRY_PATH,
  CLAUDE_HOME_DIR,
  CLAUDE_HOME_JSON_PATH,
  getOrchestrationConfig,
  updateActiveClaudeAccountId,
} from "../../shared/config/index.js";

export interface ClaudeAccountRecord {
  id: string;
  email: string;
  orgId: string;
  orgName: string;
  subscriptionType: string;
  createdAt: string;
  lastLoginAt: string;
  position?: number;
  label?: string;
}

export type AccountSummaryWithoutUsage = Omit<
  ClaudeAccountSummary,
  "usage" | "position" | "state" | "buckets" | "limitedUntil" | "inUse"
>;

export type LaunchAccount = {
  id: string;
  configDir?: string;
  external?: boolean;
};

type LinkAction = "link" | "replace" | "keep" | "unlink";

interface LinkOp {
  name: string;
  action: LinkAction;
}

type ExistingEntry =
  | { kind: "symlink"; target: string }
  | { kind: "file" }
  | { kind: "dir" };

export const ACCOUNT_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const BLOCKLIST_EXACT = new Set([
  ".claude.json",
  ".claude.json.lock",
  ".credentials.json",
  "backups",
  "statsig",
  "debug",
  "shell-snapshots",
  "todos",
  "session-env",
  "sessions",
  "cache",
  "paste-cache",
  "file-history",
  "downloads",
  "history.jsonl",
]);

const LOGIN_STATE_STEMS = [
  "policy-limits.json",
  "remote-settings.json",
  "mcp-needs-auth-cache.json",
];

const RECORD_STRING_FIELDS = [
  "email",
  "orgId",
  "orgName",
  "subscriptionType",
  "createdAt",
  "lastLoginAt",
] as const;

/**
 * Whether a home `.claude` entry is per-login state or a credential and must never be linked into
 * an account dir.
 * @remarks Everything else (settings, skills, agents, plugins, projects, memory) is shared on
 * purpose so an account changes billing only; the blocklist is the whole fork.
 */
export function isBlocklisted(name: string): boolean {
  return (
    BLOCKLIST_EXACT.has(name) ||
    name.startsWith(".claude.json.backup") ||
    LOGIN_STATE_STEMS.some(
      (stem) => name === stem || name.startsWith(stem + "."),
    )
  );
}

/**
 * Validate a registry id before it is ever joined onto a path.
 */
export function isAccountId(raw: unknown): raw is string {
  return typeof raw === "string" && ACCOUNT_ID_RE.test(raw);
}

/**
 * Validate one registry record in full, so a hand-edited file cannot push `undefined` strings
 * onto the wire.
 */
function isAccountRecord(raw: unknown): raw is ClaudeAccountRecord {
  if (typeof raw !== "object" || raw === null) return false;
  const record = raw as Record<string, unknown>;
  return (
    isAccountId(record.id) &&
    RECORD_STRING_FIELDS.every((key) => typeof record[key] === "string") &&
    (record.label === undefined || typeof record.label === "string")
  );
}

/**
 * Read the test harness map of account ids to config dirs that live outside the Dispatch folder.
 *
 * @remarks `DISPATCH_ACCOUNT_DIRS` (`<id>=<absolute path>`, comma separated) lets a sandbox use an
 * account that another Dispatch logged in, because the keychain item is keyed by the dir path. It
 * is never set in a real install.
 */
function externalAccountDirs(): Map<string, string> {
  const dirs = new Map<string, string>();
  for (const pair of (process.env.DISPATCH_ACCOUNT_DIRS ?? "").split(",")) {
    const at = pair.indexOf("=");
    const id = pair.slice(0, at).trim();
    const dir = pair.slice(at + 1).trim();
    if (at > 0 && isAccountId(id) && path.isAbsolute(dir)) dirs.set(id, dir);
  }
  return dirs;
}

/**
 * Tell whether an account runs under a config dir that Dispatch must never write, link or remove.
 */
export function isExternalAccountDir(id: string): boolean {
  return externalAccountDirs().has(id);
}

/**
 * The `CLAUDE_CONFIG_DIR` an added account runs under. Throws on a malformed id so a client string
 * can never become a path segment.
 */
export function accountDir(id: string): string {
  if (!isAccountId(id)) {
    throw new Error("invalid claude account id");
  }
  const external = externalAccountDirs().get(id);
  if (external !== undefined) return external;
  const dir = path.resolve(CLAUDE_ACCOUNTS_DIR, id);
  if (!dir.startsWith(CLAUDE_ACCOUNTS_DIR + path.sep)) {
    throw new Error("invalid claude account id");
  }
  return dir;
}

/**
 * The macOS keychain service Claude Code stores an account's OAuth blob under.
 * @remarks Claude Code 2.1+ suffixes the service with the first 8 hex chars of sha256 of the
 * config dir path when `CLAUDE_CONFIG_DIR` is set; the home login uses the bare service name.
 */
export function keychainServiceName(configDir?: string): string {
  const base = "Claude Code-credentials";
  if (!configDir) return base;
  const suffix = createHash("sha256")
    .update(configDir)
    .digest("hex")
    .slice(0, 8);
  return `${base}-${suffix}`;
}

/**
 * Decide, per home entry, whether the account dir needs a new link, a replacement, or nothing.
 * Pure so the truth table is testable without a filesystem.
 * @remarks Home wins: a regular file or directory sitting where a link belongs is replaced, which
 * discards edits made from inside an account session. That is the accepted cost of keeping one
 * source of truth for settings and skills. A blocked name is never linked, and an old link of it
 * to the home folder is removed, because the state of one login must not reach another.
 */
export function planLinks(
  homeNames: string[],
  existing: Record<string, ExistingEntry>,
  homeDir: string,
): LinkOp[] {
  const ops: LinkOp[] = [];
  const names = new Set([
    ...homeNames,
    ...Object.keys(existing).filter(isBlocklisted),
  ]);
  for (const name of names) {
    const target = path.join(homeDir, name);
    const current = existing[name];
    const linksHome = current?.kind === "symlink" && current.target === target;
    if (isBlocklisted(name)) {
      if (linksHome) ops.push({ name, action: "unlink" });
    } else if (!current) {
      ops.push({ name, action: "link" });
    } else if (linksHome) {
      ops.push({ name, action: "keep" });
    } else {
      ops.push({ name, action: "replace" });
    }
  }
  return ops;
}

async function readExisting(
  dir: string,
): Promise<Record<string, ExistingEntry>> {
  const out: Record<string, ExistingEntry> = {};
  let names: string[];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return out;
  }
  for (const name of names) {
    const full = path.join(dir, name);
    const st = await fsp.lstat(full);
    if (st.isSymbolicLink()) {
      out[name] = { kind: "symlink", target: await fsp.readlink(full) };
    } else if (st.isDirectory()) {
      out[name] = { kind: "dir" };
    } else {
      out[name] = { kind: "file" };
    }
  }
  return out;
}

/**
 * Copy the home `.claude.json` into an account dir once, minus the login identity, so the account's
 * first REPL skips onboarding and inherits the trust map and user MCP servers.
 */
async function seedClaudeJson(dir: string): Promise<void> {
  const dest = path.join(dir, ".claude.json");
  if (fs.existsSync(dest)) return;
  let parsed: Record<string, unknown> = {};
  try {
    const raw = await fsp.readFile(CLAUDE_HOME_JSON_PATH, "utf8");
    const p = JSON.parse(raw) as unknown;
    if (typeof p === "object" && p !== null && !Array.isArray(p)) {
      parsed = { ...(p as Record<string, unknown>) };
    }
  } catch {
    parsed = {};
  }
  delete parsed.oauthAccount;
  await writeFileAtomic(dest, JSON.stringify(parsed, null, 2) + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(dest, 0o600);
}

let mutationChain: Promise<unknown> = Promise.resolve();

function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = mutationChain.then(fn, fn);
  mutationChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * Create or repair an account's config dir: mode 0700, every non-blocklisted home entry linked in,
 * stale or foreign entries at those names replaced, `.claude.json` seeded once. Idempotent and run
 * before every launch so a link Claude Code turned into a real file heals itself.
 * @remarks Runs behind the registry mutation chain, and so does `resolveLaunchAccount`, so two
 * launches in one tick cannot race each other's links and a launch cannot resurrect a dir that a
 * concurrent remove is deleting.
 * @see docs/ARCHITECTURE.md#claude-accounts
 */
export function materializeConfigDir(id: string): Promise<string> {
  accountDir(id);
  return serialized(() => materializeConfigDirNow(id));
}

async function materializeConfigDirNow(id: string): Promise<string> {
  const dir = accountDir(id);
  if (isExternalAccountDir(id)) return dir;
  await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);

  let homeNames: string[];
  try {
    homeNames = await fsp.readdir(CLAUDE_HOME_DIR);
  } catch {
    homeNames = [];
  }
  const existing = await readExisting(dir);
  for (const op of planLinks(homeNames, existing, CLAUDE_HOME_DIR)) {
    if (op.action === "keep") continue;
    const link = path.join(dir, op.name);
    if (op.action === "unlink") {
      await fsp.rm(link, { force: true });
      continue;
    }
    const target = path.join(CLAUDE_HOME_DIR, op.name);
    if (op.action === "replace" && existing[op.name].kind !== "dir") {
      const temp = path.join(dir, `.${randomUUID()}.tmp`);
      await fsp.symlink(target, temp);
      try {
        await fsp.rename(temp, link);
      } catch (err) {
        await fsp.rm(temp, { force: true });
        throw err;
      }
      continue;
    }
    if (op.action === "replace") {
      await fsp.rm(link, { recursive: true, force: true });
    }
    try {
      await fsp.symlink(target, link);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
  await seedClaudeJson(dir);
  return dir;
}

/**
 * Remove an account's config dir. Best effort and idempotent; the caller decides whether the
 * registry record goes too.
 */
export async function removeConfigDir(id: string): Promise<void> {
  if (isExternalAccountDir(id)) return;
  await fsp
    .rm(accountDir(id), { recursive: true, force: true })
    .catch(() => undefined);
}

export interface DefaultIdentity {
  email: string;
  orgId: string;
}

interface RegistryFile {
  accounts: ClaudeAccountRecord[];
  defaultIdentity?: DefaultIdentity;
  defaultPosition: number;
  managedDefaultId?: string;
}

let managedDefaultId: string | undefined;

/**
 * Refresh the cached managed default from a registry file, keeping it only while its record exists.
 */
function cacheManagedDefault(file: RegistryFile): void {
  managedDefaultId = file.accounts.some((a) => a.id === file.managedDefaultId)
    ? file.managedDefaultId
    : undefined;
}

/**
 * The account id that stands in for Default, `undefined` when Default is the home login.
 *
 * @remarks Synchronous and cached; every registry write refreshes it, and
 * `loadManagedDefault` fills it at boot.
 */
export function getManagedDefaultId(): string | undefined {
  return managedDefaultId;
}

/**
 * Fill the managed default cache from the registry file.
 */
export async function loadManagedDefault(): Promise<void> {
  cacheManagedDefault(await readRegistryFile());
}

function hasPosition(
  record: ClaudeAccountRecord,
): record is ClaudeAccountRecord & { position: number } {
  return Number.isFinite(record.position);
}

/**
 * Order the records of a registry file and give each a position.
 *
 * @remarks A version 2 file keeps its stored positions. A version 1 file, or a version 2 file where
 * a record lacks a position, is numbered 1..n by creation time with Default at 0, so the order
 * never depends on the array order of the file.
 */
function orderRecords(
  accounts: ClaudeAccountRecord[],
  version: unknown,
): ClaudeAccountRecord[] {
  if (version === 2 && accounts.every(hasPosition)) {
    return [...accounts].sort((a, b) => a.position - b.position);
  }
  return accounts
    .map((a, index) => ({ a, index, at: Date.parse(a.createdAt) || 0 }))
    .sort((x, y) => x.at - y.at || x.index - y.index)
    .map(({ a }, index) => ({ ...a, position: index + 1 }));
}

async function readRegistryFile(): Promise<RegistryFile> {
  let raw: string;
  try {
    raw = await fsp.readFile(CLAUDE_ACCOUNTS_REGISTRY_PATH, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      return { accounts: [], defaultPosition: 0 };
    }
    throw err;
  }
  const parsed = JSON.parse(raw) as {
    version?: unknown;
    accounts?: unknown;
    defaultPosition?: unknown;
    defaultIdentity?: Partial<DefaultIdentity> | null;
    managedDefaultId?: unknown;
  } | null;
  const accounts = parsed?.accounts;
  if (!Array.isArray(accounts) || !accounts.every(isAccountRecord)) {
    throw new Error("claude accounts registry is malformed");
  }
  const identity = parsed?.defaultIdentity;
  const file: RegistryFile = {
    accounts: orderRecords(accounts, parsed?.version),
    defaultPosition:
      parsed?.version === 2 && typeof parsed.defaultPosition === "number"
        ? parsed.defaultPosition
        : 0,
  };
  if (
    typeof identity?.email === "string" &&
    typeof identity.orgId === "string"
  ) {
    file.defaultIdentity = { email: identity.email, orgId: identity.orgId };
  }
  const managed = parsed?.managedDefaultId;
  if (isAccountId(managed) && file.accounts.some((a) => a.id === managed)) {
    file.managedDefaultId = managed;
  }
  return file;
}

/**
 * Read the registry fresh on every call.
 *
 * @remarks A missing file is an empty registry; a malformed one throws so a corrupt file surfaces
 * as a 500 instead of hiding accounts that still have config dirs and keychain items on disk.
 */
export async function readRegistry(): Promise<ClaudeAccountRecord[]> {
  return (await readRegistryFile()).accounts;
}

/**
 * Read the chain order: every account id, Default included, from the lowest position up.
 *
 * @remarks Default sorts before an added account at the same position. Once Default is managed,
 * `default` is left out and the managed account keeps its own position.
 */
export async function readChainOrder(): Promise<string[]> {
  const { accounts, defaultPosition } = await readRegistryFile();
  return [
    ...(managedDefaultId === undefined
      ? [{ id: DEFAULT_CLAUDE_ACCOUNT_ID, position: defaultPosition }]
      : []),
    ...accounts,
  ]
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((a) => a.id);
}

/**
 * Read the last seen Default identity, `undefined` before the first recorded read.
 */
export async function readDefaultIdentity(): Promise<
  DefaultIdentity | undefined
> {
  return (await readRegistryFile()).defaultIdentity;
}

async function writeRegistryFile(file: RegistryFile): Promise<void> {
  await fsp.mkdir(CLAUDE_ACCOUNTS_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(CLAUDE_ACCOUNTS_DIR, 0o700);
  await writeFileAtomic(
    CLAUDE_ACCOUNTS_REGISTRY_PATH,
    JSON.stringify({ version: 2, ...file }, null, 2) + "\n",
    { mode: 0o600 },
  );
  fs.chmodSync(CLAUDE_ACCOUNTS_REGISTRY_PATH, 0o600);
  cacheManagedDefault(file);
}

async function writeRegistry(accounts: ClaudeAccountRecord[]): Promise<void> {
  await writeRegistryFile({ ...(await readRegistryFile()), accounts });
}

/**
 * Persist the last seen Default identity next to the accounts.
 *
 * @remarks Stores the email and organisation id only, never a token. The write is serialized
 * behind the module mutation chain.
 */
export function writeDefaultIdentity(identity: DefaultIdentity): Promise<void> {
  return serialized(async () => {
    await writeRegistryFile({
      ...(await readRegistryFile()),
      defaultIdentity: { email: identity.email, orgId: identity.orgId },
    });
  });
}

/**
 * Insert or replace a registry record by id, serialized behind the module mutation chain.
 *
 * @remarks A new record goes to the end of the chain order; a replaced record keeps its position.
 */
export function upsertAccount(record: ClaudeAccountRecord): Promise<void> {
  accountDir(record.id);
  return serialized(async () => {
    const { accounts: current, defaultPosition } = await readRegistryFile();
    const previous = current.find((a) => a.id === record.id);
    const accounts = current.filter((a) => a.id !== record.id);
    const last = accounts.reduce(
      (max, a) => Math.max(max, a.position ?? 0),
      defaultPosition,
    );
    accounts.push({
      ...withLabelOf(previous, record),
      position: previous?.position ?? last + 1,
    });
    await writeRegistry(accounts);
  });
}

/**
 * Keep the label a person gave an account when a new login rewrites its record.
 */
function withLabelOf(
  previous: ClaudeAccountRecord | undefined,
  record: ClaudeAccountRecord,
): ClaudeAccountRecord {
  return previous?.label === undefined
    ? record
    : { ...record, label: previous.label };
}

/**
 * Set or clear the label of a registered account.
 */
export function setAccountLabel(
  id: string,
  label: string | undefined,
): Promise<{ ok: true } | { ok: false; error: "not-found" }> {
  if (!isAccountId(id))
    return Promise.resolve({ ok: false, error: "not-found" });
  return serialized(async () => {
    const file = await readRegistryFile();
    const record = file.accounts.find((a) => a.id === id);
    if (!record) return { ok: false, error: "not-found" };
    await writeRegistryFile({
      ...file,
      accounts: file.accounts.map((a) => (a.id === id ? { ...a, label } : a)),
    });
    return { ok: true };
  });
}

/**
 * The display name of each registered account, keyed by id.
 *
 * @remarks Every text that leaves the server names an account with this, never with its email.
 */
export async function registryDisplayNames(): Promise<Map<string, string>> {
  return displayNamesOf(await readRegistry());
}

const HOME_LABEL = "Default";

/** A missing registry entry must never put a raw account id on a permission panel. */
export function permissionAccountLabel(
  id = DEFAULT_CLAUDE_ACCOUNT_ID,
): string | Promise<string> {
  if (id === DEFAULT_CLAUDE_ACCOUNT_ID) return HOME_LABEL;
  return accountLabel(id)
    .then((label) => (label && label !== id ? label : "Unknown account"))
    .catch(() => "Unknown account");
}

/**
 * Name an account for an activity row: "Default" for the home login, else its display name.
 *
 * @remarks Falls back to the id for an account the registry no longer lists. Never reads a path
 * or a token.
 */
export async function accountLabel(id: string): Promise<string> {
  if (id === DEFAULT_CLAUDE_ACCOUNT_ID) return HOME_LABEL;
  return (await registryDisplayNames()).get(id) ?? id;
}

/**
 * The display name of each known account, keyed by its exact email.
 *
 * @remarks The home login counts only while no record is the managed default, because a managed
 * default record already holds that email.
 */
export async function registryEmailNames(
  homeEmail: string | undefined,
): Promise<Map<string, string>> {
  const accounts = await readRegistry();
  const names = displayNamesOf(accounts);
  const byEmail = new Map(
    accounts.map((a) => [a.email, names.get(a.id) ?? a.id]),
  );
  if (managedDefaultId === undefined && homeEmail !== undefined) {
    byEmail.set(homeEmail, names.get(DEFAULT_CLAUDE_ACCOUNT_ID) ?? "Default");
  }
  return byEmail;
}

/**
 * Name the records and the home Default the same way on every surface.
 *
 * @remarks The home Default joins the clash check only while no record is the managed default,
 * because a managed default record stands for it.
 */
function displayNamesOf(
  accounts: readonly ClaudeAccountRecord[],
): Map<string, string> {
  return accountDisplayNames([
    ...(managedDefaultId === undefined
      ? [{ id: DEFAULT_CLAUDE_ACCOUNT_ID, email: "", isDefault: true }]
      : []),
    ...accounts.map((a) => ({ ...a, isDefault: a.id === managedDefaultId })),
  ]);
}

/**
 * Make a record the managed default in one registry write, and move a stored `default` pointer to it.
 *
 * @remarks The record takes the position Default held, unless it is already the managed record. The
 * pointer moves inside the same serialized block, so no reader sees a managed id without it.
 */
export function adoptManagedDefault(
  record: ClaudeAccountRecord,
): Promise<void> {
  accountDir(record.id);
  return serialized(async () => {
    const file = await readRegistryFile();
    const { accounts: current, defaultPosition } = file;
    const previous = current.find((a) => a.id === record.id);
    const accounts = current.filter((a) => a.id !== record.id);
    accounts.push({
      ...withLabelOf(previous, record),
      position:
        previous && file.managedDefaultId === record.id
          ? (previous.position ?? defaultPosition)
          : defaultPosition,
    });
    await writeRegistryFile({ ...file, accounts, managedDefaultId: record.id });
    if (
      (getOrchestrationConfig()?.activeClaudeAccountId ??
        DEFAULT_CLAUDE_ACCOUNT_ID) === DEFAULT_CLAUDE_ACCOUNT_ID
    ) {
      updateActiveClaudeAccountId(record.id);
    }
  });
}

/**
 * Store a new chain order, Default included, and return it.
 *
 * @remarks The list is checked against the registry inside the registry lock, so an account added
 * or removed meanwhile makes it invalid and nothing is written.
 */
export function setChainOrder(
  order: readonly string[],
): Promise<
  { ok: true; order: string[] } | { ok: false; error: "invalid-order" }
> {
  return serialized(async () => {
    const file = await readRegistryFile();
    const { accounts, defaultPosition } = file;
    const managed = file.managedDefaultId !== undefined;
    const current = [
      ...(managed ? [] : [DEFAULT_CLAUDE_ACCOUNT_ID]),
      ...accounts.map((a) => a.id),
    ];
    if (!isValidChainOrder(current, order)) {
      return { ok: false, error: "invalid-order" };
    }
    await writeRegistryFile({
      ...file,
      accounts: accounts.map((a) => ({ ...a, position: order.indexOf(a.id) })),
      defaultPosition: managed
        ? defaultPosition
        : order.indexOf(DEFAULT_CLAUDE_ACCOUNT_ID),
    });
    return { ok: true, order: await readChainOrder() };
  });
}

/**
 * Drop a registry record and its config dir, and reset the active pointer when it named this
 * account. Signing the dir out first is the orchestration layer's job.
 */
export function removeAccount(
  id: string,
): Promise<{ ok: true } | { ok: false; error: "not-found" }> {
  accountDir(id);
  return serialized(async () => {
    const file = await readRegistryFile();
    if (!file.accounts.some((a) => a.id === id)) {
      return { ok: false, error: "not-found" };
    }
    await removeConfigDir(id);
    const { managedDefaultId: managed, ...rest } = file;
    await writeRegistryFile({
      ...rest,
      accounts: file.accounts.filter((a) => a.id !== id),
      ...(managed !== id ? { managedDefaultId: managed } : {}),
    });
    if (getActiveAccountId() === id) {
      updateActiveClaudeAccountId(DEFAULT_CLAUDE_ACCOUNT_ID);
    }
    return { ok: true };
  });
}

export const REMOVED_ACCOUNT_MESSAGE =
  "The account of this session was removed from Dispatch. Pick another account in the composer.";

/**
 * Prove an account pointer can be launched on: `default` resolves to the managed default when one
 * exists and otherwise always can; an added id must be in the
 * registry and its config dir must exist on disk, which is then re-linked. Throws a value-free
 * error naming the account's display name so the saga reports it on the card.
 * @see docs/ARCHITECTURE.md#claude-accounts
 */
export function resolveLaunchAccount(id: string): Promise<LaunchAccount> {
  if (id === DEFAULT_CLAUDE_ACCOUNT_ID) {
    return managedDefaultId === undefined
      ? Promise.resolve({ id })
      : resolveLaunchAccount(managedDefaultId);
  }
  if (!ACCOUNT_ID_RE.test(id)) {
    return Promise.reject(
      new Error(`Claude account ${id} is not a valid account id`),
    );
  }
  return serialized(async () => {
    const accounts = await readRegistry();
    if (!accounts.some((a) => a.id === id)) {
      throw new Error(REMOVED_ACCOUNT_MESSAGE);
    }
    const dir = accountDir(id);
    if (!fs.existsSync(dir)) {
      throw new Error(
        `Claude account ${displayNamesOf(accounts).get(id) ?? id} has no config directory; re-login from Settings, Accounts`,
      );
    }
    await materializeConfigDirNow(id);
    return { id, configDir: dir, external: isExternalAccountDir(id) };
  });
}

/**
 * The env that points a headless `claude` call at the managed default login.
 *
 * @remarks Uses the managed default, not the active account, because the claude.ai connectors
 * belong to the terminal identity. A missing managed dir falls back to the home login.
 */
export function managedClaudeEnv(): Record<string, string> {
  if (managedDefaultId === undefined) return {};
  const dir = accountDir(managedDefaultId);
  return fs.existsSync(dir) ? { CLAUDE_CONFIG_DIR: dir } : {};
}

/**
 * The account id a session's recorded id stands for in the chain, usage and move checks.
 *
 * @remarks A session recorded on `default` before the move runs on the same Claude identity as the
 * managed account, so the chain treats it as that account.
 */
export function canonicalAccountId(id: string | undefined): string {
  const v = id ?? DEFAULT_CLAUDE_ACCOUNT_ID;
  return v === DEFAULT_CLAUDE_ACCOUNT_ID && managedDefaultId !== undefined
    ? managedDefaultId
    : v;
}

/**
 * The id new sessions launch on, `default` when the config carries none.
 *
 * @remarks A stored `default` reads as the managed default once one exists.
 */
export function getActiveAccountId(): string {
  const stored =
    getOrchestrationConfig()?.activeClaudeAccountId ??
    DEFAULT_CLAUDE_ACCOUNT_ID;
  return stored === DEFAULT_CLAUDE_ACCOUNT_ID && managedDefaultId !== undefined
    ? managedDefaultId
    : stored;
}

/**
 * Switch the active account after proving the id is in the registry.
 */
export function setActiveAccount(
  id: string,
): Promise<{ ok: true } | { ok: false; error: "not-found" }> {
  if (id !== DEFAULT_CLAUDE_ACCOUNT_ID && !isAccountId(id)) {
    return Promise.resolve({ ok: false, error: "not-found" });
  }
  return serialized(async () => {
    if (id !== DEFAULT_CLAUDE_ACCOUNT_ID) {
      const accounts = await readRegistry();
      if (!accounts.some((a) => a.id === id)) {
        return { ok: false, error: "not-found" };
      }
    }
    updateActiveClaudeAccountId(
      id === DEFAULT_CLAUDE_ACCOUNT_ID ? (managedDefaultId ?? id) : id,
    );
    return { ok: true };
  });
}

/**
 * Every account for the wire, usage aside: the virtual Default built from the home login's
 * identity first, then registry records sorted by email.
 */
export async function listAccounts(
  homeIdentity: ClaudeIdentity,
): Promise<AccountSummaryWithoutUsage[]> {
  const accounts = await readRegistry();
  const managed = managedDefaultId;
  const names = displayNamesOf(accounts);
  const base: AccountSummaryWithoutUsage = {
    id: DEFAULT_CLAUDE_ACCOUNT_ID,
    displayName: names.get(DEFAULT_CLAUDE_ACCOUNT_ID) ?? "Default",
    orgName: homeIdentity.orgName,
    subscriptionType: homeIdentity.subscriptionType,
    isDefault: true,
  };
  const added = [...accounts]
    .sort((a, b) => a.email.localeCompare(b.email))
    .map<AccountSummaryWithoutUsage>((a) => ({
      id: a.id,
      displayName: names.get(a.id) ?? a.id,
      ...(a.label === undefined ? {} : { label: a.label }),
      orgName: a.orgName,
      subscriptionType: a.subscriptionType,
      isDefault: false,
      lastLoginAt: a.lastLoginAt,
      ...(a.id === managed ? { managedDefault: true } : {}),
    }));
  return managed === undefined ? [base, ...added] : added;
}

/**
 * The full email of each account, for the Settings, Accounts screen only.
 *
 * @remarks This is the one answer with full emails: a person must see them to tell two accounts
 * with the same masked email apart and label them.
 */
export async function listAccountIdentities(
  homeIdentity: ClaudeIdentity,
): Promise<ClaudeAccountIdentity[]> {
  const added = (await readRegistry()).map((a) => ({
    id: a.id,
    email: a.email,
  }));
  return managedDefaultId === undefined && homeIdentity.loggedIn
    ? [{ id: DEFAULT_CLAUDE_ACCOUNT_ID, email: homeIdentity.email }, ...added]
    : added;
}
