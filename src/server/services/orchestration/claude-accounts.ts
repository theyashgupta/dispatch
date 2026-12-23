import { ConflictError } from "../../shared/errors/index.js";
import { run } from "../../shared/exec/index.js";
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
import {
  RENEWAL_STUCK_CODE,
  RENEWAL_STUCK_MESSAGE,
} from "../../../shared/account-chain.js";
import { accountDisplayNames } from "../../../shared/account-name.js";
import { isValidChainOrder } from "../domain/account-order.js";
import {
  DEFAULT_PROVIDER_ID,
  getProvider,
} from "../../modules/providers/index.js";
import {
  logoutClaudeConfigDir,
  readCredential,
  renewClaudeLogin,
  type ClaudeIdentity,
} from "../../shared/claude/index.js";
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

/** Whether a home `.claude` entry is per-login state or a credential. See docs/adr/account-folders.md. */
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

/** Read the test harness map of account ids to config dirs. See docs/adr/account-folders.md. */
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
 * The `CLAUDE_CONFIG_DIR` an added account runs under.
 *
 * @remarks Throws on a malformed id so a client string can never become a path segment.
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

/** The macOS keychain service Claude Code stores an account's OAuth blob under. See docs/adr/account-folders.md. */
export function keychainServiceName(configDir?: string): string {
  const base = "Claude Code-credentials";
  if (!configDir) return base;
  const suffix = createHash("sha256")
    .update(configDir)
    .digest("hex")
    .slice(0, 8);
  return `${base}-${suffix}`;
}

/** Decide whether the account dir needs a new link, a replacement, or nothing. See docs/adr/account-folders.md. */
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

/** Copy the home `.claude.json` into an account dir once. See docs/adr/account-folders.md. */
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

function cacheManagedDefault(file: RegistryFile): void {
  managedDefaultId = file.accounts.some((a) => a.id === file.managedDefaultId)
    ? file.managedDefaultId
    : undefined;
}

export function getManagedDefaultId(): string | undefined {
  return managedDefaultId;
}

export async function loadManagedDefault(): Promise<void> {
  cacheManagedDefault(await readRegistryFile());
}

function hasPosition(
  record: ClaudeAccountRecord,
): record is ClaudeAccountRecord & { position: number } {
  return Number.isFinite(record.position);
}

/**
 * Order the records of a registry file.
 *
 * @remarks A version 2 file keeps its stored positions. A version 1 file, or a version 2 file
 * where a record lacks a position, is numbered 1..n by creation time with Default at 0, so the
 * order never depends on the array order of the file.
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
 * @remarks A missing file is an empty registry. A malformed one throws so a corrupt file surfaces as a 500 instead of hiding accounts that still have config dirs and keychain items on disk.
 */
export async function readRegistry(): Promise<ClaudeAccountRecord[]> {
  return (await readRegistryFile()).accounts;
}

/** Read the chain order. See docs/adr/managed-default.md. */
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

function withLabelOf(
  previous: ClaudeAccountRecord | undefined,
  record: ClaudeAccountRecord,
): ClaudeAccountRecord {
  return previous?.label === undefined
    ? record
    : { ...record, label: previous.label };
}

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
 * Name an account for an activity row ("Default" for the home login, else its display name).
 *
 * @remarks Falls back to the id for an account the registry no longer lists. Never reads a path or
 * a token.
 */
export async function accountLabel(id: string): Promise<string> {
  if (id === DEFAULT_CLAUDE_ACCOUNT_ID) return HOME_LABEL;
  return (await registryDisplayNames()).get(id) ?? id;
}

/** The display name of each known account, keyed by its exact email. See docs/adr/managed-default.md. */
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

/** Name the records and the home Default the same way. See docs/adr/managed-default.md. */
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

/** Make a record the managed default. See docs/adr/managed-default.md. */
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
 * Store a new chain order.
 *
 * @remarks The list is checked against the registry inside the registry lock, so an account added or removed meanwhile makes it invalid and nothing is written.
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

