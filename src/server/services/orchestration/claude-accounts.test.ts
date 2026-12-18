import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_CLAUDE_ACCOUNT_ID } from "../../../shared/types.js";
import { isolateEnv } from "../../test-support/fixtures.js";

const env = isolateEnv();
const paths = await import("../../shared/config/index.js");
const configHolder = await import("../../shared/config/index.js");
const accounts = await import("./claude-accounts.js");

configHolder.setOrchestrationConfig({ linearApiKey: "", port: 4700 });

const ID_A = "11111111-1111-4111-8111-111111111111";
const ID_B = "22222222-2222-4222-8222-222222222222";
const HOME_IDENTITY = {
  loggedIn: true,
  email: "home@example.com",
  orgId: "org-home",
  orgName: "Home Org",
  subscriptionType: "max",
};

function seedRegistry(ids: string[]): void {
  fs.mkdirSync(paths.CLAUDE_ACCOUNTS_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    paths.CLAUDE_ACCOUNTS_REGISTRY_PATH,
    JSON.stringify({
      version: 1,
      accounts: ids.map((id) => record(id, `${id.slice(0, 8)}@example.com`)),
    }),
    { mode: 0o600 },
  );
}

function readConfig(): Record<string, unknown> {
  return JSON.parse(
    fs.readFileSync(path.join(env.dispatchDir, "config.json"), "utf8"),
  ) as Record<string, unknown>;
}

function record(id: string, email: string) {
  return {
    id,
    email,
    orgId: "org-x",
    orgName: "Org X",
    subscriptionType: "pro",
    createdAt: "2026-09-02T00:00:00.000Z",
    lastLoginAt: "2026-09-02T00:00:00.000Z",
  };
}

void test("isBlocklisted keeps credentials and state out, shares everything else", () => {
  for (const name of [
    ".claude.json",
    ".claude.json.lock",
    ".claude.json.backup.2026",
    ".credentials.json",
    "statsig",
    "history.jsonl",
    "session-env",
    "policy-limits.json",
    "policy-limits.json.stamp.json",
    "remote-settings.json",
    "remote-settings.json.synced-at",
    "mcp-needs-auth-cache.json",
    "mcp-needs-auth-cache.json.signature.json",
  ]) {
    assert.equal(accounts.isBlocklisted(name), true, name);
  }
  for (const name of [
    "settings.json",
    "skills",
    "agents",
    "plugins",
    "projects",
    "CLAUDE.md",
    "policy-limits.jsonx",
    "remote-settings.json-old",
  ]) {
    assert.equal(accounts.isBlocklisted(name), false, name);
  }
});

void test("planLinks truth table", () => {
  const home = "/h/.claude";
  const ops = accounts.planLinks(
    [
      "settings.json",
      "skills",
      ".credentials.json",
      "projects",
      "agents",
      "statsig",
    ],
    {
      "settings.json": { kind: "symlink", target: "/h/.claude/settings.json" },
      skills: { kind: "symlink", target: "/elsewhere/skills" },
      projects: { kind: "dir" },
      agents: { kind: "file" },
    },
    home,
  );
  assert.deepEqual(ops, [
    { name: "settings.json", action: "keep" },
    { name: "skills", action: "replace" },
    { name: "projects", action: "replace" },
    { name: "agents", action: "replace" },
  ]);
});

