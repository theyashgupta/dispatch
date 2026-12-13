import fs from "node:fs";
import fsp from "node:fs/promises";
import writeFileAtomic from "write-file-atomic";
import type { EnvPresence, VaultKeySummary } from "../../../shared/types.js";
import {
  VAULT_DIR,
  VAULT_METADATA_PATH,
  VAULT_VALUES_PATH,
  VAULT_PREVIOUS_PATH,
  VAULT_SCHEMA_PATH,
  ENV_VAULT_SCHEMA_PATH,
  ENV_VAULT_VALUES_PATH,
} from "../../shared/config/index.js";
import { vaultKeyUsers } from "../../adapters/source-gateway.js";
import type { VaultListResponse } from "./dto/index.js";
import { VAULT_NAME_RE } from "./utils/index.js";

/**
 * Result union for create/set/edit, callers map each `error` to the appropriate HTTP status.
 * Never carries a value, only metadata.
 */
export type VaultWriteResult =
  | { ok: true; key: VaultKeySummary }
  | { ok: false; error: "name-exists" | "not-found" };

/**
 * Result union for delete.
 */
export type VaultDeleteResult =
  | { ok: true }
  | { ok: false; error: "not-found" };

export class VaultUnreadableError extends Error {
  /** Carry the path and the error code only, so the message never holds a value. */
  constructor(
    readonly path: string,
    readonly code: string,
  ) {
    super(`vault path cannot be read: ${path}: ${code}`);
    this.name = "VaultUnreadableError";
  }
}

const codeOf = (err: unknown) => (err as NodeJS.ErrnoException).code;

/**
 * Turn a failed read of a vault path into a typed error, where only `ENOENT` means "missing".
 *
 * @remarks An unreadable file is not an empty file: a write built on an empty read would drop
 * every stored value.
 */
function unreadable(file: string, err: unknown): VaultUnreadableError {
  return new VaultUnreadableError(file, codeOf(err) ?? "unknown error");
}

const SEALED_FILES = [
  VAULT_VALUES_PATH,
  VAULT_PREVIOUS_PATH,
  VAULT_METADATA_PATH,
  VAULT_SCHEMA_PATH,
];

/**
 * Refuse a sealed file that is a symbolic link to a file that exists.
 *
 * @remarks A read, `write-file-atomic` and `chmod` all follow a link, so a link would take vault
 * content or a mode change out of the vault folder. A dangling link stays missing.
 */
async function refuseLink(file: string): Promise<void> {
  const isLink = await fsp.lstat(file).then(
    (stats) => stats.isSymbolicLink(),
    () => false,
  );
  if (isLink && (await isPresent(file))) {
    throw new VaultUnreadableError(file, "symbolic link");
  }
}

const SCHEMA_HEADER = `# =============================================================================
# Dispatch vault schema, readable by Claude.
# This file lists key NAMES and what they are for. It never holds values.
# The values live sealed beside it in values.env, which no Claude session can
# ever read.
#
# Format: KEY= followed by a "# purpose" comment. A key with no value yet is
# marked [empty].
# =============================================================================`;

/**
 * Read the vault's metadata file fresh from disk on every call, no cache, so a mutation lands
 * immediately. Only a missing file (fresh install) degrades to `[]`; a malformed file throws.
 * @remarks Degrading a corrupt `vault.json` to `[]` would leave the intact `values.env` lines
 * invisible in every management surface but still exported by the runner, and the next mutation
 * would rewrite the metadata carrying those orphaned secrets forward permanently. Failing closed
 * surfaces the corruption as a 500 instead.
 */
async function readMetadata(): Promise<VaultKeySummary[]> {
  await refuseLink(VAULT_METADATA_PATH);
  let raw: string;
  try {
    raw = await fsp.readFile(VAULT_METADATA_PATH, "utf8");
  } catch (err) {
    if (codeOf(err) === "ENOENT") {
      return [];
    }
    throw unreadable(VAULT_METADATA_PATH, err);
  }
  const parsed: unknown = JSON.parse(raw);
  const keys = (parsed as { keys?: unknown } | null)?.keys;
  if (
    !Array.isArray(keys) ||
    keys.some(
      (k: unknown) =>
        typeof (k as { name?: unknown } | null)?.name !== "string",
    )
  ) {
    throw new Error("vault metadata is malformed");
  }
  return (keys as VaultKeySummary[]).map((k) => ({
    ...k,
    hasPrevious: k.hasPrevious === true,
  }));
}