/** Drop a registry record and its config dir. See docs/adr/account-folders.md. */
export function removeAccount(
  id: string,
): Promise<{ ok: true } | { ok: false; error: "not-found" }> {
  accountDir(id);
  return serialized(async () => {
    const file = await readRegistryFile();
    if (!file.accounts.some((a) => a.id === id)) {
      return { ok: false, error: "not-found" };
    }
    renewalRetry.delete(id);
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

/** The env that points a headless `claude` call at the managed default login. See docs/adr/managed-default.md. */
export function managedClaudeEnv(): Record<string, string> {
  if (managedDefaultId === undefined) return {};
  const dir = accountDir(managedDefaultId);
  return fs.existsSync(dir) ? { CLAUDE_CONFIG_DIR: dir } : {};
}

/** The account id a session's recorded id stands for. See docs/adr/managed-default.md. */
export function canonicalAccountId(id: string | undefined): string {
  const v = id ?? DEFAULT_CLAUDE_ACCOUNT_ID;
  return v === DEFAULT_CLAUDE_ACCOUNT_ID && managedDefaultId !== undefined
    ? managedDefaultId
    : v;
}

export function getActiveAccountId(): string {
  const stored =
    getOrchestrationConfig()?.activeClaudeAccountId ??
    DEFAULT_CLAUDE_ACCOUNT_ID;
  return stored === DEFAULT_CLAUDE_ACCOUNT_ID && managedDefaultId !== undefined
    ? managedDefaultId
    : stored;
}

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
 * @remarks This is the one answer with full emails. A person must see them to tell two accounts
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

const RENEW_WINDOW_MS = 4 * 60_000;
const CLI_RENEW_WINDOW_MS = 5 * 60_000;
const RENEW_RETRY_MS = 5 * 60_000;
const RENEW_STUCK_MS = 10 * 60_000;
const renewalRetry = new Map<string, number>();
interface Renewal {
  safe: Promise<boolean>;
  wait: Promise<void>;
  state?: ClaudeAccountSummary["renewal"];
  error?: ConflictError;
}
type ObserveChild = (pid: number, age?: number) => void;
const renewals = new Map<string, Renewal>();
const owners = new Map<string, number>();

export function holdClaudeLogin(id: string): () => void {
  owners.set(id, (owners.get(id) ?? 0) + 1);
  return () => {
    const left = (owners.get(id) ?? 1) - 1;
    if (left) owners.set(id, left);
    else owners.delete(id);
  };
}

export function beginLoginChange(id: string): () => void {
  const release = holdClaudeLogin(id);
  return () => {
    release();
    renewalRetry.delete(id);
  };
}

export const renewalTools: {
  startTime: (pid: number) => Promise<string>;
  renew: typeof renewClaudeLogin;
  live: (id: string) => Promise<boolean>;
} = {
  async startTime(pid) {
    const { stdout } = await run("ps", ["-o", "lstart=", "-p", String(pid)], {
      timeout: 5000,
    });
    return stdout.trim();
  },
  renew: renewClaudeLogin,
  live: () => Promise.resolve(true),
};

function pidFile(id: string): string {
  if (id !== DEFAULT_CLAUDE_ACCOUNT_ID && !isAccountId(id))
    throw new Error("Invalid account");
  const file = path.resolve(CLAUDE_ACCOUNTS_DIR, id + ".renewal.pid");
  if (!file.startsWith(CLAUDE_ACCOUNTS_DIR + path.sep)) {
    throw new Error("Invalid account");
  }
  return file;
}

function clearPid(id: string, record: string): void {
  try {
    const file = pidFile(id);
    if (fs.readFileSync(file, "utf8") === record) fs.unlinkSync(file);
  } catch {}
}

async function savePid(id: string, pid: number): Promise<string | undefined> {
  try {
    const start = await renewalTools.startTime(pid);
    if (!start) return;
    const record = JSON.stringify({ pid, start });
    fs.writeFileSync(pidFile(id), record, { mode: 0o600 });
    return record;
  } catch {
    console.warn("[accounts] Could not save renewal pid");
    return;
  }
}

async function runningPid(id: string) {
  let record: string;
  let modified: number;
  try {
    const file = pidFile(id);
    record = fs.readFileSync(file, "utf8");
    modified = fs.statSync(file).mtimeMs;
  } catch {
    return;
  }
  try {
    const { pid, start } = JSON.parse(record) as { pid: number; start: string };
    if (Number.isSafeInteger(pid) && pid > 1 && start) {
      process.kill(pid, 0);
      if ((await renewalTools.startTime(pid)) === start)
        return { pid, age: Math.max(0, Date.now() - modified) };
    }
  } catch {}
  clearPid(id, record);
  return;
}

async function followRenewal(id: string): Promise<boolean> {
  do {
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
  } while (await runningPid(id));
  return freshForProbe(id);
}

async function currentRenewal(id: string): Promise<Renewal | undefined> {
  if (id === DEFAULT_CLAUDE_ACCOUNT_ID) return;
  const current = renewals.get(id);
  if (current) return current;
  const child = await runningPid(id);
  return (
    renewals.get(id) ??
    (child
      ? trackRenewal(id, (observe) => {
          observe(child.pid, child.age);
          return followRenewal(id);
        })
      : undefined)
  );
}

export async function renewalState(id: string) {
  return (await currentRenewal(id))?.state;
}

export async function waitForRenewal(id: string): Promise<void> {
  const current = await currentRenewal(id);
  if (!current) return;
  await current.wait;
  if (current.error) throw current.error;
}

export function accountCredential(id: string) {
  const config = id === DEFAULT_CLAUDE_ACCOUNT_ID ? undefined : accountDir(id);
  return readCredential(keychainServiceName(config), config ?? CLAUDE_HOME_DIR);
}

async function freshForProbe(id: string): Promise<boolean> {
  const expiry = (await accountCredential(id))?.accessExpiresAt;
  return expiry === undefined || expiry >= Date.now() + CLI_RENEW_WINDOW_MS;
}

export async function logoutAccount(
  id: string,
  current: () => boolean = () => true,
): Promise<void> {
  await logoutClaudeConfigDir(accountDir(id), current);
}

async function renewIfDue(
  id: string,
  windowMs: number,
  observe: ObserveChild,
): Promise<boolean> {
  const child = await runningPid(id);
  if (child) {
    observe(child.pid, child.age);
    return followRenewal(id);
  }
  const credential = await accountCredential(id);
  const expiry = credential?.accessExpiresAt;
  const now = Date.now();
  if (expiry === undefined || expiry > now + CLI_RENEW_WINDOW_MS) return true;
  if (
    credential?.loginExpiresAt &&
    Date.parse(credential.loginExpiresAt) <= now
  )
    return false;
  if (expiry > now + windowMs || (renewalRetry.get(id) ?? 0) > now)
    return false;
  const dir = accountDir(id);
  if (!fs.existsSync(dir) || !(await readRegistry()).some((a) => a.id === id))
    return false;
  if ((await renewalTools.live(id)) || owners.has(id)) return false;
  fs.mkdirSync(CLAUDE_ACCOUNTS_DIR, { recursive: true, mode: 0o700 });
  let saved: Promise<string | undefined> | undefined;
  try {
    await renewalTools.renew(dir, (pid) => {
      observe(pid);
      saved = savePid(id, pid);
    });
  } finally {
    const record = await saved;
    if (record) clearPid(id, record);
  }
  const next = await accountCredential(id);
  if (next?.accessExpiresAt === expiry)
    renewalRetry.set(id, Date.now() + RENEW_RETRY_MS);
  else renewalRetry.delete(id);
  return (
    next?.accessExpiresAt === undefined ||
    next.accessExpiresAt > Date.now() + CLI_RENEW_WINDOW_MS
  );
}

/** Probes need a decision at spawn. Launches and login changes need the CLI to finish saving first. */
function trackRenewal(
  id: string,
  work: (observe: ObserveChild) => Promise<boolean>,
): Renewal {
  let timer: NodeJS.Timeout | undefined;
  let decide!: (safe: boolean) => void;
  let release!: () => void;
  const entry: Renewal = {
    safe: new Promise<boolean>((resolve) => {
      decide = resolve;
    }),
    wait: new Promise<void>((resolve) => {
      release = resolve;
    }),
  };
  renewals.set(id, entry);
  const observe: ObserveChild = (pid, age = 0) => {
    entry.state = "running";
    decide(false);
    const stuck = () => {
      entry.state = "stuck";
      entry.error = new ConflictError(RENEWAL_STUCK_CODE, {
        message: RENEWAL_STUCK_MESSAGE,
      });
      console.warn(
        `[accounts] Claude login renewal does not respond (pid ${pid})`,
      );
      release();
    };
    const remaining = RENEW_STUCK_MS - age;
    if (remaining <= 0) stuck();
    else timer = setTimeout(stuck, remaining);
  };
  void work(observe)
    .catch(() => false)
    .then((safe) => {
      clearTimeout(timer);
      renewals.delete(id);
      decide(safe);
      release();
    });
  return entry;
}

export function checkRenewal(
  id: string,
  windowMs = RENEW_WINDOW_MS,
): Promise<boolean> {
  if (id === DEFAULT_CLAUDE_ACCOUNT_ID) return Promise.resolve(true);
  return (
    renewals.get(id) ??
    trackRenewal(id, (observe) => renewIfDue(id, windowMs, observe))
  ).safe;
}

export async function accountIdentity(
  id: string = DEFAULT_CLAUDE_ACCOUNT_ID,
): Promise<ClaudeIdentity> {
  if (!(await checkRenewal(id, CLI_RENEW_WINDOW_MS))) {
    const expiry = renewals.get(id)?.state
      ? undefined
      : (await accountCredential(id))?.loginExpiresAt;
    if (!(expiry && Date.parse(expiry) <= Date.now()))
      return {
        loggedIn: null,
        email: "",
        orgId: "",
        orgName: "",
        subscriptionType: "",
      };
  }
  const release = holdClaudeLogin(id);
  try {
    return await getProvider(DEFAULT_PROVIDER_ID).account(
      id === DEFAULT_CLAUDE_ACCOUNT_ID ? undefined : accountDir(id),
    );
  } finally {
    release();
  }
}

export async function preparedClaudeEnv(
  env = managedClaudeEnv(),
): Promise<NodeJS.ProcessEnv> {
  const id = env.CLAUDE_CONFIG_DIR
    ? canonicalAccountId(undefined)
    : DEFAULT_CLAUDE_ACCOUNT_ID;
  await checkRenewal(id, CLI_RENEW_WINDOW_MS);
  return { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR };
}

export async function runHeadlessClaude(
  cmd: string,
  args: string[],
  opts: NonNullable<Parameters<typeof run>[2]>,
) {
  const managed = managedClaudeEnv();
  const id = managed.CLAUDE_CONFIG_DIR
    ? canonicalAccountId(undefined)
    : DEFAULT_CLAUDE_ACCOUNT_ID;
  const env = await preparedClaudeEnv(managed);
  const probe = (opts.timeout ?? Infinity) < 60_000;
  if (
    id !== DEFAULT_CLAUDE_ACCOUNT_ID &&
    probe &&
    (renewals.has(id) || !(await freshForProbe(id)))
  ) {
    return { stdout: "", stderr: "" };
  }
  const release = holdClaudeLogin(id);
  try {
    if (!probe) await waitForRenewal(id);
    return await run(cmd, args, { ...opts, env: { ...opts.env, ...env } });
  } finally {
    release();
  }
}