void test("isAccountId accepts only lowercase uuids", () => {
  assert.equal(accounts.isAccountId(ID_A), true);
  assert.equal(accounts.isAccountId("default"), false);
  assert.equal(accounts.isAccountId("../etc"), false);
  assert.equal(
    accounts.isAccountId("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"),
    false,
  );
  assert.equal(
    accounts.isAccountId("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
    true,
  );
  assert.throws(() => accounts.accountDir("../x"));
});

void test("keychainServiceName is bare for the home login and sha8-suffixed for a config dir", () => {
  assert.equal(accounts.keychainServiceName(), "Claude Code-credentials");
  const scoped = accounts.keychainServiceName("/some/dir");
  assert.match(scoped, /^Claude Code-credentials-[0-9a-f]{8}$/);
  assert.equal(scoped, accounts.keychainServiceName("/some/dir"));
  assert.notEqual(scoped, accounts.keychainServiceName("/other/dir"));
});

void test("materializeConfigDir links home entries, skips the blocklist, seeds .claude.json, self-heals", async () => {
  const dir = await accounts.materializeConfigDir(ID_A);
  assert.equal(dir, path.join(paths.CLAUDE_ACCOUNTS_DIR, ID_A));
  assert.equal((fs.statSync(dir).mode & 0o777).toString(8), "700");
  for (const name of ["settings.json", "skills", "projects"]) {
    const link = path.join(dir, name);
    assert.equal(fs.lstatSync(link).isSymbolicLink(), true, name);
    assert.equal(fs.readlinkSync(link), path.join(paths.CLAUDE_HOME_DIR, name));
  }
  for (const name of ["statsig", "history.jsonl", ".credentials.json"]) {
    assert.equal(fs.existsSync(path.join(dir, name)), false, name);
  }
  const seeded = JSON.parse(
    fs.readFileSync(path.join(dir, ".claude.json"), "utf8"),
  ) as Record<string, unknown>;
  assert.equal(seeded.hasCompletedOnboarding, true);
  assert.equal("oauthAccount" in seeded, false);
  assert.equal(
    (fs.statSync(path.join(dir, ".claude.json")).mode & 0o777).toString(8),
    "600",
  );

  fs.unlinkSync(path.join(dir, "settings.json"));
  fs.writeFileSync(path.join(dir, "settings.json"), '{"drift":true}');
  fs.writeFileSync(path.join(dir, ".claude.json"), '{"kept":true}');
  await accounts.materializeConfigDir(ID_A);
  assert.equal(
    fs.lstatSync(path.join(dir, "settings.json")).isSymbolicLink(),
    true,
  );
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(dir, ".claude.json"), "utf8")),
    {
      kept: true,
    },
  );
});

void test("registry round-trips at 0600 inside 0700 and fails closed on garbage", async () => {
  assert.deepEqual(await accounts.readRegistry(), []);
  await accounts.upsertAccount(record(ID_A, "a@example.com"));
  await accounts.upsertAccount(record(ID_B, "b@example.com"));
  await accounts.upsertAccount({ ...record(ID_A, "a2@example.com") });
  const list = await accounts.readRegistry();
  assert.deepEqual(list.map((a) => [a.id, a.email]).sort(), [
    [ID_A, "a2@example.com"],
    [ID_B, "b@example.com"],
  ]);
  assert.equal(
    (fs.statSync(paths.CLAUDE_ACCOUNTS_REGISTRY_PATH).mode & 0o777).toString(8),
    "600",
  );
  assert.equal(
    (fs.statSync(paths.CLAUDE_ACCOUNTS_DIR).mode & 0o777).toString(8),
    "700",
  );
  const raw = fs.readFileSync(paths.CLAUDE_ACCOUNTS_REGISTRY_PATH, "utf8");
  assert.doesNotMatch(raw, /accessToken|refreshToken|sk-ant-/);

  fs.writeFileSync(
    paths.CLAUDE_ACCOUNTS_REGISTRY_PATH,
    '{"accounts":[{"nope":1}]}',
  );
  await assert.rejects(accounts.readRegistry(), /malformed/);
  fs.writeFileSync(paths.CLAUDE_ACCOUNTS_REGISTRY_PATH, "not json");
  await assert.rejects(accounts.readRegistry());
  fs.writeFileSync(
    paths.CLAUDE_ACCOUNTS_REGISTRY_PATH,
    '{"accounts":[{"id":"11111111-1111-4111-8111-111111111111","email":"x"}]}',
  );
  await assert.rejects(accounts.readRegistry(), /malformed/);
});

