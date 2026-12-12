import test, { after, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { CROSS_SESSION_INBOUND_VALUES } from "../../../shared/types.js";

const env = isolateEnv();
const { installHookArtifacts } = await import("./hook-setup.service.js");
const { createKey, listKeys, readCurrent, setValue } =
  await import("./vault.service.js");
const { HOOK_SETTINGS_PATH, hookSettingsPath } =
  await import("../../shared/config/index.js");
after(() => env.cleanup());

const vaultDir = path.join(env.dispatchDir, "vault");
const asRoot = process.getuid?.() === 0;

/** Store two keys, one of them rotated, so every sealed file holds data. */
async function storeKeys(): Promise<void> {
  await installHookArtifacts("accept");
  for (const name of ["KEEP_A", "KEEP_B"]) {
    if (!(await listKeys()).some((k) => k.name === name)) {
      await createKey({ name, purpose: "p", value: `${name}-old` });
    }
    await setValue(name, `${name}-value`);
  }
}

/** Read each key and value back, the proof that nothing was emptied. */
async function storedState(): Promise<unknown> {
  const keys = (await listKeys()).map((k) => k.name);
  return { keys, values: await Promise.all(keys.map(readCurrent)) };
}

/** Close the vault folder and reopen it after the test, so cleanup can remove it. */
function closeVaultFolder(t: TestContext, mode: number): void {
  fs.chmodSync(vaultDir, mode);
  t.after(() => fs.chmodSync(vaultDir, 0o700));
}

interface Settings {
  crossSessionInbound?: unknown;
  hooks: Record<string, { matcher?: string; hooks: { timeout: number }[] }[]>;
  idleCompaction?: boolean;
  permissions: { deny: string[] };
}

const read = (file: string) =>
  JSON.parse(fs.readFileSync(file, "utf8")) as Settings;

void test("the default settings file holds the config value", async () => {
  await installHookArtifacts("accept");
  assert.equal(read(HOOK_SETTINGS_PATH).crossSessionInbound, "accept");
  await installHookArtifacts("hold");
  assert.equal(read(HOOK_SETTINGS_PATH).crossSessionInbound, "hold");
});

void test("each value file exists with its own value", async () => {
  await installHookArtifacts("accept");
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    assert.equal(read(hookSettingsPath(value)).crossSessionInbound, value);
  }
});

void test("each loop file turns idle compaction off", async () => {
  await installHookArtifacts("accept");
  for (const value of CROSS_SESSION_INBOUND_VALUES) {
    assert.equal(read(hookSettingsPath(value)).idleCompaction, false);
  }
});

void test("every settings file keeps the hooks and the deny rule", async () => {
  await installHookArtifacts("refuse");
  const files = [
    HOOK_SETTINGS_PATH,
    ...CROSS_SESSION_INBOUND_VALUES.map((v) => hookSettingsPath(v)),
  ];
  for (const file of files) {
    const settings = read(file);
    assert.equal(settings.hooks.SessionStart?.[0]?.hooks[0]?.timeout, 5, file);
    const matchers = settings.hooks.PreToolUse?.map((e) => e.matcher);
    assert.deepEqual(matchers, ["AskUserQuestion|ExitPlanMode", "Bash"], file);
    assert.equal(settings.permissions.deny.length, 1, file);
  }
});

void test("the start step sets a widened vault folder and file back to the sealed modes", async () => {
  await installHookArtifacts("accept");
  const values = path.join(vaultDir, "values.env");
  fs.chmodSync(values, 0o666);
  fs.chmodSync(vaultDir, 0o777);
  await installHookArtifacts("accept");
  assert.equal(fs.statSync(values).mode & 0o777, 0o600);
  assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o700);
});

for (const mode of [0o600, 0o000]) {
  void test(
    `a start keeps each key and value when the vault folder is ${mode.toString(8).padStart(4, "0")}`,
    {
      skip: asRoot,
    },
    async (t) => {
      await storeKeys();
      const before = await storedState();
      closeVaultFolder(t, mode);
      await installHookArtifacts("accept");
      assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o700);
      assert.deepEqual(await storedState(), before);
    },
  );
}

void test(
  "a start that cannot set the vault folder mode empties no file",
  {
    skip: asRoot,
  },
  async (t) => {
    await storeKeys();
    const before = await storedState();
    const chmod = fsp.chmod.bind(fsp);
    t.mock.method(fsp, "chmod", (file: string, mode: number) =>
      file === vaultDir || file.startsWith(vaultDir + path.sep)
        ? Promise.reject(Object.assign(new Error("denied"), { code: "EPERM" }))
        : chmod(file, mode),
    );
    const warn = t.mock.method(console, "warn", () => {});
    closeVaultFolder(t, 0o600);
    await installHookArtifacts("accept");
    assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o600);
    fs.chmodSync(vaultDir, 0o700);
    assert.deepEqual(await storedState(), before);
    const lines = warn.mock.calls.map((c) => String(c.arguments[0]));
    assert.ok(lines.some((l) => l.includes(vaultDir) && /EPERM/.test(l)));
    assert.ok(lines.some((l) => /scaffold skipped.*EACCES/.test(l)));
    assert.ok(lines.every((l) => !l.includes("-value") && !l.includes("-old")));
  },
);