/**
 * Read a sealed env file as raw, unparsed `NAME=value` lines. Never splits a line on `=`, so no
 * value ever exists as a standalone variable outside the mutator that received it from its caller.
 * A missing file reads as no lines; any other failure throws `VaultUnreadableError`.
 */
async function readEnvLines(file: string): Promise<string[]> {
  let raw: string;
  try {
    raw = await fsp.readFile(file, "utf8");
  } catch (err) {
    if (codeOf(err) === "ENOENT") return [];
    throw unreadable(file, err);
  }
  return raw.split("\n").filter((line) => line.length > 0);
}

async function readSealedLines(file: string): Promise<string[]> {
  await refuseLink(file);
  return readEnvLines(file);
}

const readValueLines = () => readSealedLines(VAULT_VALUES_PATH);
const readPreviousLines = () => readSealedLines(VAULT_PREVIOUS_PATH);

const isLineFor = (name: string) => (line: string) =>
  line.startsWith(`${name}=`);

/**
 * Wrap `value` as a POSIX single-quoted shell literal.
 * @remarks A later milestone phase sources this file with `set -a; . values.env; set +a`, so an
 * unquoted value containing a space, `$`, backtick or quote would be either unsourceable or a
 * command injection into that runner. Single-quoting neutralizes every one of those characters;
 * an embedded single quote is escaped by closing the quote, emitting an escaped quote, then
 * reopening it (`'\''`).
 */