void test("setActiveAccount rejects unknown ids and leaves config untouched", async () => {
  seedRegistry([ID_A, ID_B]);
  const configPath = path.join(env.dispatchDir, "config.json");
  const before = fs.readFileSync(configPath, "utf8");
  const missing = "33333333-3333-4333-8333-333333333333";
  assert.deepEqual(await accounts.setActiveAccount(missing), {
    ok: false,
    error: "not-found",
  });
  assert.deepEqual(await accounts.setActiveAccount("bogus"), {
    ok: false,
    error: "not-found",
  });
  assert.equal(fs.readFileSync(configPath, "utf8"), before);
  assert.equal(accounts.getActiveAccountId(), "default");

  assert.deepEqual(await accounts.setActiveAccount(ID_A), { ok: true });
  assert.equal(accounts.getActiveAccountId(), ID_A);
  assert.equal(readConfig().activeClaudeAccountId, ID_A);

  assert.deepEqual(await accounts.setActiveAccount("default"), { ok: true });
  assert.equal("activeClaudeAccountId" in readConfig(), false);
});

void test("removeAccount deletes the dir, drops the record, and resets an active pointer", async () => {
  seedRegistry([ID_A, ID_B]);
  await accounts.materializeConfigDir(ID_A);
  const dir = accounts.accountDir(ID_A);
  await accounts.setActiveAccount(ID_A);
  assert.deepEqual(await accounts.removeAccount(ID_A), { ok: true });
  assert.equal(fs.existsSync(dir), false);
  assert.equal(accounts.getActiveAccountId(), "default");
  assert.deepEqual(
    (await accounts.readRegistry()).map((a) => a.id),
    [ID_B],
  );
  assert.deepEqual(await accounts.removeAccount(ID_A), {
    ok: false,
    error: "not-found",
  });
});

void test("listAccounts puts the home login first with the given identity", async () => {
  seedRegistry([ID_B]);
  const list = await accounts.listAccounts(HOME_IDENTITY);
  assert.equal(list[0].id, "default");
  assert.equal(list[0].isDefault, true);
  assert.equal(list[0].displayName, "Default");
  assert.equal(
    JSON.stringify(list).includes("home@example.com"),
    false,
    "no full email",
  );
  assert.equal("email" in list[1], false);
  assert.equal(list[0].subscriptionType, "max");
  assert.deepEqual(
    list.slice(1).map((a) => a.id),
    [ID_B],
  );
  assert.equal(list[1].isDefault, false);
});

void test("resolveLaunchAccount: default passes no dir, a registered account with a dir passes it, a dangling pointer throws", async () => {
  seedRegistry([ID_B]);
  assert.deepEqual(await accounts.resolveLaunchAccount("default"), {
    id: "default",
  });
  await accounts.materializeConfigDir(ID_B);
  const resolved = await accounts.resolveLaunchAccount(ID_B);
  assert.equal(resolved.configDir, accounts.accountDir(ID_B));

  fs.rmSync(accounts.accountDir(ID_B), { recursive: true, force: true });
  await assert.rejects(
    accounts.resolveLaunchAccount(ID_B),
    /no config directory/,
  );
  await assert.rejects(
    accounts.resolveLaunchAccount("33333333-3333-4333-8333-333333333333"),
    (err: Error) =>
      err.message ===
      "The account of this session was removed from Dispatch. Pick another account in the composer.",
  );
  await assert.rejects(accounts.resolveLaunchAccount("../x"), /not a valid/);
});

void test.after(() => env.cleanup());

