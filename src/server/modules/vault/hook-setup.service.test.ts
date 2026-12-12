import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { isolateEnv } from "../../test-support/fixtures.js";
import { CROSS_SESSION_INBOUND_VALUES } from "../../../shared/types.js";

const env = isolateEnv();
const { installHookArtifacts } = await import("./hook-setup.service.js");
const { HOOK_SETTINGS_PATH, hookSettingsPath } =
  await import("../../shared/config/index.js");
after(() => env.cleanup());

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
  const vaultDir = path.join(env.dispatchDir, "vault");
  const values = path.join(vaultDir, "values.env");
  fs.chmodSync(values, 0o666);
  fs.chmodSync(vaultDir, 0o777);
  await installHookArtifacts("accept");
  assert.equal(fs.statSync(values).mode & 0o777, 0o600);
  assert.equal(fs.statSync(vaultDir).mode & 0o777, 0o700);
});