function quoteEnvValue(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * Assert the name invariant the file format depends on, independent of route validation.
 * @remarks A name containing `=`, whitespace or a newline breaks the one-line `NAME=value`
 * format and the `NAME=` prefix filters, so any future non-route caller must hit this wall too.
 */
function assertVaultName(name: string): void {
  if (!VAULT_NAME_RE.test(name)) {
    throw new Error("invalid vault key name");
  }
}

function valueLineFor(name: string, value: string): string {
  assertVaultName(name);
  if (/[\r\n]/.test(value)) {
    throw new Error("vault value must be single-line");
  }
  return `${name}=${quoteEnvValue(value)}`;
}

/** Log one warning when a write stops on a vault it cannot read, then rethrow the error. */
function stopWrite(err: unknown): never {
  if (err instanceof VaultUnreadableError) {
    console.warn(`[vault] write stopped, ${err.path}: ${err.code}`);
  }
  throw err;
}

let mutationChain: Promise<unknown> = Promise.resolve();

/**
 * Serialize a vault mutation behind a module-level promise chain.
 * @remarks Every mutator is a read-modify-write across three files; two interleaved calls can
 * clobber an acknowledged write or land the files from different snapshots. A promise chain is
 * sufficient because this single process is the only vault writer. A mutation that cannot read
 * the vault writes nothing, since every read runs before `writeStore`.
 */
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = () => fn().catch(stopWrite);
  const next = mutationChain.then(run, run);
  mutationChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/** Render the Claude-readable schema surface. A key's value is never a source for this output. */
function serializeSchema(keys: VaultKeySummary[]): string {
  const sorted = [...keys].sort((a, b) => a.name.localeCompare(b.name));
  const lines = sorted.map((key) => {
    const prefix = `${key.name}=`.padEnd(26);
    const suffix = key.filled ? "" : "  [empty]";
    return `${prefix}# ${key.purpose}${suffix}`;
  });
  return [SCHEMA_HEADER, "", ...lines].join("\n") + "\n";
}

/**
 * The single write chokepoint every mutator routes through. Re-asserts 0700/0600 on every call
 * since both `mkdir`'s and `write-file-atomic`'s `mode` options are create-only, so an externally
 * loosened directory or file would otherwise stay loose (T-103-02). Write order is values, then
 * metadata, then schema, so a crash always leaves the read-mostly schema surface stale, never the
 * values file.
 */
async function writeStore(
  keys: VaultKeySummary[],
  valueLines: string[],
  previousLines: string[],
): Promise<void> {
  for (const file of SEALED_FILES) await refuseLink(file);
  await fsp.mkdir(VAULT_DIR, { recursive: true, mode: 0o700 });
  fs.chmodSync(VAULT_DIR, 0o700);

  const sorted = [...keys].sort((a, b) => a.name.localeCompare(b.name));

  await writeFileAtomic(VAULT_VALUES_PATH, valueLines.join("\n") + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(VAULT_VALUES_PATH, 0o600);

  await writeFileAtomic(VAULT_PREVIOUS_PATH, previousLines.join("\n") + "\n", {
    mode: 0o600,
  });
  fs.chmodSync(VAULT_PREVIOUS_PATH, 0o600);

  await writeFileAtomic(
    VAULT_METADATA_PATH,
    JSON.stringify({ version: 1, keys: sorted }, null, 2) + "\n",
    { mode: 0o600 },
  );
  fs.chmodSync(VAULT_METADATA_PATH, 0o600);

  await writeFileAtomic(VAULT_SCHEMA_PATH, serializeSchema(sorted), {
    mode: 0o600,
  });
  fs.chmodSync(VAULT_SCHEMA_PATH, 0o600);
}

/**
 * List every vault key's metadata, sorted by name. Opens only `vault.json`, never `values.env`,
 * so a value cannot reach this path structurally (T-103-01).
 */
export async function listKeys(): Promise<VaultKeySummary[]> {
  const keys = await readMetadata();
  return [...keys].sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Whether a path exists, where only `ENOENT` means absent.
 *
 * @remarks `fs.existsSync` also answers false on `EACCES`, which made an unreadable vault look
 * like a fresh install.
 */
async function isPresent(file: string): Promise<boolean> {
  try {
    await fsp.stat(file);
    return true;
  } catch (err) {
    return codeOf(err) !== "ENOENT";
  }
}

/**
 * List every key with the ids of the sources that use it, and whether the old env vault exists.
 */
export async function listVault(): Promise<VaultListResponse> {
  const envVaultAvailable =
    (await isPresent(ENV_VAULT_SCHEMA_PATH)) ||
    (await isPresent(ENV_VAULT_VALUES_PATH));
  const keys = (await listKeys()).map((k) => ({
    ...k,
    usedBy: vaultKeyUsers(k.name),
  }));
  return { keys, envVaultAvailable };
}

/**
 * Create a new vault key. Name collisions are checked by exact match, the name regex is already
 * upper-case-only so a case-folded compare would be dead code. The directory is (re-)created here
 * since a user could delete it between boot and this call.
 */
export async function createKey(input: {
  name: string;
  purpose: string;
  value?: string;
}): Promise<VaultWriteResult> {
  assertVaultName(input.name);
  return serialized(async () => {
    const now = new Date().toISOString();
    const keys = await readMetadata();
    if (keys.some((k) => k.name === input.name)) {
      return { ok: false, error: "name-exists" };
    }

    const key: VaultKeySummary = {
      name: input.name,
      purpose: input.purpose,
      createdAt: now,
      updatedAt: now,
      filled: input.value !== undefined,
      hasPrevious: false,
    };

    const mine = isLineFor(input.name);
    const lines = (await readValueLines()).filter((line) => !mine(line));
    if (input.value !== undefined) {
      lines.push(valueLineFor(input.name, input.value));
    }
    const previous = (await readPreviousLines()).filter((line) => !mine(line));

    await writeStore([...keys, key], lines, previous);
    return { ok: true, key };
  });
}

/**
 * Env-vault schema line shape: `NAME=` followed by a `# purpose` comment, matching
 * `~/.claude/env-vault/schema.keys`'s own format.
 */
const SCHEMA_LINE_RE = /^([A-Z_][A-Z0-9_]*)=\s*#\s*(.*)$/;

/** Parse the env-vault schema file's `NAME=  # purpose` lines, skipping blank and `#`-header lines. */
function parseEnvVaultSchema(raw: string): { name: string; purpose: string }[] {
  const out: { name: string; purpose: string }[] = [];
  for (const line of raw.split("\n")) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const m = SCHEMA_LINE_RE.exec(line);
    if (m) out.push({ name: m[1], purpose: m[2].trim() });
  }
  return out;
}

/**
 * Parse the env-vault values file's `NAME='value'` lines into a name-to-value map.
 * @remarks The exact inverse of `quoteEnvValue`: strips one leading/trailing single quote, then
 * reverses the `'\''` embedded-quote escape.
 */
function parseEnvVaultValues(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of raw.split("\n")) {
    if (line.length === 0) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const name = line.slice(0, eq);
    let quoted = line.slice(eq + 1);
    if (quoted.startsWith("'") && quoted.endsWith("'")) {
      quoted = quoted.slice(1, -1);
    }
    out.set(name, quoted.replace(/'\\''/g, "'"));
  }
  return out;
}

/**
 * Result of a one-time env-vault import. Names only, matching `VaultWriteResult`'s write-only
 * contract; a value must never cross into this shape.
 */
export interface ImportResult {
  imported: string[];
  skipped: string[];
}

/**
 * Copy every key from the standalone `~/.claude/env-vault` into Dispatch's own vault store, once.
 * Reuses `createKey` per name so every VLT-01/02 invariant (naming, serialization, mode-assertion)
 * applies unchanged; a name already present in Dispatch's store is skipped, never overwritten
 * (Dispatch's value wins). A source key with no matching values.env line imports with
 * `value: undefined` (filled=false), never defaulted to an empty string. Source files are only
 * ever read here, never written. A per-line or per-key failure is logged server-side and skipped,
 * never thrown, so one malformed source line cannot abort the whole import.
 */
export async function importFromEnvVault(): Promise<ImportResult> {
  const imported: string[] = [];
  const skipped: string[] = [];

  let schemaRaw: string;
  try {
    schemaRaw = await fsp.readFile(ENV_VAULT_SCHEMA_PATH, "utf8");
  } catch (err) {
    if (codeOf(err) === "ENOENT") return { imported, skipped };
    throw err;
  }

  let valuesRaw: string;
  try {
    valuesRaw = await fsp.readFile(ENV_VAULT_VALUES_PATH, "utf8");
  } catch (err) {
    if (codeOf(err) !== "ENOENT") throw err;
    valuesRaw = "";
  }

  const entries = parseEnvVaultSchema(schemaRaw);
  const values = parseEnvVaultValues(valuesRaw);
  const existing = new Set(
    (await listKeys().catch(stopWrite)).map((k) => k.name),
  );

  for (const { name, purpose } of entries) {
    if (existing.has(name)) {
      skipped.push(name);
      continue;
    }
    try {
      const result = await createKey({
        name,
        purpose,
        value: values.get(name),
      });
      if (result.ok) {
        imported.push(name);
      } else {
        skipped.push(name);
      }
    } catch (err) {
      if (err instanceof VaultUnreadableError) throw err;
      console.error(`env-vault import failed for key ${name}`, err);
    }
  }

  return { imported, skipped };
}

/**
 * Ensure a fresh install has a working, empty vault store before the first key is ever created.
 *
 * @remarks `writeStore([], [], [])` is a full overwrite, not a merge, so it runs only when
 * `vault.json`, `values.env` and `schema.keys` are all missing. Only `ENOENT` counts as missing:
 * any other stat error, such as a vault folder the process cannot search, logs one warning and
 * skips the write.
 */
export async function ensureVaultScaffold(): Promise<void> {
  for (const file of [
    VAULT_METADATA_PATH,
    VAULT_VALUES_PATH,
    VAULT_SCHEMA_PATH,
  ]) {
    try {
      await fsp.stat(file);
      return;
    } catch (err) {
      if (codeOf(err) !== "ENOENT") {
        console.warn(
          `[vault] scaffold skipped, ${file}: ${codeOf(err) ?? "unknown error"}`,
        );
        return;
      }
    }
  }
  try {
    await writeStore([], [], []);
  } catch (err) {
    if (!(err instanceof VaultUnreadableError)) throw err;
    console.warn(`[vault] scaffold skipped, ${err.path}: ${err.code}`);
  }
}

const SEALED_MODES: readonly (readonly [string, number])[] = [
  [VAULT_DIR, 0o700],
  ...SEALED_FILES.map((file) => [file, 0o600] as const),
];

/**
 * Set the sealed mode again on the vault folder and on each sealed file whose mode differs.
 *
 * @remarks A wider mode leaks the values, and a narrower one (a folder at 0600) makes the vault
 * unreadable; both stay until the next write otherwise. It reads the file metadata only, never
 * the content. A failure logs the path and the error code and never throws.
 */
export async function sealVaultModes(): Promise<void> {
  for (const [file, sealed] of SEALED_MODES) {
    try {
      if (file !== VAULT_DIR) await refuseLink(file);
      const { mode } = await fsp.stat(file);
      if ((mode & 0o777) !== sealed) {
        await fsp.chmod(file, sealed);
      }
    } catch (err) {
      const code = codeOf(err);
      if (code !== "ENOENT") {
        console.warn(
          `[vault] could not set the sealed mode of ${file}: ${code ?? "unknown error"}`,
        );
      }
    }
  }
}

/**
 * Set (or rotate) a key's value. Setting a value on an already-filled key IS the rotate, purpose
 * and createdAt stay untouched, only updatedAt, filled and hasPrevious move, this is what makes
 * set and rotate the same endpoint.
 * @remarks On a rotate the outgoing `NAME=value` line is moved verbatim from `values.env` into
 * `previous.env`, replacing any older line for that name, so exactly one previous value per key
 * ever exists and it never passes through a parsed variable here.
 */
export async function setValue(
  name: string,
  value: string,
): Promise<VaultWriteResult> {
  return serialized(async () => {
    const now = new Date().toISOString();
    const keys = await readMetadata();
    const index = keys.findIndex((k) => k.name === name);
    if (index === -1) {
      return { ok: false, error: "not-found" };
    }

    const mine = isLineFor(name);
    const allLines = await readValueLines();
    const outgoing = allLines.find(mine);
    const lines = allLines.filter((line) => !mine(line));
    lines.push(valueLineFor(name, value));

    let previous = await readPreviousLines();
    if (outgoing !== undefined) {
      previous = [...previous.filter((line) => !mine(line)), outgoing];
    }

    const key: VaultKeySummary = {
      ...keys[index],
      filled: true,
      hasPrevious: outgoing !== undefined || keys[index].hasPrevious,
      updatedAt: now,
    };
    const nextKeys = [...keys];
    nextKeys[index] = key;

    await writeStore(nextKeys, lines, previous);
    return { ok: true, key };
  });
}

/**
 * Edit a key's purpose. Never touches the value lines, an edit of the purpose must never rewrite
 * a value.
 */
export async function editPurpose(
  name: string,
  purpose: string,
): Promise<VaultWriteResult> {
  return serialized(async () => {
    const now = new Date().toISOString();
    const keys = await readMetadata();
    const index = keys.findIndex((k) => k.name === name);
    if (index === -1) {
      return { ok: false, error: "not-found" };
    }

    const key: VaultKeySummary = {
      ...keys[index],
      purpose,
      updatedAt: now,
    };
    const nextKeys = [...keys];
    nextKeys[index] = key;

    await writeStore(
      nextKeys,
      await readValueLines(),
      await readPreviousLines(),
    );
    return { ok: true, key };
  });
}

/**
 * Remove a key's value and keep the key, so its name and purpose stay listed as not filled.
 *
 * @remarks A source disconnect calls this: the Vault page must keep showing the key for the user
 * to fill again. The previous value goes too, so a disconnect forgets every copy of the token.
 */
export async function clearValue(name: string): Promise<VaultWriteResult> {
  return serialized(async () => {
    const keys = await readMetadata();
    const index = keys.findIndex((k) => k.name === name);
    if (index === -1) {
      return { ok: false, error: "not-found" };
    }

    const mine = isLineFor(name);
    const lines = (await readValueLines()).filter((line) => !mine(line));
    const previous = (await readPreviousLines()).filter((line) => !mine(line));
    const key: VaultKeySummary = {
      ...keys[index],
      filled: false,
      hasPrevious: false,
      updatedAt: new Date().toISOString(),
    };
    const nextKeys = [...keys];
    nextKeys[index] = key;

    await writeStore(nextKeys, lines, previous);
    return { ok: true, key };
  });
}

/**
 * Delete a key and its value line. Matches the value line by a `NAME=` prefix, so a longer
 * sibling name such as `FOOBAR` is untouched by deleting `FOO`.
 */
export async function deleteKey(name: string): Promise<VaultDeleteResult> {
  return serialized(async () => {
    const keys = await readMetadata();
    if (!keys.some((k) => k.name === name)) {
      return { ok: false, error: "not-found" };
    }

    const mine = isLineFor(name);
    const nextKeys = keys.filter((k) => k.name !== name);
    const lines = (await readValueLines()).filter((line) => !mine(line));
    const previous = (await readPreviousLines()).filter((line) => !mine(line));

    await writeStore(nextKeys, lines, previous);
    return { ok: true };
  });
}

/**
 * Result union for the previous-value read, the one deliberate read path in the vault.
 */
export type VaultPreviousResult =
  | { ok: true; value: string }
  | { ok: false; error: "not-found" };

/**
 * Read one key's value out of a sealed env file, the only path that turns a stored line back
 * into a value.
 * @remarks Callers must hand the value straight to the response body and nowhere else: no
 * logging, no error text, no metadata. `parseEnvVaultValues` is the exact inverse of
 * `quoteEnvValue`, which wrote the line.
 */
async function readStoredValue(
  file: string,
  name: string,
): Promise<VaultPreviousResult> {
  assertVaultName(name);
  const line = (await readSealedLines(file)).find(isLineFor(name));
  if (line === undefined) {
    return { ok: false, error: "not-found" };
  }
  const value = parseEnvVaultValues(line).get(name);
  if (value === undefined) {
    return { ok: false, error: "not-found" };
  }
  return { ok: true, value };
}

/**
 * Read the single value a key held before its latest rotate, from `previous.env`.
 */
export const readPrevious = (name: string) =>
  readStoredValue(VAULT_PREVIOUS_PATH, name);

/**
 * Read a key's current value, from `values.env`.
 *
 * @remarks Two callers: the rotate flow, which must show the outgoing value so the user can revoke it
 * upstream, and the calendar iCal URL resolver, which hands the value only to the feed fetch.
 */
export const readCurrent = (name: string) =>
  readStoredValue(VAULT_VALUES_PATH, name);

const presenceOf = (raw: string): EnvPresence =>
  raw.trim() !== "" ? "filled" : "empty";

/**
 * Read env-vault lines for a presence check, where an unreadable file counts as no lines.
 *
 * @remarks The start awaits this check and nothing is written back from it, so an unreadable
 * file only makes a name read as unset and must not stop the start.
 */
async function readPresenceLines(file: string): Promise<string[]> {
  try {
    return await readEnvLines(file);
  } catch (err) {
    if (err instanceof VaultUnreadableError) return [];
    throw err;
  }
}

/**
 * Report whether each env-vault name is unset, empty or filled.
 *
 * @remarks It answers presence states only and never returns, logs or stores a value. The values
 * file wins with its last line for a name, as the runner sources it over the inherited
 * environment. Then the process environment decides, so a test with no vault file can set fake values.
 */
export async function envVaultPresence<N extends string>(
  names: readonly N[],
  env: NodeJS.ProcessEnv = process.env,
  files: { schema: string; values: string } = {
    schema: ENV_VAULT_SCHEMA_PATH,
    values: ENV_VAULT_VALUES_PATH,
  },
): Promise<Record<N, EnvPresence>> {
  const valueLines = (await readPresenceLines(files.values)).map((line) =>
    line.replace(/^export\s+/, ""),
  );
  const schemaLines = (await readPresenceLines(files.schema))
    .map((line) => line.trim())
    .filter((line) => !line.startsWith("#"));
  const out = {} as Record<N, EnvPresence>;
  for (const name of names) {
    const valueLine = valueLines.filter(isLineFor(name)).at(-1);
    if (valueLine !== undefined) {
      out[name] = presenceOf(
        valueLine
          .slice(name.length + 1)
          .trim()
          .replace(/^(['"])(.*)\1$/, "$2"),
      );
    } else if (Object.hasOwn(env, name)) {
      out[name] = presenceOf(env[name] ?? "");
    } else if (
      schemaLines.some(
        (line) =>
          line === name ||
          line.startsWith(`${name}=`) ||
          line.startsWith(`${name} `),
      )
    ) {
      out[name] = "empty";
    } else {
      out[name] = "unset";
    }
  }
  return out;
}