void test("materializeConfigDir tolerates two concurrent calls for the same account", async () => {
  seedRegistry([ID_B]);
  fs.rmSync(accounts.accountDir(ID_B), { recursive: true, force: true });
  const [a, b] = await Promise.all([
    accounts.materializeConfigDir(ID_B),
    accounts.materializeConfigDir(ID_B),
  ]);
  assert.equal(a, b);
  assert.equal(
    fs.lstatSync(path.join(a, "settings.json")).isSymbolicLink(),
    true,
  );
  const [launch, removed] = await Promise.all([
    accounts.resolveLaunchAccount(ID_B),
    accounts.removeAccount(ID_B),
  ]);
  assert.equal(launch.configDir, accounts.accountDir(ID_B));
  assert.deepEqual(removed, { ok: true });
  assert.equal(fs.existsSync(accounts.accountDir(ID_B)), false);
  seedRegistry([ID_B]);
  await assert.rejects(
    Promise.all([
      accounts.removeAccount(ID_B),
      accounts.resolveLaunchAccount(ID_B),
    ]),
    /was removed from Dispatch/,
  );
});

const ID_C = "33333333-3333-4333-8333-333333333333";
const IDENTITY = { email: "home@example.com", orgId: "org-home" };

function datedRecord(id: string, email: string, createdAt: string) {
  return { ...record(id, email), createdAt };
}

function writeRegistryJson(body: unknown): void {
  fs.mkdirSync(paths.CLAUDE_ACCOUNTS_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(paths.CLAUDE_ACCOUNTS_REGISTRY_PATH, JSON.stringify(body), {
    mode: 0o600,
  });
}

function registryOnDisk(): {
  version: number;
  defaultPosition: number;
  defaultIdentity?: unknown;
  managedDefaultId?: string;
  accounts: { id: string; position: number }[];
} {
  return JSON.parse(
    fs.readFileSync(paths.CLAUDE_ACCOUNTS_REGISTRY_PATH, "utf8"),
  ) as ReturnType<typeof registryOnDisk>;
}

void test("a version 1 registry with no account migrates to Default at 0 and saves as version 2", async () => {
  writeRegistryJson({ version: 1, accounts: [] });
  assert.deepEqual(await accounts.readRegistry(), []);
  await accounts.writeDefaultIdentity(IDENTITY);
  const saved = registryOnDisk();
  assert.equal(saved.version, 2);
  assert.equal(saved.defaultPosition, 0);
  assert.deepEqual(saved.accounts, []);
});

void test("a version 1 registry with one account puts it at position 1 and keeps every field", async () => {
  const original = datedRecord(
    ID_A,
    "a@example.com",
    "2026-09-01T00:00:00.000Z",
  );
  writeRegistryJson({ version: 1, accounts: [original] });
  assert.deepEqual(await accounts.readRegistry(), [
    { ...original, position: 1 },
  ]);
});

void test("a version 1 registry with three accounts orders them by creation time from 1 to 3", async () => {
  const late = datedRecord(ID_A, "a@example.com", "2026-09-03T00:00:00.000Z");
  const early = datedRecord(ID_B, "b@example.com", "2026-09-01T00:00:00.000Z");
  const middle = datedRecord(ID_C, "c@example.com", "2026-09-02T00:00:00.000Z");
  writeRegistryJson({ version: 1, accounts: [late, early, middle] });
  const read = await accounts.readRegistry();
  assert.deepEqual(
    read.map((a) => [a.id, a.position]),
    [
      [ID_B, 1],
      [ID_C, 2],
      [ID_A, 3],
    ],
  );
  assert.deepEqual(read[0], { ...early, position: 1 });
});

void test("migrating a version 1 registry keeps defaultIdentity and the next write is version 2", async () => {
  const original = datedRecord(
    ID_A,
    "a@example.com",
    "2026-09-01T00:00:00.000Z",
  );
  writeRegistryJson({
    version: 1,
    accounts: [original],
    defaultIdentity: IDENTITY,
  });
  assert.deepEqual(await accounts.readDefaultIdentity(), IDENTITY);
  await accounts.upsertAccount(
    datedRecord(ID_B, "b@example.com", "2026-09-02T00:00:00.000Z"),
  );
  const saved = registryOnDisk();
  assert.equal(saved.version, 2);
  assert.equal(saved.defaultPosition, 0);
  assert.deepEqual(saved.defaultIdentity, IDENTITY);
  assert.deepEqual(
    saved.accounts.map((a) => [a.id, a.position]),
    [
      [ID_A, 1],
      [ID_B, 2],
    ],
  );
});

void test("a version 2 registry round trips positions and defaultPosition", async () => {
  writeRegistryJson({
    version: 2,
    defaultPosition: 1,
    accounts: [
      { ...record(ID_A, "a@example.com"), position: 2 },
      { ...record(ID_B, "b@example.com"), position: 0 },
    ],
  });
  assert.deepEqual(
    (await accounts.readRegistry()).map((a) => [a.id, a.position]),
    [
      [ID_B, 0],
      [ID_A, 2],
    ],
  );
  await accounts.writeDefaultIdentity(IDENTITY);
  const saved = registryOnDisk();
  assert.equal(saved.version, 2);
  assert.equal(saved.defaultPosition, 1);
  assert.deepEqual(
    saved.accounts.map((a) => [a.id, a.position]),
    [
      [ID_B, 0],
      [ID_A, 2],
    ],
  );
});

void test("upsertAccount appends a new account at the end and keeps the position of a replaced one", async () => {
  writeRegistryJson({ version: 2, defaultPosition: 0, accounts: [] });
  await accounts.upsertAccount(record(ID_A, "a@example.com"));
  await accounts.upsertAccount(record(ID_B, "b@example.com"));
  await accounts.upsertAccount(record(ID_C, "c@example.com"));
  await accounts.upsertAccount({ ...record(ID_A, "a2@example.com") });
  const read = await accounts.readRegistry();
  assert.deepEqual(
    read.map((a) => [a.id, a.position]),
    [
      [ID_A, 1],
      [ID_B, 2],
      [ID_C, 3],
    ],
  );
  assert.equal(read[0]?.email, "a2@example.com");
});

void test("removeAccount keeps the relative order of the other accounts", async () => {
  writeRegistryJson({ version: 2, defaultPosition: 0, accounts: [] });
  for (const [id, email] of [
    [ID_A, "a@example.com"],
    [ID_B, "b@example.com"],
    [ID_C, "c@example.com"],
  ] as const) {
    await accounts.upsertAccount(record(id, email));
  }
  assert.deepEqual(await accounts.removeAccount(ID_B), { ok: true });
  assert.deepEqual(
    (await accounts.readRegistry()).map((a) => a.id),
    [ID_A, ID_C],
  );
  await accounts.upsertAccount(record(ID_B, "b@example.com"));
  assert.deepEqual(
    (await accounts.readRegistry()).map((a) => a.id),
    [ID_A, ID_C, ID_B],
  );
});

void test("upsertAccount puts a new account after Default when Default is last in the chain", async () => {
  writeRegistryJson({ version: 2, defaultPosition: 0, accounts: [] });
  await accounts.upsertAccount(record(ID_A, "a@example.com"));
  await accounts.upsertAccount(record(ID_B, "b@example.com"));
  assert.deepEqual(
    await accounts.setChainOrder([ID_A, ID_B, DEFAULT_CLAUDE_ACCOUNT_ID]),
    { ok: true, order: [ID_A, ID_B, DEFAULT_CLAUDE_ACCOUNT_ID] },
  );
  assert.deepEqual(await accounts.removeAccount(ID_B), { ok: true });
  await accounts.upsertAccount(record(ID_C, "c@example.com"));
  assert.deepEqual(await accounts.readChainOrder(), [
    ID_A,
    DEFAULT_CLAUDE_ACCOUNT_ID,
    ID_C,
  ]);
});

function managedRegistry(extra: Record<string, unknown> = {}): void {
  writeRegistryJson({
    version: 2,
    defaultPosition: 1,
    managedDefaultId: ID_B,
    accounts: [
      { ...record(ID_A, "a@example.com"), position: 0 },
      { ...record(ID_B, "b@example.com"), position: 2 },
    ],
    ...extra,
  });
  for (const id of [ID_A, ID_B]) {
    fs.mkdirSync(accounts.accountDir(id), { recursive: true, mode: 0o700 });
  }
}

void test("a managed default replaces the home login in launch, pointer, order and listing", async () => {
  managedRegistry();
  await accounts.loadManagedDefault();
  assert.equal(accounts.getManagedDefaultId(), ID_B);

  const launch = await accounts.resolveLaunchAccount(DEFAULT_CLAUDE_ACCOUNT_ID);
  assert.equal(launch.id, ID_B);
  assert.equal(launch.configDir, accounts.accountDir(ID_B));

  assert.equal(accounts.getActiveAccountId(), ID_B);
  await accounts.setActiveAccount(DEFAULT_CLAUDE_ACCOUNT_ID);
  assert.equal(readConfig().activeClaudeAccountId, ID_B);
  await accounts.setActiveAccount(ID_A);
  assert.equal(accounts.getActiveAccountId(), ID_A);

  assert.deepEqual(await accounts.readChainOrder(), [ID_A, ID_B]);
  const listed = await accounts.listAccounts(HOME_IDENTITY);
  assert.deepEqual(
    listed.map((a) => [a.id, a.managedDefault, a.isDefault]),
    [
      [ID_A, undefined, false],
      [ID_B, true, false],
    ],
  );
});

void test("the registry writers carry managedDefaultId and a reorder needs no default", async () => {
  managedRegistry();
  await accounts.loadManagedDefault();
  await accounts.writeDefaultIdentity({ email: "h@example.com", orgId: "o" });
  assert.equal(registryOnDisk().managedDefaultId, ID_B);
  await accounts.upsertAccount(record(ID_C, "c@example.com"));
  assert.equal(registryOnDisk().managedDefaultId, ID_B);
  assert.deepEqual(await accounts.setChainOrder([ID_C, ID_B, ID_A]), {
    ok: true,
    order: [ID_C, ID_B, ID_A],
  });
  assert.equal(registryOnDisk().managedDefaultId, ID_B);
  assert.deepEqual(
    await accounts.setChainOrder([DEFAULT_CLAUDE_ACCOUNT_ID, ID_B, ID_A, ID_C]),
    { ok: false, error: "invalid-order" },
  );
  await accounts.adoptManagedDefault(record(ID_A, "a@example.com"));
  assert.equal(accounts.getManagedDefaultId(), ID_A);
  assert.equal(registryOnDisk().managedDefaultId, ID_A);
  await accounts.removeAccount(ID_A);
  assert.equal(registryOnDisk().managedDefaultId, undefined);
  assert.equal(accounts.getManagedDefaultId(), undefined);
});

void test("a registry file naming a managed account that is not in it loads as not managed", async () => {
  managedRegistry({ managedDefaultId: ID_C });
  await accounts.loadManagedDefault();
  assert.equal(accounts.getManagedDefaultId(), undefined);
  assert.deepEqual(await accounts.readChainOrder(), [
    ID_A,
    DEFAULT_CLAUDE_ACCOUNT_ID,
    ID_B,
  ]);
});

void test("canonicalAccountId maps default to the managed account only while one exists", async () => {
  seedRegistry([ID_A]);
  await accounts.loadManagedDefault();
  assert.equal(
    accounts.canonicalAccountId(undefined),
    DEFAULT_CLAUDE_ACCOUNT_ID,
  );
  assert.equal(
    accounts.canonicalAccountId(DEFAULT_CLAUDE_ACCOUNT_ID),
    DEFAULT_CLAUDE_ACCOUNT_ID,
  );
  assert.equal(accounts.canonicalAccountId(ID_A), ID_A);

  managedRegistry();
  await accounts.loadManagedDefault();
  assert.equal(accounts.canonicalAccountId(undefined), ID_B);
  assert.equal(accounts.canonicalAccountId(DEFAULT_CLAUDE_ACCOUNT_ID), ID_B);
  assert.equal(accounts.canonicalAccountId(ID_A), ID_A);
  seedRegistry([ID_A]);
  await accounts.loadManagedDefault();
});

void test("removing the managed account clears the field and Default is the home login again", async () => {
  managedRegistry();
  await accounts.loadManagedDefault();
  await accounts.setActiveAccount(DEFAULT_CLAUDE_ACCOUNT_ID);
  assert.deepEqual(await accounts.removeAccount(ID_B), { ok: true });
  assert.equal(registryOnDisk().managedDefaultId, undefined);
  assert.equal(accounts.getManagedDefaultId(), undefined);
  assert.deepEqual(
    await accounts.resolveLaunchAccount(DEFAULT_CLAUDE_ACCOUNT_ID),
    { id: DEFAULT_CLAUDE_ACCOUNT_ID },
  );
  assert.equal(accounts.getActiveAccountId(), DEFAULT_CLAUDE_ACCOUNT_ID);
  assert.equal(
    (await accounts.listAccounts(HOME_IDENTITY))[0]?.id,
    DEFAULT_CLAUDE_ACCOUNT_ID,
  );
});

void test("a managedDefaultId without a record is ignored, and a registry without the field behaves as before", async () => {
  managedRegistry({ managedDefaultId: ID_C });
  await accounts.loadManagedDefault();
  assert.equal(accounts.getManagedDefaultId(), undefined);
  assert.deepEqual(
    await accounts.resolveLaunchAccount(DEFAULT_CLAUDE_ACCOUNT_ID),
    { id: DEFAULT_CLAUDE_ACCOUNT_ID },
  );
  managedRegistry({ managedDefaultId: undefined });
  await accounts.loadManagedDefault();
  assert.equal(accounts.getManagedDefaultId(), undefined);
  assert.deepEqual(await accounts.readChainOrder(), [
    ID_A,
    DEFAULT_CLAUDE_ACCOUNT_ID,
    ID_B,
  ]);
  assert.equal(
    (await accounts.listAccounts(HOME_IDENTITY))[0]?.id,
    DEFAULT_CLAUDE_ACCOUNT_ID,
  );
  await accounts.setActiveAccount(DEFAULT_CLAUDE_ACCOUNT_ID);
});

void test("adoptManagedDefault takes Default's position and moves a default pointer, but leaves an explicit pointer", async () => {
  managedRegistry({ managedDefaultId: undefined });
  await accounts.loadManagedDefault();
  await accounts.setActiveAccount(DEFAULT_CLAUDE_ACCOUNT_ID);
  await accounts.adoptManagedDefault(record(ID_C, "c@example.com"));
  const adopted = registryOnDisk();
  assert.equal(adopted.managedDefaultId, ID_C);
  assert.equal(
    adopted.accounts.find((a) => a.id === ID_C)?.position,
    adopted.defaultPosition,
  );
  assert.equal(readConfig().activeClaudeAccountId, ID_C);
  assert.deepEqual(await accounts.readChainOrder(), [ID_A, ID_C, ID_B]);

  await accounts.setActiveAccount(ID_A);
  await accounts.adoptManagedDefault({
    ...record(ID_C, "c@example.com"),
    lastLoginAt: "2026-10-01T00:00:00.000Z",
  });
  assert.equal(readConfig().activeClaudeAccountId, ID_A);
  assert.equal(registryOnDisk().managedDefaultId, ID_C);
  assert.equal(
    registryOnDisk().accounts.find((a) => a.id === ID_C)?.position,
    adopted.defaultPosition,
  );
  await accounts.removeAccount(ID_C);
  await accounts.setActiveAccount(DEFAULT_CLAUDE_ACCOUNT_ID);
});

void test("managedClaudeEnv gives the managed dir only while a managed default with a dir exists", async () => {
  seedRegistry([ID_A]);
  await accounts.loadManagedDefault();
  assert.deepEqual(accounts.managedClaudeEnv(), {});

  managedRegistry();
  await accounts.loadManagedDefault();
  assert.deepEqual(accounts.managedClaudeEnv(), {
    CLAUDE_CONFIG_DIR: accounts.accountDir(ID_B),
  });

  fs.rmSync(accounts.accountDir(ID_B), { recursive: true, force: true });
  assert.deepEqual(accounts.managedClaudeEnv(), {});

  seedRegistry([ID_A]);
  await accounts.loadManagedDefault();
  assert.deepEqual(accounts.managedClaudeEnv(), {});
});

void test("two launches keep correct links and repair wrong links and files without a gap", async () => {
  const dir = await accounts.materializeConfigDir(ID_A);
  const kept = path.join(dir, "projects");
  const wrong = path.join(dir, "skills");
  const file = path.join(dir, "settings.json");
  const inode = fs.lstatSync(kept).ino;
  fs.unlinkSync(wrong);
  fs.symlinkSync(kept, wrong);
  fs.unlinkSync(file);
  fs.writeFileSync(file, "{}");

  let watching = true;
  const launches = Promise.all([
    accounts.materializeConfigDir(ID_A),
    accounts.materializeConfigDir(ID_A),
  ]).finally(() => {
    watching = false;
  });
  async function watchLinks() {
    while (watching) {
      assert.equal(fs.lstatSync(kept).ino, inode);
      fs.lstatSync(wrong);
      fs.lstatSync(file);
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }
  await Promise.all([launches, watchLinks()]);
  assert.equal(fs.lstatSync(kept).ino, inode);
  for (const link of [wrong, file]) {
    assert.equal(
      fs.readlinkSync(link),
      path.join(paths.CLAUDE_HOME_DIR, path.basename(link)),
    );
  }
});

void test("planLinks removes only blocked links to the matching home entry, even if dangling", () => {
  const home = "/h/.claude";
  assert.deepEqual(
    accounts.planLinks(
      ["statsig", ".credentials.json", "remote-settings.json"],
      {
        statsig: { kind: "dir" },
        ".credentials.json": { kind: "symlink", target: "/elsewhere/creds" },
        "remote-settings.json": { kind: "file" },
        "policy-limits.json": {
          kind: "symlink",
          target: path.join(home, "policy-limits.json"),
        },
      },
      home,
    ),
    [{ name: "policy-limits.json", action: "unlink" }],
  );
});

void test("launch removes old home links and preserves local login state", async () => {
  const dir = await accounts.materializeConfigDir(ID_B);
  const home = paths.CLAUDE_HOME_DIR;
  const oldLinks = [
    "policy-limits.json",
    "policy-limits.json.signature-iat.json",
  ];
  const missing = [
    "mcp-needs-auth-cache.json",
    "remote-settings.json.synced-at",
  ];
  for (const name of [...oldLinks, ...missing, "remote-settings.json"]) {
    fs.writeFileSync(path.join(home, name), "home");
  }
  for (const name of oldLinks) {
    fs.symlinkSync(path.join(home, name), path.join(dir, name));
  }
  const local = path.join(dir, "remote-settings.json");
  fs.writeFileSync(local, "account");
  const settings = path.join(dir, "settings.json");
  const inode = fs.lstatSync(settings).ino;

  await accounts.materializeConfigDir(ID_B);
  for (const name of [...oldLinks, ...missing]) {
    assert.throws(() => fs.lstatSync(path.join(dir, name)), { code: "ENOENT" });
    assert.equal(fs.readFileSync(path.join(home, name), "utf8"), "home");
  }
  assert.equal(fs.readFileSync(local, "utf8"), "account");
  assert.equal(fs.lstatSync(settings).ino, inode);
  assert.equal(fs.readlinkSync(settings), path.join(home, "settings.json"));
});
